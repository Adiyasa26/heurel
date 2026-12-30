import {
  buildLearnShownLesson,
  type LearnShownLesson,
} from "@heurel/client-runtime/learn-simplified";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnNodeDocument,
  LearnSelectionAnchor,
  LearnSimplification,
  LearnSimplifyScope,
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { useEffect, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { randomUUID } from "~/lib/utils";
import { useLearnPermissions, useLearnRpcClient } from "~/rpc/learn";
import { useServerConfigs } from "~/state/entities";

/** A part on its way to the model, or one that failed and can be sent again. */
interface LearnSimplifyJob {
  /** The part's own id, or a new one while it has no simpler text yet. */
  readonly id: string;
  readonly anchor: LearnSelectionAnchor;
  readonly scope: LearnSimplifyScope;
  readonly problem?: string | undefined;
}

/** The simpler parts of the lesson that is open, and what can be done with them. */
export interface LearnSimplifier {
  readonly lesson: LearnShownLesson;
  readonly records: ReadonlyMap<string, LearnSimplification>;
  readonly jobs: ReadonlyMap<string, LearnSimplifyJob>;
  readonly canSimplify: boolean;
  readonly canSwitch: boolean;
  readonly simplify: (target: {
    readonly anchor: LearnSelectionAnchor;
    readonly scope: LearnSimplifyScope;
  }) => void;
  /** Asks the model again, for a part that failed or for another simpler text. */
  readonly retry: (id: string) => void;
  /** Takes away the message of a part that failed. */
  readonly dismiss: (id: string) => void;
  readonly setActive: (id: string, active: boolean) => void;
  readonly remove: (id: string) => void;
}

const NO_RECORDS: ReadonlyArray<LearnSimplification> = [];

/** Null while the lesson cannot have simpler parts: locked, or on a server without them. */
export function useLearnSimplifications({
  environmentId,
  modelSelection,
  node,
  workspaceRoot,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string | null;
  readonly node: LearnNodeDocument | null;
  readonly modelSelection: ModelSelection | undefined;
}): LearnSimplifier | null {
  const client = useLearnRpcClient(environmentId);
  const { canReadSimplifications, canSimplify, canSwitchSimplification } =
    useLearnPermissions(environmentId);
  const configs = useServerConfigs();
  const supported =
    environmentId !== null &&
    configs.get(environmentId)?.environment.capabilities.learnSimplify === true;
  const ref =
    supported &&
    canReadSimplifications &&
    workspaceRoot &&
    node !== null &&
    node.status !== "locked"
      ? { workspaceRoot, courseId: node.courseId, nodeSlug: node.slug }
      : null;
  const key =
    ref === null
      ? null
      : JSON.stringify([environmentId, workspaceRoot, ref.courseId, ref.nodeSlug]);
  const material = node?.zoomContent.material;

  const [loaded, setLoaded] = useState<{
    readonly key: string;
    readonly records: ReadonlyArray<LearnSimplification>;
  } | null>(null);
  // Counts the changes made here, so a list that the server sent before one does not undo it.
  const changes = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [jobs, setJobs] = useState<ReadonlyArray<LearnSimplifyJob & { readonly key: string }>>([]);

  const list = useStableCallback(async (isCurrent: () => boolean) => {
    if (ref === null || key === null) return;
    const before = changes.current;
    const result = await client.listSimplifications(ref);
    if (!isCurrent()) return;
    if (changes.current !== before) setAttempt((current) => current + 1);
    // Without the list the lesson shows its own text, which is always right.
    else if (result.ok) setLoaded({ key, records: result.data });
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- loads the lesson's simpler parts from the server, again when the text changes because a part can come or go with it
  useEffect(() => {
    if (key === null) return;
    let current = true;
    void list(() => current);
    return () => {
      current = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- New lesson text or another attempt asks the server again.
  }, [key, material, attempt, list]);

  if (ref === null || key === null || material === undefined) return null;

  const records = loaded !== null && loaded.key === key ? loaded.records : NO_RECORDS;
  const ownJobs = jobs.filter((job) => job.key === key);
  const known = new Set(records.map(({ id }) => id));
  const lesson = buildLearnShownLesson(material, [
    ...records.map(({ active, anchor, hardTerms, id, simplifiedMarkdown }) => ({
      id,
      anchor,
      simplified: active
        ? { markdown: simplifiedMarkdown, hardTerms: hardTerms.map(({ term }) => term) }
        : undefined,
    })),
    ...ownJobs.filter(({ id }) => !known.has(id)),
  ]);

  const edit = (
    change: (records: ReadonlyArray<LearnSimplification>) => ReadonlyArray<LearnSimplification>,
  ) => {
    changes.current += 1;
    setLoaded((current) =>
      current !== null && current.key !== key
        ? current
        : { key, records: change(current?.records ?? NO_RECORDS) },
    );
  };
  const fail = (job: LearnSimplifyJob, problem: string) =>
    setJobs((current) => [...current.filter(({ id }) => id !== job.id), { ...job, key, problem }]);
  const dismiss = (id: string) => setJobs((current) => current.filter((job) => job.id !== id));

  const run = async (job: LearnSimplifyJob) => {
    if (modelSelection === undefined) return;
    const { anchor, id, scope } = job;
    const running = { id, anchor, scope, key };
    setJobs((current) => [...current.filter((other) => other.id !== id), running]);
    const result = await client.simplifyPassage({
      ...ref,
      anchor,
      scope,
      modelSelection,
      ...(known.has(id) ? { regenerate: true } : {}),
    });
    if (!result.ok) {
      fail(running, result.message);
      return;
    }
    dismiss(id);
    edit((current) => [...current.filter((other) => other.id !== result.data.id), result.data]);
  };
  const course = { workspaceRoot: ref.workspaceRoot, courseId: ref.courseId };
  /** Shows a change at once, and takes it back when the server refuses it. */
  const change = async (
    record: LearnSimplification,
    after: LearnSimplification | null,
    save: () => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>,
  ) => {
    const put = (next: LearnSimplification | null) =>
      edit((current) => [
        ...current.filter(({ id }) => id !== record.id),
        ...(next === null ? [] : [next]),
      ]);
    dismiss(record.id);
    put(after);
    const result = await save();
    if (result.ok) return;
    put(record);
    fail(record, result.message);
  };

  return {
    lesson,
    records: new Map(records.map((record) => [record.id, record])),
    jobs: new Map(ownJobs.map((job) => [job.id, job])),
    canSimplify: canSimplify && modelSelection !== undefined,
    canSwitch: canSwitchSimplification,
    simplify: (target) => void run({ ...target, id: `new-${randomUUID()}` }),
    retry: (id) => {
      const job =
        records.find((record) => record.id === id) ?? ownJobs.find((own) => own.id === id);
      if (job !== undefined) void run(job);
    },
    dismiss,
    setActive: (id, active) => {
      const record = records.find((other) => other.id === id);
      if (record === undefined) return;
      void change(record, { ...record, active }, () =>
        client.setSimplificationActive({ ...course, simplificationId: id, active }),
      );
    },
    remove: (id) => {
      const record = records.find((other) => other.id === id);
      if (record === undefined) return;
      void change(record, null, () =>
        client.deleteSimplification({ ...course, simplificationId: id }),
      );
    },
  };
}
