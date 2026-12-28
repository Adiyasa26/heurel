import type {
  LearnMaterialProblem,
  LearnDraft,
  LearnMaterial,
  LearnMaterialOwner,
  LearnLibraryCourse,
} from "@heurel/contracts/learn";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { randomUUID } from "~/lib/utils";
import { part, plural, useGT } from "gt-react";
import { learnDraftMaterials } from "@heurel/shared/learnMaterials";
import {
  learnTopicEdit,
  replaceLearnTopicReferences,
  learnTopicSourceIds,
  learnMaterialLimit,
  reconcileLearnTopic,
  resolveLearnTopicReferences,
  parseLearnTopicReference,
  findLearnPageOffer,
} from "@heurel/client-runtime/learn-topic-text";
import { type LearnLibraryRpcClient } from "~/rpc/learn";
import type { uploadLearnFile } from "~/lib/learnCheckUpload";
import { deletePendingUpload } from "~/lib/attachmentUploadQueue";
import { pageAddressKey, pageSite } from "@heurel/shared/pageAddress";
import type { LearnPageReader } from "./useLearnLibrary";
import { learnMaterialProblem } from "./learnMaterialProblem";

/** A web page to read. Its address stays in memory: a saved topic names only the site. */
export interface LearnPageInput {
  readonly url: string;
  readonly sourceId: string;
}
type LearnMaterialInput = File | LearnLibraryCourse | LearnPageInput;

export interface TopicMaterialClient {
  environmentId: EnvironmentId;
  upload: typeof uploadLearnFile;
  pageReader: LearnPageReader | null;
  draftId: string;
  actions: Pick<
    LearnLibraryRpcClient,
    "addMaterial" | "removeMaterial" | "allowMaterial" | "listMaterials" | "getDraft"
  >;
  ensure: () => Promise<LearnDraft | null>;
  /** Keeps an emptied draft until its last upload has ended. */
  track: (upload: Promise<void>) => void;
  remember: (draft: LearnDraft) => void;
}

export async function addLearnMaterial(
  client: Pick<TopicMaterialClient, "environmentId" | "upload" | "pageReader" | "actions">,
  gt: ReturnType<typeof useGT>,
  owner: LearnMaterialOwner,
  input: LearnMaterialInput,
  progress: (value: number) => void,
  { replaces, signal }: { replaces?: string | undefined; signal?: AbortSignal | undefined } = {},
) {
  const upload =
    "courseUid" in input || "sourceId" in input
      ? null
      : await client.upload(client.environmentId, input, "learn-material", progress);
  if (upload && !upload.ok) return { error: upload.message };
  progress(1);
  const result = await client.actions.addMaterial(
    {
      owner,
      item:
        "courseUid" in input
          ? { _tag: "Course", courseUid: input.courseUid }
          : "sourceId" in input
            ? { _tag: "Page", url: input.url, sourceId: input.sourceId }
            : { _tag: "File", attachmentId: upload!.attachmentId, name: input.name },
      ...(replaces ? { replaces } : {}),
    },
    signal,
  );
  if (!result.ok) {
    if (upload) deletePendingUpload(client.environmentId, upload.attachmentId);
    const page = "sourceId" in input ? (client.pageReader ?? undefined) : undefined;
    return {
      code: result.code,
      error: learnMaterialProblem(gt, result.materialProblem, page),
      problem: result.materialProblem,
    };
  }
  return { item: result.data };
}

/** Takes an item off the server. One that it does not have, such as a stopped page, is gone too. */
export async function removeLearnMaterial(
  actions: Pick<LearnLibraryRpcClient, "removeMaterial">,
  owner: LearnMaterialOwner,
  sourceId: string,
) {
  const result = await actions.removeMaterial({ owner, sourceId });
  return result.ok || result.code === "not_found" ? null : result;
}

export type Addition = {
  id: string;
  kind: "file" | "course";
  sizeBytes?: number;
  courseUid?: string;
  /** Set for a web page. `site` is all that the chip shows and the topic keeps. */
  page?: { url: string; site: string; stop: AbortController } | undefined;
  progress?: number;
  error?: string;
  problem?: LearnMaterialProblem | undefined;
  item?: LearnMaterial | undefined;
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
  const reads = useRef(new Map<string, NonNullable<Addition["page"]>>());
  /** Pages on their way off the server. Each gives its ID when the server still has it. */
  const drops = useRef(new Set<Promise<string | null>>());
  const [raw, setRaw] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const [adds, setAdds] = useState<Addition[]>([]);
  const [error, setError] = useState<string>();
  const [changing, setChanging] = useState(false);
  const [removed, setRemoved] = useState<readonly string[]>([]);
  const [declined, setDeclined] = useState<readonly string[]>([]);
  const pageIds = new Set(adds.flatMap((add) => (add.page ? [add.id] : [])));
  // A page leaves with its chip. The draft that no longer lists it arrives a moment later.
  const remote = (draft ? learnDraftMaterials(draft) : []).filter(
    ({ sourceId }) => !(pageIds.has(sourceId) && removed.includes(sourceId)),
  );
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
  const failures = adds.filter((add) => add.error && ids.has(add.id));
  const failed = failures[0];
  const missing = Array.from(ids).some((id) => !items.some((item) => item.sourceId === id));
  const consent = edit.attached.filter((item) => item.needsConsent);
  const problem =
    failed?.error ??
    (pending.length || changing
      ? pending.length && pending.every((add) => add.page)
        ? gt`${plural({ count: pending.length }, { one: part`Reading ${{ count: pending.length }} page…`, other: part`Reading ${{ count: pending.length }} pages…` })}`
        : gt`Wait for Heurel to finish reading your material.`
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

  const update = (id: string, patch: Partial<Addition>) =>
    setAdds((current) => current.map((add) => (add.id === id ? { ...add, ...patch } : add)));
  const owner = { _tag: "Draft", draftId: client?.draftId ?? "" } as const;
  const addItems = (inputs: readonly (File | URL | LearnLibraryCourse)[]) => {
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
      const page =
        input instanceof URL
          ? { url: input.href, site: pageSite(input), stop: new AbortController() }
          : undefined;
      if (page) reads.current.set(id, page);
      const addition: Addition =
        input instanceof URL
          ? { id, kind: "file", page }
          : "courseUid" in input
            ? { id, kind: "course", courseUid: input.courseUid }
            : { id, kind: "file", sizeBytes: input.size, progress: 0 };
      const limit = learnMaterialLimit(reserved, addition);
      if (limit) {
        setAdds((current) => [
          ...current,
          { ...addition, error: learnMaterialProblem(gt, limit), problem: limit },
        ]);
        return [id];
      }
      reserved.push(addition);
      setAdds((current) => [...current, addition]);
      const upload = queue(async () => {
        const fail = (message: string) => update(id, { error: message });
        try {
          const signal = page?.stop.signal;
          if (signal?.aborted) return;
          const ready = await client.ensure();
          if (signal?.aborted) return;
          if (!ready) return fail(learnMaterialProblem(gt));
          const result = await addLearnMaterial(
            client,
            gt,
            owner,
            input instanceof URL ? { url: input.href, sourceId: id } : input,
            (progress) => update(id, { progress }),
            { signal },
          );
          if (!signal?.aborted) update(id, result);
        } catch {
          fail(learnMaterialProblem(gt));
        }
      });
      client.track(upload);
      return [id];
    });
  };
  /** An undo can bring the chip back, which then offers to read the page again. */
  const dropped = {
    item: undefined,
    error: gt`You removed this page. Read it again to use it.`,
  };
  /** Stops a page that is being read, and takes one that was saved off the server at once. */
  const dropPage = (id: string) => {
    const page = reads.current.get(id);
    if (!client || !page) return;
    page.stop.abort();
    update(id, dropped);
    setRemoved((current) => [...current, id]);
    const drop = takeOff(client, id);
    drops.current.add(drop);
    void drop.finally(() => drops.current.delete(drop));
  };
  const takeOff = async ({ actions, draftId, remember }: TopicMaterialClient, id: string) => {
    const gone = await removeLearnMaterial(actions, owner, id).then(
      (problem) => !problem,
      () => false,
    );
    const refreshed = await actions.getDraft({ draftId }).catch(() => null);
    if (refreshed?.ok && refreshed.data) remember(refreshed.data);
    if (gone) return null;
    // Sending the topic tries again first, so the tutor never gets it.
    setShown((current) => new Set([...current, id]));
    setRemoved((current) => current.filter((sourceId) => sourceId !== id));
    return id;
  };
  /** Waits for the pages that are leaving, and returns those that the server still has. */
  const stillThere = async () =>
    (await Promise.all(drops.current)).flatMap((sourceId) => (sourceId ? [{ sourceId }] : []));
  const change = (text: string) => {
    setDirty(true);
    setRaw(text);
    setError(undefined);
    const named = learnTopicSourceIds(text);
    // The sent topic can come back with "Keep this topic", so its pages stay until the next send.
    const kept = sent ? learnTopicSourceIds(initial) : new Set<string>();
    for (const add of adds)
      if (add.page && !add.error && !named.has(add.id) && !kept.has(add.id)) dropPage(add.id);
  };
  const mutate = async (targets: readonly Pick<LearnMaterial, "sourceId">[], allow = false) => {
    if (!client || !targets.length) return true;
    setChanging(true);
    setError(undefined);
    let ok = true;
    const gone: string[] = [];
    for (const { sourceId } of targets) {
      const result = allow
        ? await client.actions.allowMaterial({ owner, sourceId })
        : await removeLearnMaterial(client.actions, owner, sourceId);
      if (result && !result.ok) {
        setError(learnMaterialProblem(gt, result.materialProblem));
        ok = false;
        break;
      }
      if (!allow) gone.push(sourceId);
    }
    const refreshed = await client.actions.getDraft({ draftId: client.draftId });
    // Together with the caller's change of the text, so a chip never shows an error on its way out.
    setRemoved((previous) => [...previous, ...gone]);
    for (const id of gone) if (reads.current.has(id)) update(id, dropped);
    if (refreshed.ok) {
      if (refreshed.data) client.remember(refreshed.data);
    } else {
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
    offer: client?.pageReader
      ? findLearnPageOffer(
          raw,
          new Set([
            ...declined,
            ...adds.flatMap(({ page }) => (page ? [pageAddressKey(new URL(page.url))] : [])),
          ]),
        )
      : null,
    declineOffer: (key: string) => setDeclined((current) => [...current, key]),
    error,
    problem,
    /** Every item in the topic that could not be added, each with its own ways out. */
    failures,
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
      if (!(await mutate([...added, ...(await stillThere())]))) return false;
      const kept = items.filter((item) => !added.includes(item));
      setRaw(client ? reconcileLearnTopic(initial, kept, new Set()).text : initial);
      return true;
    },
    removeBeforeSend: async () => mutate([...sync.remove, ...(await stillThere())]),
    allow: (item: LearnMaterial) => mutate([item], true),
    omit,
    /** Stops a page and takes its chip away. */
    stop: (id: string) => {
      if (!adds.find((row) => row.id === id)?.error) dropPage(id);
      omit(id);
    },
    /** The reference goes last, so the learner can try again when the server did not answer. */
    remove: async (item: LearnMaterial) => {
      if (await mutate([item])) omit(item.sourceId);
    },
  };
}

export type LearnTopicState = ReturnType<typeof useLearnTopic>;
