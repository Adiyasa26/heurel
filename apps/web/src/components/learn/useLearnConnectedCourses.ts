import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnConnectedCourse } from "@heurel/contracts/learn";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useLearnLibraryRpcClient } from "~/rpc/learn";
import { useServerConfigs } from "~/state/entities";

export function useLearnConnectedCourses({
  environmentId,
  courseUid,
  initialHiddenSourceIds,
  onCourseRemoved,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly courseUid: string | undefined;
  readonly initialHiddenSourceIds?: ReadonlyArray<string> | undefined;
  readonly onCourseRemoved?:
    | ((course: { readonly sourceId: string; readonly title: string }) => void)
    | undefined;
}) {
  const configs = useServerConfigs();
  const actions = useLearnLibraryRpcClient(environmentId);
  const envInfo = environmentId ? configs.get(environmentId)?.environment : undefined;
  const enabled = envInfo?.capabilities.learnConnectedCourses === true;
  const computerLabel = envInfo?.label ?? null;

  const scopeKey =
    enabled && environmentId && courseUid ? JSON.stringify([environmentId, courseUid]) : null;
  const [state, setState] = useState<{
    readonly key: string | null;
    readonly courses: ReadonlyArray<LearnConnectedCourse>;
  }>({ key: null, courses: [] });
  // Lessons show on the map unless the learner hid them, now or before they left this map.
  const [openState, setOpenState] = useState<{
    readonly key: string | null;
    readonly hidden: ReadonlySet<string>;
    readonly seeded: boolean;
  }>(() => ({
    key: scopeKey,
    hidden: new Set(scopeKey !== null ? initialHiddenSourceIds : []),
    seeded: scopeKey !== null,
  }));

  if (openState.key !== scopeKey) {
    const useInitial = !openState.seeded && scopeKey !== null;
    setOpenState({
      key: scopeKey,
      hidden: new Set(useInitial ? initialHiddenSourceIds : []),
      seeded: openState.seeded || scopeKey !== null,
    });
  }

  const seqRef = useRef(0);
  const prevCoursesRef = useRef<{
    key: string | null;
    courses: ReadonlyArray<LearnConnectedCourse>;
  }>({ key: null, courses: [] });
  const notifyRemoved = useStableCallback(
    (course: { readonly sourceId: string; readonly title: string }) => {
      onCourseRemoved?.(course);
    },
  );

  const hideCourse = (key: string, sourceId: string, hide: boolean) =>
    setOpenState((current) => {
      if (current.key !== key || current.hidden.has(sourceId) === hide) return current;
      const hidden = new Set(current.hidden);
      if (hide) hidden.add(sourceId);
      else hidden.delete(sourceId);
      return { ...current, hidden };
    });

  const applyCourses = (key: string, nextCourses: ReadonlyArray<LearnConnectedCourse>) => {
    const prev = prevCoursesRef.current;
    if (prev.key === key && prev.courses.length > 0) {
      const nextIds = new Set(nextCourses.map((course) => course.sourceId));
      for (const oldCourse of prev.courses) {
        if (!nextIds.has(oldCourse.sourceId)) {
          // Connected again later, it starts with its lessons shown.
          hideCourse(key, oldCourse.sourceId, false);
          notifyRemoved({ sourceId: oldCourse.sourceId, title: oldCourse.title });
        }
      }
    }
    prevCoursesRef.current = { key, courses: nextCourses };
    setState({ key, courses: nextCourses });
  };

  /** The courses as they are now, null when they could not be read, or "replaced" by a newer read. */
  const runLoad = (
    liveOnly: boolean,
  ): Promise<ReadonlyArray<LearnConnectedCourse> | "replaced" | null> => {
    if (!scopeKey || !courseUid) return Promise.resolve(null);
    const key = scopeKey;
    const seq = ++seqRef.current;
    const readLive = () =>
      actions
        .connectedCourses({ courseUid, live: true })
        .catch(() => null)
        .then((live) => {
          if (seqRef.current !== seq) return "replaced";
          if (!live?.ok) return null;
          applyCourses(key, live.data.courses);
          return live.data.courses;
        });
    if (liveOnly) return readLive();
    return actions
      .connectedCourses({ courseUid, live: false })
      .catch(() => null)
      .then((saved) => {
        if (seqRef.current !== seq) return "replaced";
        if (saved?.ok) applyCourses(key, saved.data.courses);
        return readLive();
      });
  };

  const readOnMount = useEffectEvent(() => runLoad(false));

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- load connected courses after the own course arrives (saved picture first, then live results)
  useEffect(() => {
    if (!scopeKey) {
      seqRef.current += 1;
      prevCoursesRef.current = { key: null, courses: [] };
      return;
    }
    void readOnMount();
    return () => {
      seqRef.current += 1;
    };
  }, [scopeKey]);

  const courses = scopeKey !== null && state.key === scopeKey ? state.courses : [];
  const hidden = openState.key === scopeKey ? openState.hidden : null;
  const openSourceIds = new Set(
    courses.flatMap(({ sourceId }) => (hidden?.has(sourceId) ? [] : [sourceId])),
  );

  const setCourseOpen = (sourceId: string, open: boolean) => {
    if (scopeKey) hideCourse(scopeKey, sourceId, !open);
  };

  return {
    enabled,
    computerLabel,
    courses,
    openSourceIds,
    setCourseOpen,
    refresh: () => runLoad(true),
  };
}
