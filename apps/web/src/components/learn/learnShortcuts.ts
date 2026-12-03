import { DESKTOP_LEARN_SHORTCUTS, type DesktopLearnShortcutAction } from "@t3tools/contracts";
import {
  matchesKeybindingShortcut,
  parseKeybindingShortcut,
  type ShortcutEventLike,
} from "@t3tools/shared/keybindings";

import { formatShortcutLabel } from "~/keybindings";

const LEARN_SHORTCUT_ACTIONS = Object.keys(DESKTOP_LEARN_SHORTCUTS) as DesktopLearnShortcutAction[];

function parsedLearnShortcut(action: DesktopLearnShortcutAction) {
  return parseKeybindingShortcut(DESKTOP_LEARN_SHORTCUTS[action]);
}

/** The Hands-On chord for this platform, such as `⌘⇧L` on macOS or `Ctrl+Shift+L` elsewhere. */
export function learnShortcutLabel(
  action: DesktopLearnShortcutAction,
  platform = navigator.platform,
): string {
  const shortcut = parsedLearnShortcut(action);
  return shortcut ? formatShortcutLabel(shortcut, platform) : "";
}

export function matchLearnShortcut(
  event: ShortcutEventLike,
  platform = navigator.platform,
): DesktopLearnShortcutAction | null {
  return (
    LEARN_SHORTCUT_ACTIONS.find((action) => {
      const shortcut = parsedLearnShortcut(action);
      return shortcut !== null && matchesKeybindingShortcut(event, shortcut, platform);
    }) ?? null
  );
}
