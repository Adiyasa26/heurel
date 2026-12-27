import type {
  LearnDraft,
  LearnMaterial,
  LearnMaterialOwner,
  LearnLibraryCourse,
} from "@heurel/contracts/learn";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { useEffect, useEffectEvent, useState } from "react";
import { randomUUID } from "~/lib/utils";
import { useGT } from "gt-react";
import { learnDraftMaterials } from "@heurel/shared/learnMaterials";
import {
  learnTopicEdit,
  replaceLearnTopicReferences,
  learnTopicSourceIds,
  learnMaterialLimit,
  reconcileLearnTopic,
  resolveLearnTopicReferences,
  parseLearnTopicReference,
} from "@heurel/client-runtime/learn-topic-text";
import { type LearnLibraryRpcClient } from "~/rpc/learn";
import type { uploadLearnFile } from "~/lib/learnCheckUpload";
import { deletePendingUpload } from "~/lib/attachmentUploadQueue";
import { learnMaterialProblem } from "./learnMaterialProblem";

export interface TopicMaterialClient {
  environmentId: EnvironmentId;
  upload: typeof uploadLearnFile;
  draftId: string;
  actions: Pick<
    LearnLibraryRpcClient,
    "addMaterial" | "removeMaterial" | "allowMaterial" | "getDraft"
  >;
  ensure: () => Promise<LearnDraft | null>;
  /** Keeps an emptied draft until its last upload has ended. */
  track: (upload: Promise<void>) => void;
  remember: (draft: LearnDraft) => void;
}

export async function addLearnMaterial(
  client: Pick<TopicMaterialClient, "environmentId" | "upload" | "actions">,
  gt: ReturnType<typeof useGT>,
  owner: LearnMaterialOwner,
  input: File | LearnLibraryCourse,
  progress: (value: number) => void,
  replaces?: string,
) {
  const upload =
    "courseUid" in input
      ? null
      : await client.upload(client.environmentId, input, "learn-material", progress);
  if (upload && !upload.ok) return { error: upload.message };
  progress(1);
  const result = await client.actions.addMaterial({
    owner,
    item:
      "courseUid" in input
        ? { _tag: "Course", courseUid: input.courseUid }
        : { _tag: "File", attachmentId: upload!.attachmentId, name: input.name },
    ...(replaces ? { replaces } : {}),
  });
  if (!result.ok) {
    if (upload) deletePendingUpload(client.environmentId, upload.attachmentId);
    return { error: learnMaterialProblem(gt, result.materialProblem) };
  }
  return { item: result.data };
}

type Addition = {
  id: string;
  kind: "file" | "course";
  sizeBytes?: number;
  courseUid?: string;
  progress?: number;
  error?: string;
  item?: LearnMaterial;
};

function createQueue() {
  const slots = [Promise.resolve(), Promise.resolve()];
  return (run: () => Promise<void>) => {
    const done = slots.shift()!.then(run);
    slots.push(done);
    return done;
  };
}

export function useLearnTopic(
  client: TopicMaterialClient | null,
  draft: LearnDraft | null,
  initial: string,
  sent: boolean,
  onType: (topic: string, topicText?: string) => void,
) {
  const gt = useGT();
  const [queue] = useState(createQueue);
  const [raw, setRaw] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const [adds, setAdds] = useState<Addition[]>([]);
  const [error, setError] = useState<string>();
  const [changing, setChanging] = useState(false);
  const [removed, setRemoved] = useState<readonly string[]>([]);
  const remote = draft ? learnDraftMaterials(draft) : [];
  const items = [...remote];
  const aliases = new Map<string, LearnMaterial>();
  for (const add of adds) {
    if (!add.item) continue;
    aliases.set(add.id, add.item);
    if (
      !items.some((item) => item.sourceId === add.item?.sourceId) &&
      !removed.includes(add.item.sourceId) &&
      !draft?.removedMaterials?.some((item) => item.sourceId === add.item?.sourceId)
    )
      items.push(add.item);
  }
  const pending = adds.filter((add) => !add.item && !add.error);
  const known = new Set([...shown, ...Array.from(aliases.values(), (item) => item.sourceId)]);
  const canonical = resolveLearnTopicReferences(raw, aliases);
  const sync = reconcileLearnTopic(canonical, items, known);
  if (client && pending.length === 0 && sync.text !== canonical) {
    setRaw(raw + sync.text.slice(canonical.length));
    setShown(new Set(items.map((item) => item.sourceId)));
  } else if (client && pending.length === 0 && items.some((item) => !known.has(item.sourceId))) {
    setShown(new Set(items.map((item) => item.sourceId)));
  }

  const edit = learnTopicEdit(canonical, items);
  const ids = learnTopicSourceIds(canonical);
  const failed = adds.find((add) => add.error && ids.has(add.id));
  const missing = Array.from(ids).some((id) => !items.some((item) => item.sourceId === id));
  const consent = edit.attached.filter((item) => item.needsConsent);
  const problem =
    failed?.error ??
    (pending.length || changing
      ? gt`Wait for Heurel to finish reading your material.`
      : missing
        ? gt`Remove the unavailable reference and add it again.`
        : consent.length
          ? gt`This file may contain a password or key. Your tutor does not get it.`
          : edit.tooLong
            ? gt`Keep your topic within 300 characters.`
            : !edit.hasWords && ids.size
              ? gt`Write what you want to learn from this`
              : null);
  const save = useEffectEvent(onType);
  // The server cannot restore a local upload ID. Keep the surrounding words if the learner
  // leaves during an upload and let the next editor append the completed file.
  const restorable = missing
    ? learnTopicEdit(
        replaceLearnTopicReferences(canonical, (ref) => {
          const sourceId = parseLearnTopicReference(ref)?.sourceId;
          return items.some((item) => item.sourceId === sourceId) ? ref.source : "";
        }),
        items,
      )
    : edit;
  const autosave = dirty && !sent && !restorable.tooLong && (!missing || !!restorable.topic);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- sync resolved references and learner edits to the server's debounced draft writer
  useEffect(() => {
    if (autosave) save(restorable.topic, restorable.topicText);
  }, [autosave, restorable.topic, restorable.topicText]);

  const change = (text: string) => {
    setDirty(true);
    setRaw(text);
    setError(undefined);
  };
  const update = (id: string, patch: Partial<Addition>) =>
    setAdds((current) => current.map((add) => (add.id === id ? { ...add, ...patch } : add)));
  const owner = { _tag: "Draft", draftId: client?.draftId ?? "" } as const;
  const addItems = (inputs: readonly (File | LearnLibraryCourse)[]) => {
    const reserved: Pick<LearnMaterial, "kind" | "sizeBytes">[] = [...items, ...pending];
    return inputs.flatMap((input) => {
      if (!client) return [];
      if ("courseUid" in input) {
        const existing =
          items.find((item) => item.courseUid === input.courseUid)?.sourceId ??
          pending.find((add) => add.courseUid === input.courseUid)?.id;
        if (existing) return [existing];
      }
      const id = randomUUID();
      const addition: Addition =
        "courseUid" in input
          ? { id, kind: "course", courseUid: input.courseUid }
          : { id, kind: "file", sizeBytes: input.size, progress: 0 };
      const limit = learnMaterialLimit(reserved, addition);
      if (limit) {
        setAdds((current) => [...current, { ...addition, error: learnMaterialProblem(gt, limit) }]);
        return [id];
      }
      reserved.push(addition);
      setAdds((current) => [...current, addition]);
      const upload = queue(async () => {
        const fail = (message: string) => update(id, { error: message });
        try {
          if (!(await client.ensure())) return fail(learnMaterialProblem(gt));
          const result = await addLearnMaterial(client, gt, owner, input, (progress) =>
            update(id, { progress }),
          );
          update(id, result);
        } catch {
          fail(learnMaterialProblem(gt));
        }
      });
      client.track(upload);
      return [id];
    });
  };
  const mutate = async (targets: readonly LearnMaterial[], allow = false) => {
    if (!client || !targets.length) return true;
    setChanging(true);
    setError(undefined);
    let ok = true;
    for (const { sourceId } of targets) {
      const result = await (allow ? client.actions.allowMaterial : client.actions.removeMaterial)({
        owner,
        sourceId,
      });
      if (!result.ok) {
        setError(learnMaterialProblem(gt, result.materialProblem));
        ok = false;
        break;
      }
      if (!allow) setRemoved((previous) => [...previous, sourceId]);
    }
    const refreshed = await client.actions.getDraft({ draftId: client.draftId });
    if (refreshed.ok && refreshed.data) client.remember(refreshed.data);
    else {
      setError(learnMaterialProblem(gt));
      ok = false;
    }
    setChanging(false);
    return ok;
  };
  const omit = (id: string) => {
    setDirty(true);
    setError(undefined);
    setRaw((current) =>
      replaceLearnTopicReferences(current, (reference) => {
        const source = parseLearnTopicReference(reference)?.sourceId;
        return source && (aliases.get(source)?.sourceId ?? source) === id ? "" : reference.source;
      }),
    );
  };
  return {
    value: raw,
    edit,
    items,
    adds,
    error,
    problem,
    failed,
    consent,
    changing,
    ready: !!edit.topic && (!client || !problem),
    change,
    addItems,
    setError,
    /** Goes back to the sent topic, without what was added since. False when it cannot yet. */
    keep: async () => {
      if (pending.length || changing) return false;
      const sentIds = learnTopicSourceIds(initial);
      const added = items.filter(
        ({ sourceId }) =>
          !sentIds.has(sourceId) && adds.some((add) => add.item?.sourceId === sourceId),
      );
      if (!(await mutate(added))) return false;
      const kept = items.filter((item) => !added.includes(item));
      setRaw(client ? reconcileLearnTopic(initial, kept, new Set()).text : initial);
      return true;
    },
    removeBeforeSend: () => mutate(sync.remove),
    allow: (item: LearnMaterial) => mutate([item], true),
    omit,
    /** The reference goes last, so the learner can try again when the server did not answer. */
    remove: async (item: LearnMaterial) => {
      if (await mutate([item])) omit(item.sourceId);
    },
  };
}

export type LearnTopicState = ReturnType<typeof useLearnTopic>;
