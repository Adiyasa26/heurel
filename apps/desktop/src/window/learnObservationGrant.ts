import {
  isNumericLearnTargetWindowId,
  learnTargetAppNamesMatch,
  type DesktopLearnObservationAskReason,
} from "@heurel/contracts/ipc";

/**
 * The client host surface running the overlay (Electron desktop shell, web browser, or mobile
 * app), not the course's `LearnTarget.surface`. Only the desktop shell can verify OS window
 * identity, so only it may hand out a session-wide observation grant.
 */
export type LearnObservationSurface = "desktop" | "web" | "mobile";

/** Main-memory identity-bound session grant; never persisted and never sent to the server. */
export interface LearnObservationGrant {
  readonly windowId: string;
  readonly processId: number | undefined;
  readonly appName: string;
  readonly normalizedTitleKey: string;
  readonly grantedAt: string;
}

/** Live OS snapshot of the locked target window read on demand at request time. */
export interface LiveObservationTarget {
  readonly windowId: string;
  readonly processId?: number | undefined;
  readonly appName: string;
  readonly title: string;
  readonly hasRealTitle: boolean;
}

/** Inputs for checking whether a window is eligible for a session-scoped observation grant. */
export interface CanGrantLearnObservationSessionInput {
  readonly windowId: string | undefined;
  readonly hasRealTitle: boolean;
  readonly foregroundKnown: boolean;
  readonly surface: LearnObservationSurface;
}

/** Inputs to {@link evaluateObservationGrant}. */
export interface EvaluateObservationGrantInput {
  readonly grant: LearnObservationGrant | null;
  readonly liveTarget: LiveObservationTarget | null;
  readonly foregroundWindowId: string | null;
  /** Native IDs of Learn notch and TutorPopup windows ONLY — never the main Heurel window. */
  readonly learnOverlayWindowIds: readonly string[];
  readonly minimized: boolean;
  readonly foregroundKnown: boolean;
  readonly surface: LearnObservationSurface;
}

/** Pure decision returned by {@link evaluateObservationGrant}. */
export type ObservationGrantDecision =
  | { readonly decision: "capture" }
  | {
      readonly decision: "ask";
      readonly reason: "window-gone";
      readonly canGrantSession: false;
    }
  | {
      readonly decision: "ask";
      readonly reason: Exclude<DesktopLearnObservationAskReason, "window-gone">;
      readonly liveTitle: string;
      readonly appName: string;
      readonly canGrantSession: boolean;
    };

/**
 * Normalizes a window title into a stable document-identity key in an exact 9-step order so
 * transient UI noise (unread counters, dirty markers, AutoSave status) stays within one grant
 * while document switches invalidate it. Uses ASCII/JS `.toLowerCase()`, never `.toLocaleLowerCase()`.
 */
export function normalizeTitleKey(title: string): string {
  return title
    .normalize("NFC")
    .replace(/^\(\d+\+?\)\s*/, "")
    .replace(/[*●•]/g, "")
    .replace(/ \(Not Responding\)$/, "")
    .replace(/\s[-–—]\sEdited$/, "")
    .replace(/\s[-–—]\s(?:saving(?:\.{3}|…)?|saved(?:\sto\s[^-–—]+)?)(?=\s[-–—]\sexcel$)/iu, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Whether a locked window may receive a `"For this session"` grant (all 4 OS identity checks hold). */
export function canGrantLearnObservationSession(
  input: CanGrantLearnObservationSessionInput,
): boolean {
  return (
    input.windowId !== undefined &&
    isNumericLearnTargetWindowId(input.windowId) &&
    input.hasRealTitle === true &&
    input.foregroundKnown === true &&
    input.surface === "desktop"
  );
}

function grantIdentityMatches(
  grant: LearnObservationGrant,
  liveTarget: LiveObservationTarget,
): boolean {
  if (liveTarget.windowId !== grant.windowId) return false;
  if ((grant.processId !== undefined) !== (liveTarget.processId !== undefined)) return false;
  if (
    grant.processId !== undefined &&
    liveTarget.processId !== undefined &&
    liveTarget.processId !== grant.processId
  ) {
    return false;
  }
  if (!learnTargetAppNamesMatch(grant.appName, liveTarget.appName)) return false;
  return normalizeTitleKey(liveTarget.title) === grant.normalizedTitleKey;
}

/**
 * Evaluates whether an observation request may capture immediately under `grant` or must prompt.
 * Pure: callers keep any existing `grant` paused (never deleted) when this returns `"ask"`.
 */
export function evaluateObservationGrant(
  input: EvaluateObservationGrantInput,
): ObservationGrantDecision {
  const {
    grant,
    liveTarget,
    foregroundWindowId,
    learnOverlayWindowIds,
    minimized,
    foregroundKnown,
  } = input;
  if (liveTarget === null) {
    return { decision: "ask", reason: "window-gone", canGrantSession: false };
  }

  const canGrantSession = canGrantLearnObservationSession({
    windowId: liveTarget.windowId,
    hasRealTitle: liveTarget.hasRealTitle,
    foregroundKnown,
    surface: input.surface,
  });

  if (grant !== null && !grantIdentityMatches(grant, liveTarget)) {
    return {
      decision: "ask",
      reason: "document-changed",
      liveTitle: liveTarget.title,
      appName: liveTarget.appName,
      canGrantSession,
    };
  }

  if (minimized) {
    return {
      decision: "ask",
      reason: "minimized",
      liveTitle: liveTarget.title,
      appName: liveTarget.appName,
      canGrantSession,
    };
  }

  if (!foregroundKnown) {
    return {
      decision: "ask",
      reason: "foreground-unknown",
      liveTitle: liveTarget.title,
      appName: liveTarget.appName,
      canGrantSession: false,
    };
  }

  if (
    foregroundWindowId === null ||
    (foregroundWindowId !== liveTarget.windowId &&
      !learnOverlayWindowIds.includes(foregroundWindowId))
  ) {
    return {
      decision: "ask",
      reason: "not-foreground",
      liveTitle: liveTarget.title,
      appName: liveTarget.appName,
      canGrantSession,
    };
  }

  if (grant === null) {
    return {
      decision: "ask",
      reason: "no-grant",
      liveTitle: liveTarget.title,
      appName: liveTarget.appName,
      canGrantSession,
    };
  }

  return { decision: "capture" };
}
