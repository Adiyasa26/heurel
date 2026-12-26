import { DESKTOP_LEARN_SHORTCUTS, type DesktopLearnShortcutAction } from "@heurel/contracts/ipc";
import {
  resolveDesktopLearnShortcuts,
  type DesktopLearnShortcutOverrides,
} from "@heurel/contracts/settings";
import {
  matchesKeybindingShortcut,
  parseKeybindingShortcut,
  type ShortcutEventLike,
} from "@heurel/shared/keybindings";

import { useClientSettings } from "~/hooks/useSettings";
import { formatShortcutLabel, shortcutConflictKey } from "~/keybindings";

/** Learn shortcut actions in display order (Settings and Command Palette). */
export const LEARN_SHORTCUT_ACTIONS = [
  "toggle-hands-on",
  "check",
  "hint",
  "toggle-tutor",
  "snap",
] as const satisfies ReadonlyArray<DesktopLearnShortcutAction>;

/** Effective keybinding chord for one Learn shortcut action, or `null` when unbound. */
export function learnShortcutChord(
  action: DesktopLearnShortcutAction,
  overrides?: DesktopLearnShortcutOverrides | null,
): string | null {
  return resolveDesktopLearnShortcuts(overrides)[action];
}

function parsedLearnShortcut(
  action: DesktopLearnShortcutAction,
  overrides?: DesktopLearnShortcutOverrides | null,
) {
  const chord = learnShortcutChord(action, overrides);
  return chord === null ? null : parseKeybindingShortcut(chord);
}

/**
 * The Hands-On chord for this platform, such as `⌘⇧L` on macOS or `Ctrl+Shift+L` elsewhere,
 * or `""` when the action is cleared (`null`).
 */
export function learnShortcutLabel(
  action: DesktopLearnShortcutAction,
  platform = navigator.platform,
  overrides?: DesktopLearnShortcutOverrides | null,
): string {
  const shortcut = parsedLearnShortcut(action, overrides);
  return shortcut ? formatShortcutLabel(shortcut, platform) : "";
}

/** Reactive client setting for Learn shortcut overrides. */
export function useLearnShortcutOverrides(): DesktopLearnShortcutOverrides {
  return useClientSettings((settings) => settings.learnShortcuts);
}

/** Reactive formatted label for one Learn shortcut action, or `""` when cleared. */
export function useLearnShortcutLabel(
  action: DesktopLearnShortcutAction,
  platform = navigator.platform,
): string {
  const overrides = useLearnShortcutOverrides();
  return learnShortcutLabel(action, platform, overrides);
}

export function matchLearnShortcut(
  event: ShortcutEventLike,
  platform = navigator.platform,
  overrides?: DesktopLearnShortcutOverrides | null,
): DesktopLearnShortcutAction | null {
  return (
    LEARN_SHORTCUT_ACTIONS.find((action) => {
      const shortcut = parsedLearnShortcut(action, overrides);
      return shortcut !== null && matchesKeybindingShortcut(event, shortcut, platform);
    }) ?? null
  );
}

/**
 * Returns the sparse override map after setting `action` to `chord` (`null` clears it).
 * Restoring the default omits the key so defaults stay minimal in client settings.
 */
export function setLearnShortcutOverride(
  overrides: DesktopLearnShortcutOverrides,
  action: DesktopLearnShortcutAction,
  chord: string | null,
): DesktopLearnShortcutOverrides {
  const next: Record<string, string | null> = {};
  for (const key of LEARN_SHORTCUT_ACTIONS) {
    const value = key === action ? chord : overrides[key];
    if (value !== undefined && value !== DESKTOP_LEARN_SHORTCUTS[key]) {
      next[key] = value;
    }
  }
  return next as DesktopLearnShortcutOverrides;
}

/** Another Learn shortcut action already bound to `chord` on this platform, or `null`. */
export function findLearnShortcutConflict(
  overrides: DesktopLearnShortcutOverrides,
  action: DesktopLearnShortcutAction,
  chord: string,
  platform = navigator.platform,
): DesktopLearnShortcutAction | null {
  const parsed = parseKeybindingShortcut(chord);
  if (!parsed) return null;
  const targetKey = shortcutConflictKey(parsed, platform);
  for (const candidate of LEARN_SHORTCUT_ACTIONS) {
    if (candidate === action) continue;
    const existing = parsedLearnShortcut(candidate, overrides);
    if (existing !== null && shortcutConflictKey(existing, platform) === targetKey) {
      return candidate;
    }
  }
  return null;
}
