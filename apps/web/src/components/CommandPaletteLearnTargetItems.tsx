import {
  type DesktopLearnOverlayState,
  type DesktopLearnTargetWindow,
  showsLearnObservationChrome,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { AppWindowIcon, UnlinkIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { TargetAppIcon } from "./learn/LearnTargetWindowMenu";
import { learnTargetLockInputFromWindow } from "./learn/learnHandsOn.logic";
import { desktopLearnOverlay, hasDesktopLearnOverlay } from "../lib/desktopLearnOverlay";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
} from "./CommandPalette.logic";

/** Group value of the "Attach a window…" submenu; the palette rebuilds it once windows load. */
export const LEARN_TARGET_WINDOWS_GROUP = "learn-target-windows";

/**
 * "Attach a window…" and "Detach window" for a running desktop Hands-On session. Open windows are
 * listed only once the learner enters the submenu, so opening the palette never scans the desktop.
 */
export function useCommandPaletteLearnTargetItems(input: {
  readonly overlay: Pick<DesktopLearnOverlayState, "active" | "targetLock">;
  readonly listing: boolean;
}): {
  readonly attachItem: CommandPaletteSubmenuItem | null;
  readonly detachItem: CommandPaletteActionItem | null;
} {
  const gt = useGT();
  const enabled = hasDesktopLearnOverlay() && input.overlay.active;
  const [windows, setWindows] = useState<readonly DesktopLearnTargetWindow[] | null>(null);
  const listing = enabled && input.listing;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the desktop host's open windows when the learner enters the attach submenu
  useEffect(() => {
    if (!listing) return;
    let cancelled = false;
    void desktopLearnOverlay
      .listTargetWindows()
      .catch(() => [])
      .then((next) => {
        if (!cancelled) setWindows(next);
      });
    return () => {
      cancelled = true;
    };
  }, [listing]);
  if (!enabled) return { attachItem: null, detachItem: null };

  const title = gt("Attach a window…");
  const attachItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:learn-attach-window",
    searchTerms: ["attach", "window", "target", "lock", "app", "snap", "learn", "hands-on"],
    title,
    icon: <AppWindowIcon className={ITEM_ICON_CLASS} />,
    addonIcon: <AppWindowIcon className={ADDON_ICON_CLASS} />,
    groups: [
      {
        value: LEARN_TARGET_WINDOWS_GROUP,
        label: title,
        items: (windows ?? []).map((window) => ({
          kind: "action",
          value: `learn-target-window:${window.id}`,
          title: window.appName,
          description: window.title,
          searchTerms: [window.appName, window.title, "window"],
          icon: <TargetAppIcon iconDataUrl={window.iconDataUrl} className={ITEM_ICON_CLASS} />,
          run: async () => {
            await desktopLearnOverlay.setTargetLock(learnTargetLockInputFromWindow(window));
          },
        })),
      },
    ],
  };
  const detachItem: CommandPaletteActionItem | null = showsLearnObservationChrome(input.overlay)
    ? {
        kind: "action",
        value: "action:learn-detach-window",
        searchTerms: ["detach", "unlock", "window", "target", "stop sharing", "learn", "hands-on"],
        title: gt("Detach window"),
        icon: <UnlinkIcon className={ITEM_ICON_CLASS} />,
        run: async () => {
          await desktopLearnOverlay.setTargetLock(null);
        },
      }
    : null;
  return { attachItem, detachItem };
}
