import type {
  LearnCheckFreshnessInput,
  LearnCheckFreshnessResult,
  LearnFreshness,
  LearnTarget,
} from "@heurel/contracts/learn";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import { hasDesktopLearnDiscovery } from "~/lib/desktopLearnOverlay";
import type { LearnCallResult } from "~/rpc/learn";

import { discoverLearnAppsOnce } from "./useLearnVersionDriftDeltaPack";

type Apps = LearnCheckFreshnessInput["discoveredApps"];

export interface LearnFreshnessBridge {
  /** Tells one course, on one machine, from another. */
  readonly courseKey: string;
  readonly target: LearnTarget | undefined;
  readonly canCheck: boolean;
  readonly canDismiss: boolean;
  readonly lessonTitle: (slug: string) => string | undefined;
  readonly openLesson: (slug: string) => void;
  readonly read: () => Promise<LearnCallResult<LearnFreshness>>;
  readonly check: (apps: Apps) => Promise<LearnCallResult<LearnCheckFreshnessResult>>;
  readonly dismiss: () => Promise<LearnCallResult<LearnFreshness>>;
}

type UpdateCheck =
  | { readonly kind: "checking" }
  | { readonly kind: "checked"; readonly result: LearnCheckFreshnessResult }
  | { readonly kind: "failed"; readonly error: string };

interface CourseFreshness {
  readonly courseKey: string;
  readonly freshness?: LearnFreshness | undefined;
  readonly check?: UpdateCheck | undefined;
  readonly dismissError?: string | undefined;
}

const canSeeVersion = (target: LearnTarget | undefined) =>
  target?.appId !== undefined && target.versionRange !== undefined && hasDesktopLearnDiscovery();

/** Only the course's own app: what else is on the computer is not the server's business. */
const findCourseApp = async (target: LearnTarget | undefined): Promise<Apps> => {
  if (!canSeeVersion(target)) return undefined;
  const app = (await discoverLearnAppsOnce()).find(({ appId }) => appId === target?.appId);
  return app?.version === undefined
    ? undefined
    : [{ appId: app.appId, displayName: app.displayName, version: app.version.slice(0, 200) }];
};

/** Which lessons of the open course may be out of date. */
export function useLearnFreshness(bridge: LearnFreshnessBridge | undefined) {
  const gt = useGT();
  const [state, setState] = useState<CourseFreshness>();
  const [reviewing, setReviewing] = useState<string>();
  /** Counts what the server was told per course, so an older read does not bring back what is gone. */
  const versions = useRef(new Map<string, number>());
  const courseKey = bridge?.courseKey;
  const openKey = useRef(courseKey);
  const current = state?.courseKey === courseKey ? state : undefined;

  const versionOf = (key: string) => versions.current.get(key) ?? 0;
  const update = (key: string, next: Partial<Omit<CourseFreshness, "courseKey">>) =>
    setState((known) => ({ ...(known?.courseKey === key ? known : {}), ...next, courseKey: key }));
  /** Another course can be open by now, and this one is read again when the learner returns. */
  const settle = (key: string, next: Partial<Omit<CourseFreshness, "courseKey">>) =>
    setState((known) => (known?.courseKey === key ? { ...known, ...next } : known));

  const read = useEffectEvent(async (key: string) => {
    if (bridge === undefined) return;
    const startedAt = versionOf(key);
    const response = await bridge.read();
    if (response.ok && versionOf(key) === startedAt && openKey.current === key) {
      update(key, { freshness: response.data });
    }
  });
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- reads what the server found out about the course that was opened
  useEffect(() => {
    openKey.current = courseKey;
    if (courseKey !== undefined) void read(courseKey);
  }, [courseKey]);

  if (bridge === undefined) return undefined;
  const key = bridge.courseKey;
  const lessons = (current?.freshness?.flaggedLessons ?? []).flatMap((lesson) => {
    const title = bridge.lessonTitle(lesson.slug);
    return title === undefined ? [] : [{ ...lesson, title }];
  });
  return {
    lessons,
    checkedAt: current?.freshness?.checkedAt,
    isDismissed: current?.freshness?.isDismissed === true,
    canCheck: bridge.canCheck,
    canDismiss: bridge.canDismiss,
    canSeeVersion: canSeeVersion(bridge.target),
    openLesson: bridge.openLesson,
    check: current?.check,
    dismissError: current?.dismissError,
    checkNow: async () => {
      update(key, { check: { kind: "checking" } });
      const response = await bridge.check(await findCourseApp(bridge.target));
      versions.current.set(key, versionOf(key) + 1);
      if (response.ok) {
        settle(key, {
          freshness: response.data.freshness,
          check: { kind: "checked", result: response.data },
        });
        return;
      }
      const error =
        response.materialProblem === "course-writing"
          ? gt`The tutor is writing in this course. Try again when it finishes.`
          : response.message;
      settle(key, { check: { kind: "failed", error } });
    },
    /** Resolves to whether it was saved. */
    dismiss: async () => {
      const response = await bridge.dismiss();
      versions.current.set(key, versionOf(key) + 1);
      settle(
        key,
        response.ok
          ? { freshness: response.data, dismissError: undefined }
          : { dismissError: response.message },
      );
      return response.ok;
    },
    isReviewing: reviewing === key,
    review: () => setReviewing(key),
    closeReview: () => setReviewing(undefined),
  };
}

export type LearnFreshnessState = NonNullable<ReturnType<typeof useLearnFreshness>>;
