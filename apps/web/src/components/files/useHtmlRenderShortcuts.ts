import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import {
  type KeybindingCommand,
  type KeybindingShortcut,
  MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
  THREAD_JUMP_KEYBINDING_COMMANDS,
} from "@heurel/contracts/keybindings";
import {
  type HtmlRenderShortcut,
  htmlRenderShortcutsMessage,
  readHtmlRenderKeyDown,
} from "@heurel/shared/htmlRender";
import {
  isMacPlatform,
  matchesKeybindingShortcut,
  normalizeEventKey,
} from "@heurel/shared/keybindings";
import { type RefObject, useEffect } from "react";

import { shortcutConflictKey } from "~/keybindings";
import { primaryServerKeybindingsAtom, serverEnvironment } from "~/state/server";

/**
 * The page reports the keys, and a page script can report any key it likes,
 * so only commands that change what the reader sees are here, never one that
 * changes a thread.
 */
const HTML_RENDER_SHORTCUT_COMMANDS: ReadonlySet<KeybindingCommand> = new Set([
  "commandPalette.toggle",
  "filePicker.toggle",
  "projectSearch.toggle",
  "chat.find",
  "preview.find",
  "sidebar.toggle",
  "rightPanel.toggle",
  "rightPanel.toggleMaximized",
  "threadPanel.toggle",
  "terminal.toggle",
  "preview.toggle",
  "navigation.back",
  "navigation.forward",
  "thread.previous",
  "thread.next",
  ...THREAD_JUMP_KEYBINDING_COMMANDS,
  ...MODEL_PICKER_JUMP_KEYBINDING_COMMANDS,
]);

/**
 * Lets the app's view shortcuts work while a sandboxed html render has focus: tells the frame
 * which chords to report, and replays a reported chord on the frame element.
 */
export function useHtmlRenderShortcuts(
  frameRef: RefObject<HTMLIFrameElement | null>,
  environmentId: EnvironmentId | null,
) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const environmentKeybindings = useAtomValue(
    serverEnvironment.configValueAtom(environmentId),
  )?.keybindings;
  // Replay only Cmd/Ctrl chords exclusive to allowed commands regardless of when; live resolution could
  // otherwise type in the composer.
  const mac = isMacPlatform(navigator.platform);
  const resolve = (shortcut: KeybindingShortcut): HtmlRenderShortcut => ({
    key: shortcut.key,
    metaKey: shortcut.metaKey || (shortcut.modKey && mac),
    ctrlKey: shortcut.ctrlKey || (shortcut.modKey && !mac),
    shiftKey: shortcut.shiftKey,
    altKey: shortcut.altKey,
  });
  const blocked = [...keybindings, ...(environmentKeybindings ?? [])]
    .filter((binding) => !HTML_RENDER_SHORTCUT_COMMANDS.has(binding.command))
    .map((binding) => resolve(binding.shortcut));
  const shortcutsByKey = new Map<string, HtmlRenderShortcut>();
  for (const { command, shortcut } of keybindings) {
    if (
      HTML_RENDER_SHORTCUT_COMMANDS.has(command) &&
      (shortcut.metaKey || shortcut.ctrlKey || shortcut.modKey)
    ) {
      shortcutsByKey.set(shortcutConflictKey(shortcut), resolve(shortcut));
    }
  }
  const shortcuts = [...shortcutsByKey.values()];
  const postShortcuts = () => {
    frameRef.current?.contentWindow?.postMessage(
      htmlRenderShortcutsMessage(shortcuts, blocked),
      "*",
    );
  };
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- posts allowed and blocked shortcuts to the sandboxed iframe's window
  useEffect(postShortcuts, [blocked, shortcuts]);
  // Pages can forge key/code pairs; reject pairs matching other bindings and require named keys to match the
  // shortcut.
  const isShortcut = (key: NonNullable<ReturnType<typeof readHtmlRenderKeyDown>>) => {
    const matches = (shortcut: HtmlRenderShortcut) =>
      matchesKeybindingShortcut(key, { ...shortcut, modKey: false }, navigator.platform);
    const allowed = shortcuts.filter(matches);
    return (
      allowed.length > 0 &&
      !blocked.some(matches) &&
      (key.key.length === 1 ||
        key.key === "Dead" ||
        allowed.some((shortcut) => shortcut.key === normalizeEventKey(key.key)))
    );
  };
  /** Replays a reported shortcut on the frame; returns whether the message was a key report. */
  const forwardKeyDown = (frame: HTMLIFrameElement, data: unknown): boolean => {
    const key = readHtmlRenderKeyDown(data);
    if (key === undefined) return false;
    if (isShortcut(key)) {
      // A frame in a thread pop-out dispatches in the pop-out's window.
      const view = frame.ownerDocument.defaultView ?? window;
      frame.dispatchEvent(
        new view.KeyboardEvent("keydown", { ...key, view, bubbles: true, cancelable: true }),
      );
    }
    return true;
  };
  return { postShortcuts, forwardKeyDown };
}
