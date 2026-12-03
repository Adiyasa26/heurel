import type {
  DesktopLearnOverlayState,
  DesktopLearnPresentationMode,
  DesktopLearnShortcutAction,
} from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import {
  desktopLearnOverlay,
  hasDesktopLearnOverlay,
  subscribeDesktopLearnShortcuts,
} from "~/lib/desktopLearnOverlay";

import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";

/**
 * Check, hint and tutor shortcuts while the target app keeps focus. `surface` is the
 * presentation this window draws: the desktop host keeps both overlay windows loaded, so only
 * the one on screen may act, and the host has already opened the tab or toggled the tutor.
 */
export function useLearnHandsOnShortcuts(
  overlay: DesktopLearnOverlayState,
  session: Pick<LearnHandsOnSessionView, "runCheck" | "requestHint">,
  surface: DesktopLearnPresentationMode | "preview",
) {
  const handle = useEffectEvent((action: DesktopLearnShortcutAction) => {
    if (hasDesktopLearnOverlay()) {
      if (surface !== overlay.presentationMode) return;
      if (action === "check") void session.runCheck();
      else if (action === "hint") void session.requestHint();
      return;
    }
    switch (action) {
      case "check":
        void desktopLearnOverlay.updateNotch({ expanded: true, tab: "check", railTab: "check" });
        void session.runCheck();
        return;
      case "hint":
        void desktopLearnOverlay.updateNotch({ expanded: true, tab: "hints", railTab: "hints" });
        void session.requestHint();
        return;
      case "toggle-tutor":
        if (overlay.presentationMode === "huddle-rail") {
          void desktopLearnOverlay.updateNotch({ railTab: "tutor" });
          return;
        }
        void desktopLearnOverlay.setTutorMode(overlay.tutorMode === "closed" ? "popup" : "closed");
        return;
      case "toggle-hands-on":
        return;
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for global shortcuts the desktop host captures while the target app has focus
  useEffect(() => subscribeDesktopLearnShortcuts(handle), []);
}
