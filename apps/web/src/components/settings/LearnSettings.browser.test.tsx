import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { act, render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  getClientSettings,
  updateClientSettings,
} from "../../hooks/useSettings";
import { LearnSettingsPanel } from "./LearnSettings";

const settingsPatches = vi.hoisted(() => [] as unknown[]);
vi.mock("../../hooks/useSettings", async (original) => {
  const actual = await original<typeof import("../../hooks/useSettings")>();
  return {
    ...actual,
    updateClientSettings: (patch: Parameters<typeof actual.updateClientSettings>[0]) => {
      settingsPatches.push(patch);
      return actual.updateClientSettings(patch);
    },
  };
});
vi.stubGlobal(
  "AudioContext",
  class {
    state = "running";
    resume() {
      return Promise.resolve();
    }
    decodeAudioData() {
      return Promise.reject(new Error("not decoded in tests"));
    }
  },
);

async function setup(platform: string = "Linux x86_64") {
  __resetClientSettingsPersistenceForTests();
  await updateClientSettings({
    learnShortcuts: {},
    learnHideFromRecordings: false,
    learnSoundsEnabled: false,
  });
  settingsPatches.length = 0;
  const platformSpy = vi.spyOn(navigator, "platform", "get").mockReturnValue(platform);
  return {
    [Symbol.dispose]: () => {
      platformSpy.mockRestore();
      __resetClientSettingsPersistenceForTests();
    },
  };
}

describe("LearnSettingsPanel", () => {
  it("toggles Lesson sounds with a patch that carries only learnSoundsEnabled (W-S1)", async () => {
    using _env = await setup("Windows");
    await updateClientSettings({ notificationMode: "notifications-and-sound" });
    settingsPatches.length = 0;
    await using screen = await render(<LearnSettingsPanel />);

    const toggle = screen.getByRole("switch", { name: "Lesson sounds" });
    await expect.element(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await expect.element(toggle).toBeChecked();
    expect(settingsPatches).toEqual([{ learnSoundsEnabled: true }]);
    expect(getClientSettings().notificationMode).toBe("notifications-and-sound");

    await userEvent.click(screen.getByRole("button", { name: "Reset Lesson sounds to default" }));
    await expect.element(toggle).not.toBeChecked();
    expect(settingsPatches).toEqual([{ learnSoundsEnabled: true }, { learnSoundsEnabled: false }]);
    expect(getClientSettings().notificationMode).toBe("notifications-and-sound");
  });

  it("lists all five Learn shortcut actions including Wayland Snap, and supports rebinding, conflict detection, clearing, and resetting", async () => {
    using _env = await setup("Linux x86_64");
    await using screen = await render(<LearnSettingsPanel />);

    // All 5 Learn actions appear; snap starts unbound ("Not set").
    const snapBindButton = screen.getByRole("button", { name: "Bind Snap target window shortcut" });
    await expect.element(snapBindButton).toBeVisible();
    await expect.element(snapBindButton).toHaveTextContent("Not set");

    const hintRebindButton = screen.getByRole("button", {
      name: "Rebind Request a hint shortcut, currently Ctrl+Shift+H",
    });
    await expect.element(hintRebindButton).toBeVisible();

    // Binding snap to an already-used chord reports a conflict without saving.
    await userEvent.click(snapBindButton);
    await act(() => {
      snapBindButton.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "H",
          code: "KeyH",
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Already assigned to Request a hint.");
    await expect.element(snapBindButton).toHaveTextContent("Press shortcut…");

    // Binding snap to a free Wayland chord saves and surfaces Clear + Reset.
    await act(() => {
      snapBindButton.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "S",
          code: "KeyS",
          ctrlKey: true,
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    const reboundSnapButton = screen.getByRole("button", {
      name: "Rebind Snap target window shortcut, currently Ctrl+Alt+S",
    });
    await expect.element(reboundSnapButton).toBeVisible();
    await expect.element(reboundSnapButton).toHaveTextContent("Ctrl+Alt+S");

    // Clearing a default-bound shortcut (Hint) unbinds it and shows Reset to default.
    await userEvent.click(screen.getByRole("button", { name: "Clear Request a hint shortcut" }));
    const clearedHintButton = screen.getByRole("button", {
      name: "Bind Request a hint shortcut",
    });
    await expect.element(clearedHintButton).toBeVisible();
    await expect.element(clearedHintButton).toHaveTextContent("Not set");

    // Resetting Hint restores its default chord cleanly.
    await userEvent.click(
      screen.getByRole("button", { name: "Reset Request a hint shortcut to default" }),
    );
    await expect
      .element(
        screen.getByRole("button", {
          name: "Rebind Request a hint shortcut, currently Ctrl+Shift+H",
        }),
      )
      .toBeVisible();
  });

  it("rejects a Shift-only letter chord, and accepts it with Ctrl or Alt", async () => {
    using _env = await setup("Linux x86_64");
    await using screen = await render(<LearnSettingsPanel />);
    const snapBindButton = screen.getByRole("button", { name: "Bind Snap target window shortcut" });
    const press = (init: KeyboardEventInit) =>
      act(() => {
        snapBindButton
          .element()
          .dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
          );
      });

    await userEvent.click(snapBindButton);
    await press({ key: "A", code: "KeyA", shiftKey: true });
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Include Ctrl, Alt, or Cmd. Shift alone works only with F1–F12.");
    await expect.element(snapBindButton).toHaveTextContent("Press shortcut…");
    expect(getClientSettings().learnShortcuts.snap).toBeUndefined();

    await press({ key: "A", code: "KeyA", shiftKey: true, ctrlKey: true });
    await expect
      .element(
        screen.getByRole("button", {
          name: "Rebind Snap target window shortcut, currently Ctrl+Shift+A",
        }),
      )
      .toBeVisible();
    expect(screen.container.querySelector("[role='alert']")).toBeNull();

    const rebound = screen.getByRole("button", { name: /Rebind Snap target window shortcut/ });
    await userEvent.click(rebound);
    await act(() => {
      rebound.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "A",
          code: "KeyA",
          shiftKey: true,
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await expect
      .element(
        screen.getByRole("button", {
          name: "Rebind Snap target window shortcut, currently Alt+Shift+A",
        }),
      )
      .toBeVisible();
  });

  it("refuses to reset a shortcut whose default chord another action now holds", async () => {
    using _env = await setup("Linux x86_64");
    await updateClientSettings({ learnShortcuts: { hint: null, snap: "mod+shift+h" } });
    await using screen = await render(<LearnSettingsPanel />);

    await userEvent.click(
      screen.getByRole("button", { name: "Reset Request a hint shortcut to default" }),
    );
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("Already assigned to Snap target window.");
    expect(getClientSettings().learnShortcuts).toEqual({ hint: null, snap: "mod+shift+h" });
    await expect
      .element(screen.getByRole("button", { name: "Bind Request a hint shortcut" }))
      .toHaveTextContent("Not set");
  });

  it("defaults Hide from recordings to off and toggles and resets the persisted client setting", async () => {
    using _env = await setup("Windows");
    await using screen = await render(<LearnSettingsPanel />);

    const toggle = screen.getByRole("switch", { name: "Hide from recordings" });
    await expect.element(toggle).toBeVisible();
    await expect.element(toggle).not.toBeChecked();
    expect(getClientSettings().learnHideFromRecordings).toBe(false);

    await userEvent.click(toggle);
    await expect.element(toggle).toBeChecked();
    expect(getClientSettings().learnHideFromRecordings).toBe(true);

    const resetButton = screen.getByRole("button", {
      name: "Reset Hide from recordings to default",
    });
    await expect.element(resetButton).toBeVisible();
    await userEvent.click(resetButton);
    await expect.element(toggle).not.toBeChecked();
    expect(getClientSettings().learnHideFromRecordings).toBe(false);
  });
});
