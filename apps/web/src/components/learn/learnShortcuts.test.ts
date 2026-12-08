import { describe, expect, it } from "vite-plus/test";

import {
  findLearnShortcutConflict,
  learnShortcutChord,
  learnShortcutLabel,
  matchLearnShortcut,
  setLearnShortcutOverride,
} from "./learnShortcuts";

const press = (
  key: string,
  modifiers: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; altKey?: boolean },
) => ({
  key,
  code: `Key${key.toUpperCase()}`,
  shiftKey: modifiers.shiftKey ?? true,
  altKey: modifiers.altKey ?? false,
  ctrlKey: modifiers.ctrlKey ?? false,
  metaKey: modifiers.metaKey ?? false,
});

describe("learnShortcutLabel", () => {
  it("spells Hands-On chords for the platform instead of always showing Mac glyphs", () => {
    expect(learnShortcutLabel("toggle-hands-on", "Win32")).toBe("Ctrl+Shift+L");
    expect(learnShortcutLabel("check", "Linux x86_64")).toBe("Ctrl+Shift+C");
    expect(learnShortcutLabel("hint", "MacIntel")).toBe("⇧⌘H");
    expect(learnShortcutLabel("snap", "Linux x86_64")).toBe("");
  });

  it("reflects rebound, cleared, and Wayland snap chords", () => {
    const overrides = { hint: null, snap: "mod+alt+s" };
    expect(learnShortcutLabel("hint", "Win32", overrides)).toBe("");
    expect(learnShortcutLabel("snap", "Linux x86_64", overrides)).toBe("Ctrl+Alt+S");
    expect(learnShortcutChord("snap", overrides)).toBe("mod+alt+s");
  });
});

describe("matchLearnShortcut", () => {
  it("matches Ctrl on Windows and Cmd on macOS", () => {
    expect(matchLearnShortcut(press("L", { ctrlKey: true }), "Win32")).toBe("toggle-hands-on");
    expect(matchLearnShortcut(press("C", { metaKey: true }), "MacIntel")).toBe("check");
    expect(matchLearnShortcut(press("L", { metaKey: true }), "Win32")).toBeNull();
    expect(matchLearnShortcut(press("X", { ctrlKey: true }), "Win32")).toBeNull();
  });

  it("respects custom rebinds, cleared bindings, and bound snap chords", () => {
    const overrides = { hint: null, snap: "mod+alt+s" };
    expect(matchLearnShortcut(press("H", { ctrlKey: true }), "Win32", overrides)).toBeNull();
    expect(
      matchLearnShortcut(
        press("S", { ctrlKey: true, altKey: true, shiftKey: false }),
        "Linux x86_64",
        overrides,
      ),
    ).toBe("snap");
  });
});

describe("learn shortcut override helpers", () => {
  it("keeps overrides sparse and drops entries returned to their default", () => {
    const cleared = setLearnShortcutOverride({}, "hint", null);
    expect(cleared).toEqual({ hint: null });
    expect(setLearnShortcutOverride(cleared, "hint", "mod+shift+h")).toEqual({});

    const boundSnap = setLearnShortcutOverride({}, "snap", "mod+alt+s");
    expect(boundSnap).toEqual({ snap: "mod+alt+s" });
    expect(setLearnShortcutOverride(boundSnap, "snap", null)).toEqual({});
  });

  it("detects duplicate shortcut conflicts against other actions", () => {
    expect(findLearnShortcutConflict({}, "snap", "mod+shift+c", "Win32")).toBe("check");
    expect(findLearnShortcutConflict({}, "check", "mod+shift+c", "Win32")).toBeNull();
    expect(findLearnShortcutConflict({ check: null }, "snap", "mod+shift+c", "Win32")).toBeNull();
  });
});
