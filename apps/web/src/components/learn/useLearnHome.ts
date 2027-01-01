import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@heurel/client-runtime/environment";
import {
  isLearnChapterWritingOpen,
  isLearnChapterWritingPaused,
} from "@heurel/client-runtime/state/learn";
import {
  type LearnHomeCourse,
  type LearnHomeDraft,
  type LearnHomeIsland,
  learnHomeIslands,
} from "@heurel/client-runtime/state/learn-home";
import { resolvePendingThreadAttention } from "@heurel/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnLand } from "@heurel/contracts/learn";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { learnKnowledgeQuery, learnLandQuery } from "~/rpc/learn";
import { useServerConfigs } from "~/state/entities";
import { environmentThreadShells } from "~/state/threads";
import {
  courseWriting,
  useCurrentLearnCourse,
  type CurrentLearnCourse,
} from "./learnCurrentCourse";
import { isSparseLearnHome, type LearnHomeItem } from "./learnHomeMap";
import { useLearnIslandInks } from "./learnIslandInks";
import {
  frameLearnIsland,
  learnCourseSketch,
  learnDraftSketch,
  type LearnIslandSketch,
  plainLearnSketch,
} from "./learnIslandPaint";
import {
  isLearnDraftInProgress,
  isNewLearnCourse,
  learnPaperStatus,
  type LearnPaperStatus,
  seedHash,
} from "./learnLibrary.logic";
import type { useLearnLibrary } from "./useLearnLibrary";

type Studio = ReturnType<typeof useLearnLibrary>;

/** Reading every course from disk takes over a second, so one look at the map does not repeat it. */
const LIVE_EVERY_MS = 5 * 60_000;
const WRITING_EVERY_MS = 15_000;
const readLiveAt = new Map<EnvironmentId, number>();
const NO_LAND = Atom.make(AsyncResult.initial<LearnLand, never>());

/** The map as saved, at once, and read again from every course in the background. */
function useLearnLand(environmentId: EnvironmentId, isWriting: boolean, canReadLive: boolean) {
  const isSupported =
    useServerConfigs().get(environmentId)?.environment.capabilities.learnLand === true;
  const saved = learnLandQuery({ environmentId, input: { live: false } });
  const result = useAtomValue(isSupported ? saved : NO_LAND);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- asks the server to read the courses again while the map is on screen
  useEffect(() => {
    // Both read every course, and together the library would take twice as long to show.
    if (!isSupported || !canReadLive) return;
    if (Date.now() - (readLiveAt.get(environmentId) ?? 0) < LIVE_EVERY_MS) return;
    return appAtomRegistry.subscribe(
      learnLandQuery({ environmentId, input: { live: true } }),
      (live) => {
        if (!AsyncResult.isSuccess(live) || live.waiting) return;
        readLiveAt.set(environmentId, Date.now());
        appAtomRegistry.refresh(saved);
        appAtomRegistry.refresh(learnKnowledgeQuery({ environmentId, input: { live: false } }));
      },
      { immediate: true },
    );
  }, [environmentId, canReadLive, isSupported, saved]);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a course's folder grows while a tutor writes it, and no event tells
  useEffect(() => {
    if (!isSupported || !isWriting) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") appAtomRegistry.refresh(saved);
    }, WRITING_EVERY_MS);
    return () => {
      clearInterval(timer);
      // Once more for what was written last.
      appAtomRegistry.refresh(saved);
    };
  }, [isSupported, isWriting, saved]);
  return {
    land: AsyncResult.getOrElse(result, () => null),
    isSettled: !isSupported || !AsyncResult.isInitial(result),
  };
}

const workersAtom = Atom.family((key: string) => {
  const [environmentId, ids] = JSON.parse(key) as [EnvironmentId, ReadonlyArray<ThreadId>];
  return Atom.make(
    (get) =>
      new Map(
        ids.map((id) => {
          const ref = scopeThreadRef(environmentId, id);
          const shell = get(environmentThreadShells.quietThreadShellAtom(ref));
          const attention = resolvePendingThreadAttention(
            shell,
            get(environmentThreadShells.childThreadInputsAtom(ref)),
          );
          return [id, { shell, attention, needs: attention?.kind ?? null }] as const;
        }),
      ),
  );
});

export type LearnHomeCourseState =
  | "missing"
  | "unreadable"
  /** Opening it asks the learner something about their results, or says why they are not shown. */
  | "results"
  | "approval"
  | "question"
  | "paused"
  | "unfinished"
  | "writing"
  | "new"
  | null;

export type LearnHomeEntry =
  | {
      readonly kind: "course";
      readonly island: LearnHomeCourse;
      readonly state: LearnHomeCourseState;
      readonly activity: import("./LearnCourseGeneration").LearnActivityTarget | null;
      /** Set on the course to go on with. */
      readonly current: CurrentLearnCourse | undefined;
    }
  | {
      readonly kind: "draft";
      readonly island: LearnHomeDraft;
      readonly state: LearnPaperStatus;
    }
  | { readonly kind: "free"; readonly island: Extract<LearnHomeIsland, { kind: "free" }> };

const sizeOf = (entry: LearnHomeEntry, isSparse: boolean) =>
  entry.kind !== "course" ? (isSparse ? 184 : 180) : !isSparse ? 216 : entry.current ? 290 : 232;

function sketchOf({ island }: LearnHomeEntry): LearnIslandSketch {
  if (island.kind === "course" && island.land?.island) return learnCourseSketch(island.land);
  if (island.kind === "course")
    return { ...plainLearnSketch(seedHash(island.key) % 7), color: island.color };
  return learnDraftSketch({
    color: island.color,
    island: island.kind === "draft" ? island.land?.island : undefined,
  });
}

/** Everything on the map of all courses, ready to be drawn and moved. */
export function useLearnHome(studio: Studio, isMapShown: boolean) {
  const { drafts, environmentId, library, writing } = studio;
  const current = useCurrentLearnCourse(studio) ?? undefined;
  const { isSettled, land } = useLearnLand(
    environmentId,
    isMapShown &&
      (drafts.some((draft) => draft.phase === "generating") ||
        !!library?.courses.some((course) =>
          isLearnChapterWritingOpen(courseWriting(writing, course) || undefined),
        )),
    isMapShown && library !== null,
  );
  const inks = useLearnIslandInks();
  const islands = isSettled ? learnHomeIslands({ library, drafts, land }) : [];

  const openWritingOf = (island: LearnHomeIsland) => {
    const found =
      island.kind === "course" && island.course && courseWriting(writing, island.course);
    return isLearnChapterWritingOpen(found || undefined) ? found || undefined : undefined;
  };
  const workerOf = (island: LearnHomeIsland): ThreadId | undefined =>
    island.kind === "draft" && isLearnDraftInProgress(island.draft)
      ? island.draft.lastAttempt?.threadId
      : openWritingOf(island)?.threadId;
  const workers = useAtomValue(
    workersAtom(
      JSON.stringify([environmentId, islands.flatMap((island) => workerOf(island) ?? [])]),
    ),
  );

  const stateOf = (island: LearnHomeCourse): LearnHomeCourseState => {
    if (island.isMissing) return "missing";
    if (island.isUnreadable) return "unreadable";
    const { course } = island;
    if (!course) return null;
    if (course.resultsIssue) return "results";
    const open = openWritingOf(island);
    if (open) {
      const worker = workers.get(open.threadId);
      if (worker?.needs) return worker.needs === "approval" ? "approval" : "question";
      return isLearnChapterWritingPaused(open, worker?.shell) ? "paused" : "writing";
    }
    if (courseWriting(writing, course)?.ended !== undefined) return "unfinished";
    return isNewLearnCourse(course) ? "new" : null;
  };
  const entries: ReadonlyArray<LearnHomeEntry> = islands.map((island) => {
    if (island.kind === "free") return { kind: "free", island };
    if (island.kind === "draft") {
      const worker = workers.get(workerOf(island)!);
      return { kind: "draft", island, state: learnPaperStatus(island.draft, worker?.needs) };
    }
    const threadId = workerOf(island);
    const attention = threadId && workers.get(threadId)?.attention;
    return {
      kind: "course",
      island,
      activity:
        threadId && attention
          ? { threadId, initialThreadRef: attention.thread, focusRequest: attention.kind }
          : null,
      state: stateOf(island),
      current: current && island.course === current.course ? current : undefined,
    };
  });
  const isSparse = isSparseLearnHome(entries.length);
  const items: ReadonlyArray<LearnHomeItem> = entries.map((entry) => {
    const { key, kind, x, y } = entry.island;
    const sketch = sketchOf(entry);
    const size = sizeOf(entry, isSparse);
    return {
      key,
      x,
      y,
      frame: frameLearnIsland(sketch, size),
      picture: { sketch, inks, size, density: 2 },
      mark:
        kind === "free"
          ? "free"
          : kind === "draft"
            ? "quiet"
            : entry.kind === "course" && entry.current
              ? "current"
              : "course",
    };
  });
  return {
    land,
    entries,
    items,
    isSparse,
    /** The course to go on with. The map opens on it. */
    start: current?.course.courseUid,
    /** The map can be drawn. Names and counts of the library may still arrive. */
    isReady: isSettled && (library !== null || land !== null),
  };
}

export type LearnHome = ReturnType<typeof useLearnHome>;
