import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnConnectedCourse } from "@heurel/contracts/learn";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useLearnLibraryRpcClient } from "~/rpc/learn";
import { useServerConfigs } from "~/state/entities";

export function useLearnConnectedCourses({
  environmentId,
  courseUid,
  initialOpenSourceIds,
  onCourseRemoved,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly courseUid: string | undefined;
  readonly initialOpenSourceIds?: ReadonlyArray<string> | undefined;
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
  const [openState, setOpenState] = useState<{
    readonly key: string | null;
    readonly ids: ReadonlyArray<string>;
    readonly seeded: boolean;
  }>(() => ({
    key: scopeKey,
    ids: scopeKey !== null && initialOpenSourceIds ? [...initialOpenSourceIds] : [],
    seeded: scopeKey !== null,
  }));

  if (openState.key !== scopeKey) {
    const useInitial = !openState.seeded && scopeKey !== null;
    setOpenState({
      key: scopeKey,
      ids: useInitial && initialOpenSourceIds ? [...initialOpenSourceIds] : [],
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

  const applyCourses = (key: string, nextCourses: ReadonlyArray<LearnConnectedCourse>) => {
    const prev = prevCoursesRef.current;
    if (prev.key === key && prev.courses.length > 0) {
      const nextIds = new Set(nextCourses.map((course) => course.sourceId));
      for (const oldCourse of prev.courses) {
        if (!nextIds.has(oldCourse.sourceId)) {
          notifyRemoved({ sourceId: oldCourse.sourceId, title: oldCourse.title });
        }
      }
    }
    prevCoursesRef.current = { key, courses: nextCourses };
    setState({ key, courses: nextCourses });
    setOpenState((current) => {
      if (current.key !== key) return current;
      const nextIds = new Set(nextCourses.map((course) => course.sourceId));
      const kept = current.ids.filter((id) => nextIds.has(id));
      return kept.length === current.ids.length ? current : { ...current, ids: kept };
    });
  };

  const runLoad = (liveOnly: boolean): Promise<void> => {
    if (!scopeKey || !courseUid) return Promise.resolve();
    const key = scopeKey;
    const seq = ++seqRef.current;
    const readLive = () =>
      actions
        .connectedCourses({ courseUid, live: true })
        .catch(() => null)
        .then((live) => {
          if (seqRef.current !== seq || !live?.ok) return;
          applyCourses(key, live.data.courses);
        });
    if (liveOnly) return readLive();
    return actions
      .connectedCourses({ courseUid, live: false })
      .catch(() => null)
      .then((saved) => {
        if (seqRef.current !== seq) return;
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
  const openSourceIds = new Set(openState.key === scopeKey ? openState.ids : []);

  const setCourseOpen = (sourceId: string, open: boolean) => {
    if (!scopeKey) return;
    setOpenState((current) => {
      const ids = current.key === scopeKey ? current.ids : [];
      const has = ids.includes(sourceId);
      if (open && has) return current;
      if (!open && !has) return current;
      return {
        ...current,
        key: scopeKey,
        ids: open ? [...ids, sourceId] : ids.filter((id) => id !== sourceId),
      };
    });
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
