import type {
  LearnCompareCourseSourcesInput,
  LearnCompareCourseSourcesResult,
  LearnConflictResolution,
  LearnListSourceConflictsResult,
  LearnSourceConflict,
} from "@heurel/contracts/learn";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { LearnCallResult } from "~/rpc/learn";

/** Set for a course on a server that can compare its sources. */
export interface SourceConflictsBridge {
  /** Tells one course, on one machine, from another. */
  readonly courseKey: string;
  readonly modelLabel: string | undefined;
  readonly canCompare: boolean;
  readonly canResolve: boolean;
  readonly hasLessons: boolean;
  readonly list: () => Promise<LearnCallResult<LearnListSourceConflictsResult>>;
  readonly compare: (
    input: Pick<LearnCompareCourseSourcesInput, "sourceIds" | "includeLessons">,
    signal: AbortSignal,
  ) => Promise<LearnCallResult<LearnCompareCourseSourcesResult>>;
  readonly resolve: (
    conflictId: string,
    resolution: LearnConflictResolution,
  ) => Promise<LearnCallResult<LearnSourceConflict>>;
  readonly openLesson: (nodeSlug: string) => void;
  readonly askTutor: ((conflict: LearnSourceConflict) => void) | undefined;
}

export type ConflictComparison =
  | { readonly kind: "comparing"; readonly stop: AbortController }
  | { readonly kind: "compared"; readonly result: LearnCompareCourseSourcesResult }
  | { readonly kind: "failed"; readonly error: string };

interface CourseConflicts {
  readonly courseKey: string;
  readonly conflicts: ReadonlyArray<LearnSourceConflict>;
  readonly comparison?: ConflictComparison | undefined;
}

/** The disagreements that were found between the texts of the open course. */
export function useLearnSourceConflicts(
  bridge: SourceConflictsBridge | undefined,
  /** Changes when a source or lesson may have gone away. */
  revision: string,
  /** Changes each time the course was read, so when a lesson may say something else. */
  textRevision: string | undefined,
) {
  const courseKey = bridge?.courseKey;
  const [state, setState] = useState<CourseConflicts>();
  const [reviewing, setReviewing] = useState<string>();
  /** Goes up with each newer list of a course, so an older answer cannot replace it. */
  const versions = useRef(new Map<string, number>());
  const countVersion = (key: string) =>
    versions.current.set(key, (versions.current.get(key) ?? 0) + 1);
  const current = state !== undefined && state.courseKey === courseKey ? state : undefined;
  const conflicts = current?.conflicts ?? [];

  const update = (key: string, next: Partial<Omit<CourseConflicts, "courseKey">>) =>
    setState((known) => ({
      conflicts: [],
      ...(known?.courseKey === key ? known : {}),
      ...next,
      courseKey: key,
    }));

  const readKey =
    courseKey && JSON.stringify([courseKey, revision, conflicts.length > 0 && textRevision]);
  const lastRead = useRef(readKey);
  const read = useEffectEvent(async (wanted: string) => {
    if (bridge === undefined) return;
    const startedAt = versions.current.get(bridge.courseKey);
    const response = await bridge.list();
    if (
      response.ok &&
      lastRead.current === wanted &&
      versions.current.get(bridge.courseKey) === startedAt
    ) {
      update(bridge.courseKey, { conflicts: response.data.conflicts });
    }
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- reads the server's list for the open course, and again when its texts change
  useEffect(() => {
    lastRead.current = readKey;
    if (readKey !== undefined) void read(readKey);
  }, [readKey]);

  if (bridge === undefined) return undefined;
  return {
    ...bridge,
    conflicts,
    open: conflicts.filter(({ resolution }) => resolution === "unresolved"),
    comparison: current?.comparison,
    dismissComparison: () => update(bridge.courseKey, { comparison: undefined }),
    compare: async (input: Parameters<SourceConflictsBridge["compare"]>[0]) => {
      const key = bridge.courseKey;
      const stop = new AbortController();
      update(key, { comparison: { kind: "comparing", stop } });
      const response = await bridge.compare(input, stop.signal);
      if (stop.signal.aborted) return;
      countVersion(key);
      const ended: Partial<CourseConflicts> = response.ok
        ? {
            conflicts: response.data.conflicts,
            comparison: { kind: "compared", result: response.data },
          }
        : { comparison: { kind: "failed", error: response.message } };
      // Another course can be open by now, and this one reads its list again when it returns.
      setState((known) => (known?.courseKey === key ? { ...known, ...ended } : known));
    },
    stop: () => {
      if (current?.comparison?.kind === "comparing") current.comparison.stop.abort();
      update(bridge.courseKey, { comparison: undefined });
    },
    /** Resolves to a message when it could not be saved. */
    decide: async (conflictId: string, resolution: LearnConflictResolution) => {
      const key = bridge.courseKey;
      const response = await bridge.resolve(conflictId, resolution);
      if (!response.ok) return response.message;
      countVersion(key);
      setState((known) =>
        known?.courseKey === key
          ? {
              ...known,
              conflicts: known.conflicts.map((conflict) =>
                conflict.id === conflictId ? response.data : conflict,
              ),
            }
          : known,
      );
      return undefined;
    },
    isReviewing: reviewing === bridge.courseKey,
    review: () => setReviewing(bridge.courseKey),
    closeReview: () => setReviewing(undefined),
  };
}

export type SourceConflicts = NonNullable<ReturnType<typeof useLearnSourceConflicts>>;
