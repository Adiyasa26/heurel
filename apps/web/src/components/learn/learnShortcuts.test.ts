import { describe, expect, it } from "vite-plus/test";

import { learnShortcutLabel, matchLearnShortcut } from "./learnShortcuts";

const press = (key: string, modifiers: { ctrlKey?: boolean; metaKey?: boolean }) => ({
  key,
  code: `Key${key.toUpperCase()}`,
  shiftKey: true,
  altKey: false,
  ctrlKey: modifiers.ctrlKey ?? false,
  metaKey: modifiers.metaKey ?? false,
});

describe("learnShortcutLabel", () => {
  it("spells Hands-On chords for the platform instead of always showing Mac glyphs", () => {
    expect(learnShortcutLabel("toggle-hands-on", "Win32")).toBe("Ctrl+Shift+L");
    expect(learnShortcutLabel("check", "Linux x86_64")).toBe("Ctrl+Shift+C");
    expect(learnShortcutLabel("hint", "MacIntel")).toBe("⇧⌘H");
  });
});

describe("matchLearnShortcut", () => {
  it("matches Ctrl on Windows and Cmd on macOS", () => {
    expect(matchLearnShortcut(press("L", { ctrlKey: true }), "Win32")).toBe("toggle-hands-on");
    expect(matchLearnShortcut(press("C", { metaKey: true }), "MacIntel")).toBe("check");
    expect(matchLearnShortcut(press("L", { metaKey: true }), "Win32")).toBeNull();
    expect(matchLearnShortcut(press("X", { ctrlKey: true }), "Win32")).toBeNull();
  });
});
