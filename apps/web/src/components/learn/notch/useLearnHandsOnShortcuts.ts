import {
  type DesktopLearnOverlayState,
  type DesktopLearnPresentationMode,
  type DesktopLearnShortcutAction,
  showsLearnObservationChrome,
} from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import {
  desktopLearnOverlay,
  hasDesktopLearnOverlay,
  subscribeDesktopLearnShortcuts,
} from "~/lib/desktopLearnOverlay";

import { hasLearnServerCheck } from "../learnHandsOn.logic";
import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";

/**
 * Check, hint and tutor shortcuts while the target app keeps focus. `surface` is the
 * presentation this window draws: the desktop host keeps both overlay windows loaded, so only
 * the one on screen may act, and the host has already opened the hint tab or toggled the tutor.
 */
export function useLearnHandsOnShortcuts(
  overlay: DesktopLearnOverlayState,
  session: Pick<LearnHandsOnSessionView, "node" | "canRunCheck" | "runCheck" | "requestHint">,
  surface: DesktopLearnPresentationMode | "preview",
) {
  // A command check reports in the Check tab; a snap check must leave the target app in front.
  const check = () => {
    if (session.canRunCheck && session.node && hasLearnServerCheck(session.node)) {
      void desktopLearnOverlay.updateNotch(
        overlay.presentationMode === "notch"
          ? { expanded: true, tab: "check" }
          : { railTab: "check" },
      );
    }
    void session.runCheck();
  };

  const handle = useEffectEvent((action: DesktopLearnShortcutAction) => {
    if (hasDesktopLearnOverlay()) {
      if (surface !== overlay.presentationMode) return;
      if (action === "check") check();
      else if (action === "hint") void session.requestHint();
      return;
    }
    switch (action) {
      case "check":
        check();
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
      case "snap":
        if (showsLearnObservationChrome(overlay)) void desktopLearnOverlay.snapToTutor();
        return;
      case "toggle-hands-on":
        return;
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for global shortcuts the desktop host captures while the target app has focus
  useEffect(() => subscribeDesktopLearnShortcuts(handle), []);
}
