import { create } from "zustand";

import type { LearnTransferMark } from "./learnAdaptive.logic";

// Only the start of a challenge lives here; the schedule (FSRS) and every result are server state.
// A mark is per device: starting on one device and checking on another still records the check,
// it just reads as a regular attempt there.
const STORAGE_KEY = "heurel:learn-transfer-marks:v2";

type Marks = Readonly<Record<string, LearnTransferMark>>;

const browserStorage = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

function readMarks(): Marks {
  try {
    const raw = browserStorage()?.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed !== null && typeof parsed === "object" ? (parsed as Marks) : {};
  } catch {
    return {};
  }
}

const useLearnTransferMarks = create<{ readonly marks: Marks }>()(() => ({ marks: readMarks() }));

function writeMarks(marks: Marks) {
  useLearnTransferMarks.setState({ marks });
  try {
    browserStorage()?.setItem(STORAGE_KEY, JSON.stringify(marks));
  } catch {
    // Storage full or blocked: the mark still holds for this session.
  }
}

/** Course ids and slugs repeat across workspaces and environments, so a mark is keyed by all four. */
export interface LearnTransferScope {
  readonly environmentId: string | null;
  readonly workspaceRoot: string;
  readonly courseId: string;
  readonly slug: string;
}

const markKey = (scope: LearnTransferScope) =>
  JSON.stringify([scope.environmentId, scope.workspaceRoot, scope.courseId, scope.slug]);

export function useLearnTransferMark(scope: LearnTransferScope): LearnTransferMark | null {
  const key = markKey(scope);
  return useLearnTransferMarks((state) => state.marks[key] ?? null);
}

export function startLearnTransfer(scope: LearnTransferScope, mark: LearnTransferMark): void {
  writeMarks({ ...useLearnTransferMarks.getState().marks, [markKey(scope)]: mark });
}

export function peekLearnTransfer(scope: LearnTransferScope): void {
  const key = markKey(scope);
  const marks = useLearnTransferMarks.getState().marks;
  const mark = marks[key];
  if (mark === undefined || mark.peeked) return;
  writeMarks({ ...marks, [key]: { ...mark, peeked: true } });
}

export function endLearnTransfer(scope: LearnTransferScope): void {
  const key = markKey(scope);
  const { [key]: _ended, ...rest } = useLearnTransferMarks.getState().marks;
  writeMarks(rest);
}
