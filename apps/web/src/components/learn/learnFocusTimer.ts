import type {
  DesktopLearnFocusTimerActionInput,
  DesktopLearnFocusTimerState,
} from "@heurel/contracts/ipc";

export type LearnFocusMode = DesktopLearnFocusTimerState["mode"];

export const LEARN_FOCUS_DURATION_SEC: Record<LearnFocusMode, number> = {
  focus: 25 * 60,
  short: 5 * 60,
  long: 15 * 60,
};

/** A long break replaces every fourth short one. */
const SESSIONS_PER_LONG_BREAK = 4;

export function createLearnFocusTimer(): DesktopLearnFocusTimerState {
  return {
    running: false,
    mode: "focus",
    durationSec: LEARN_FOCUS_DURATION_SEC.focus,
    remainingSec: LEARN_FOCUS_DURATION_SEC.focus,
    startedAtMs: null,
    sessionsCompleted: 0,
    quietFocus: false,
  };
}

/** `remainingSec` holds the time left when the run started, so a running timer counts from it. */
export function learnFocusRemainingSec(timer: DesktopLearnFocusTimerState, nowMs: number): number {
  if (!timer.running || timer.startedAtMs === null) return Math.max(0, timer.remainingSec);
  const elapsedSec = Math.floor(Math.max(0, nowMs - timer.startedAtMs) / 1000);
  return Math.max(0, timer.remainingSec - elapsedSec);
}

export function learnFocusProgress(timer: DesktopLearnFocusTimerState, nowMs: number): number {
  if (timer.durationSec <= 0) return 0;
  const remaining = learnFocusRemainingSec(timer, nowMs);
  return Math.min(1, Math.max(0, 1 - remaining / timer.durationSec));
}

export function learnFocusEndsAtMs(timer: DesktopLearnFocusTimerState, nowMs: number): number {
  return nowMs + learnFocusRemainingSec(timer, nowMs) * 1000;
}

/** `MM:SS`, with minutes past an hour kept as minutes. */
export function formatLearnFocusClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function nextModeAfter(timer: DesktopLearnFocusTimerState, sessionsCompleted: number) {
  if (timer.mode !== "focus") return "focus" as const;
  return sessionsCompleted % SESSIONS_PER_LONG_BREAK === 0 ? ("long" as const) : ("short" as const);
}

function idleTimerFor(
  timer: DesktopLearnFocusTimerState,
  mode: LearnFocusMode,
  sessionsCompleted: number,
): DesktopLearnFocusTimerState {
  const durationSec = LEARN_FOCUS_DURATION_SEC[mode];
  return {
    ...timer,
    running: false,
    mode,
    durationSec,
    remainingSec: durationSec,
    startedAtMs: null,
    sessionsCompleted,
  };
}

/** The browser's stand-in for the desktop host's timer; the host applies the same actions. */
export function applyLearnFocusTimerAction(
  timer: DesktopLearnFocusTimerState,
  input: DesktopLearnFocusTimerActionInput,
  nowMs: number,
): DesktopLearnFocusTimerState {
  switch (input.action) {
    case "start": {
      if (timer.running) return timer;
      const remainingSec = timer.remainingSec > 0 ? timer.remainingSec : timer.durationSec;
      return { ...timer, running: true, remainingSec, startedAtMs: nowMs };
    }
    case "pause":
      if (!timer.running) return timer;
      return {
        ...timer,
        running: false,
        remainingSec: learnFocusRemainingSec(timer, nowMs),
        startedAtMs: null,
      };
    case "reset":
      return idleTimerFor(timer, timer.mode, timer.sessionsCompleted);
    case "skip": {
      const sessionsCompleted =
        timer.mode === "focus" ? timer.sessionsCompleted + 1 : timer.sessionsCompleted;
      return idleTimerFor(timer, nextModeAfter(timer, sessionsCompleted), sessionsCompleted);
    }
    case "set-mode":
      return input.mode === undefined
        ? timer
        : idleTimerFor(timer, input.mode, timer.sessionsCompleted);
    case "set-quiet":
      return { ...timer, quietFocus: input.quietFocus ?? !timer.quietFocus };
  }
}
