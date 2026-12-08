import { useEffect, useEffectEvent } from "react";

import { desktopLearnOverlay, useDesktopLearnOverlayState } from "~/lib/desktopLearnOverlay";

import { isSameLearnWorkspaceRoot } from "./learnPane.logic";

/**
 * Syncs `overlay.tutorThreadId` to this surface's active chat thread so observation requests reach it.
 * Pushes only when this chat changes, never when the overlay changes, preventing two-window loops.
 */
export function useSyncHandsOnTutorThread(input: {
  readonly environmentId: string | null;
  readonly workspaceRoot?: string | null | undefined;
  readonly threadId: string | null;
}): void {
  const overlay = useDesktopLearnOverlayState();
  const { environmentId, workspaceRoot, threadId } = input;
  const sessionHere =
    overlay.active &&
    environmentId !== null &&
    overlay.environmentId === environmentId &&
    (workspaceRoot === undefined || isSameLearnWorkspaceRoot(overlay.workspaceRoot, workspaceRoot));
  const push = useEffectEvent((next: string) => {
    if (next === overlay.tutorThreadId) return;
    void desktopLearnOverlay.updateNotch({ tutorThreadId: next });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Hands-On session lives in the desktop host; it follows the tutor chat this surface shows
  useEffect(() => {
    if (sessionHere && threadId !== null) push(threadId);
  }, [sessionHere, threadId]);
}
