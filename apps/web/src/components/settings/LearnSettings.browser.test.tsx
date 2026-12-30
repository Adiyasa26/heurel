import {
  BearerConnectionTarget,
  type EnvironmentPresentation,
} from "@heurel/client-runtime/connection";
import { AuthOrchestrationReadScope } from "@heurel/contracts/auth";
import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { LearnRpcError, type LearnLearnerProfile } from "@heurel/contracts/learn";
import { WS_METHODS } from "@heurel/contracts/rpc";
import { DEFAULT_SERVER_SETTINGS } from "@heurel/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import {
  ENVIRONMENT_ID,
  answerRpc,
  installFakeEnvironment,
  type FakeDriver,
} from "../../../test/fakeEnvironment";
import { act, render } from "../../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../../rpc/atomRegistry";
import {
  __resetClientSettingsPersistenceForTests,
  getClientSettings,
  updateClientSettings,
} from "../../hooks/useSettings";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession } from "../../state/session";
import { LearnSettingsPanel } from "./LearnSettings";
import { SettingsScopeProvider } from "./SettingsScopeContext";

vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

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

function ConnectedLearnSettings({ machine }: { readonly machine?: string }) {
  return (
    <AppAtomRegistryProvider>
      <SettingsScopeProvider search={{ machine }} onChange={() => {}} deviceOnly>
        <LearnSettingsPanel />
      </SettingsScopeProvider>
    </AppAtomRegistryProvider>
  );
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

  it("hides automatic next chapter on older servers, shows computer name and toggles via ScopedSwitch on new servers, and locks on limited connections", async () => {
    using _env = await setup("Windows");

    // Older server (no learnAutoWriteNextChapter capability): switch is hidden.
    {
      using _fake = installFakeEnvironment([], {
        capabilities: { learnChapterWriter: true },
        settings: { autoWriteNextChapter: false },
      });
      appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
      await using app = await render(<ConnectedLearnSettings />, { router: "/settings/learn" });
      await expect.element(page.getByRole("switch", { name: "Lesson sounds" })).toBeVisible();
      expect(
        app.container.querySelector('[aria-label="Write the next chapter automatically"]'),
      ).toBeNull();
    }

    // Supporting server: shows computer name, exact description, toggles via ScopedSwitch, and shows notice when on.
    {
      let savedSettings = { ...DEFAULT_SERVER_SETTINGS, autoWriteNextChapter: false };
      const patches: Array<Record<string, unknown>> = [];
      using _fake = installFakeEnvironment([], {
        capabilities: {
          learnChapterWriter: true,
          learnAutoWriteNextChapter: true,
          learnFreshness: true,
        },
        settings: { autoWriteNextChapter: false },
      });
      appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
      using _updateRpc = answerRpc(WS_METHODS.serverUpdateSettings, (input) => {
        const patch = (input as { readonly patch?: Record<string, unknown> }).patch ?? {};
        patches.push(patch);
        savedSettings = { ...savedSettings, ...patch };
        return Effect.succeed(savedSettings);
      });

      await using app = await render(<ConnectedLearnSettings />, { router: "/settings/learn" });

      const toggle = page.getByRole("switch", { name: "Write the next chapter automatically" });
      await expect.element(toggle).toBeVisible();
      await expect.element(toggle).not.toBeChecked();
      await expect
        .element(
          page.getByText(
            "Heurel writes one chapter ahead when you finish half of the latest chapter, including a quiz or exercise. This uses your AI plan.",
          ),
        )
        .toBeVisible();
      await expect.element(page.getByText(/Applies to .+\./).first()).toBeVisible();
      expect(app.container.textContent).not.toContain(
        "Writing already underway continues if you turn this off.",
      );

      await userEvent.click(toggle);
      await expect.element(toggle).toBeChecked();
      expect(patches).toEqual([{ autoWriteNextChapter: true }]);
      const monthlyCheck = page.getByRole("switch", {
        name: "Check courses for updates every month",
      });
      await expect.element(monthlyCheck).not.toBeChecked();
      await userEvent.click(monthlyCheck);
      await expect.element(monthlyCheck).toBeChecked();
      expect(patches.at(-1)).toEqual({ learnMonthlyCheckEnabled: true });
      await expect
        .element(page.getByText("Writing already underway continues if you turn this off."))
        .toBeVisible();
    }

    // Limited connection (no settings.write scope): shows saved true value and cannot change it.
    {
      using _fake = installFakeEnvironment([], {
        capabilities: { learnChapterWriter: true, learnAutoWriteNextChapter: true },
        scopes: [AuthOrchestrationReadScope],
        settings: { autoWriteNextChapter: true },
      });
      appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
      await using _app = await render(<ConnectedLearnSettings />, { router: "/settings/learn" });

      const toggle = page.getByRole("switch", { name: "Write the next chapter automatically" });
      await expect.element(toggle).toBeVisible();
      await expect.element(toggle).toBeChecked();
      expect(toggle.element().closest("[inert]")).not.toBeNull();
    }
  });

  it("keeps the chapter picker usable on limited connections and never redirects a reconnecting selection", async () => {
    using _env = await setup("Windows");
    using _fake = installFakeEnvironment([], {
      capabilities: { learnChapterWriter: true, learnAutoWriteNextChapter: true },
      settings: { autoWriteNextChapter: false },
    });
    const session = environmentSession.sessionStateAtom(ENVIRONMENT_ID);
    appAtomRegistry.refresh(session);
    const writes: EnvironmentId[] = [];
    using _update = answerRpc(WS_METHODS.serverUpdateSettings, (_input, id) => {
      writes.push(id);
      return Effect.succeed({ ...DEFAULT_SERVER_SETTINGS, autoWriteNextChapter: true });
    });
    await using screen = await render(<ConnectedLearnSettings />, { router: "/settings/learn" });
    const toggle = page.getByRole("switch", { name: "Write the next chapter automatically" });
    const picker = page.getByRole("combobox", { name: "Computer" }).first();
    await expect.element(toggle).toBeVisible();
    await vi.waitFor(() => expect(toggle.element().closest("[inert]")).toBeNull());

    const presentations = appAtomRegistry.ensureNode(environmentPresentations.presentationsAtom);
    const original = presentations.value();
    const writable = original.get(ENVIRONMENT_ID)!;
    const limitedId = EnvironmentId.make("limited");
    const limited = {
      ...writable,
      entry: {
        ...writable.entry,
        target: new BearerConnectionTarget({
          environmentId: limitedId,
          label: "Laptop",
          connectionId: "bearer:limited",
        }),
      },
      serverConfig: {
        ...writable.serverConfig!,
        settings: { ...writable.serverConfig!.settings, autoWriteNextChapter: true },
      },
    };
    const limitedSession = appAtomRegistry.ensureNode(
      environmentSession.sessionStateAtom(limitedId),
    );
    const previousSession = limitedSession.value();
    using cleanup = new DisposableStack();
    cleanup.defer(() => {
      presentations.setInitialValue(original);
      limitedSession.setInitialValue(previousSession);
    });
    limitedSession.setInitialValue(
      AsyncResult.map(appAtomRegistry.get(session), (value) => ({
        ...value,
        scopes: [AuthOrchestrationReadScope] as const,
      })),
    );
    const showLaptop = (computer: EnvironmentPresentation) =>
      act(() => presentations.setInitialValue(new Map(original).set(limitedId, computer)));
    await showLaptop(limited);
    await expect.element(picker).toHaveTextContent("All computers");
    expect(toggle.element().closest("[inert]")).not.toBeNull();
    await userEvent.click(picker);
    await userEvent.click(page.getByRole("option", { name: "Laptop" }));
    await expect.element(toggle).toBeChecked();
    expect(toggle.element().closest("[inert]")).not.toBeNull();
    expect(page.getByRole("button", { name: /Reset Write the next chapter/ }).query()).toBeNull();
    await userEvent.click(picker);
    await userEvent.click(page.getByRole("option", { name: writable.entry.target.label }));
    await expect.element(toggle).not.toBeChecked();
    expect(toggle.element().closest("[inert]")).toBeNull();

    await userEvent.click(picker);
    await userEvent.click(page.getByRole("option", { name: "Laptop" }));
    await showLaptop({ ...limited, connection: { ...limited.connection, phase: "reconnecting" } });
    await expect.element(picker).toHaveTextContent("Laptop");
    await expect.element(page.getByRole("status", { name: "Loading…" }).first()).toBeVisible();
    expect(toggle.query()).toBeNull();
    await showLaptop(limited);
    await expect.element(toggle).toBeChecked();
    await showLaptop({ ...limited, serverConfig: null });
    await expect.element(picker).toHaveTextContent("Laptop");
    expect(toggle.query()).toBeNull();
    await screen.rerender(<ConnectedLearnSettings key="from-route" machine={limitedId} />);
    await expect.element(picker).toHaveTextContent("Laptop");
    expect(toggle.query()).toBeNull();
    expect(writes).toEqual([]);
    await userEvent.click(picker);
    await userEvent.click(page.getByRole("option", { name: writable.entry.target.label }));
    await userEvent.click(toggle);
    await expect.element(toggle).toBeChecked();
    expect(writes).toEqual([ENVIRONMENT_ID]);
  });

  it("saves, pauses, rejects likely secrets, and clears the About you learner profile", async () => {
    using _env = await setup("Windows");

    // Older server (no learnProfile capability): section is hidden.
    {
      using _fake = installFakeEnvironment([], {
        capabilities: { learnChapterWriter: true },
      });
      appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
      await using app = await render(<ConnectedLearnSettings />, { router: "/settings/learn" });
      await expect.element(page.getByRole("switch", { name: "Lesson sounds" })).toBeVisible();
      expect(app.container.textContent).not.toContain("Share with AI tutors");
    }

    // Supporting server: full save, pause switch, secret guard error, and Clear all confirmation.
    {
      let savedProfile: LearnLearnerProfile = {
        version: 1,
        updatedAt: "2026-12-29T00:00:00.000Z",
        background: "",
        learningStyle: "",
        goals: "",
        includeInAi: true,
      };
      const updates: Array<Record<string, unknown>> = [];
      let failNextToggle = false;
      using _fake = installFakeEnvironment([], {
        capabilities: { learnProfile: true },
      });
      appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
      using _getRpc = answerRpc(WS_METHODS.learnGetProfile, () => Effect.succeed(savedProfile));
      using _updateRpc = answerRpc(WS_METHODS.learnUpdateProfile, (raw) => {
        const input = raw as Omit<LearnLearnerProfile, "version" | "updatedAt">;
        if (failNextToggle) {
          failNextToggle = false;
          return Effect.fail(
            new LearnRpcError({
              code: "unavailable",
              message: "Could not save right now.",
            }),
          );
        }
        if (input.background.includes("sk-")) {
          return Effect.fail(
            new LearnRpcError({
              code: "invalid_request",
              message: "Likely secret",
              profileProblem: "likely-secret",
            }),
          );
        }
        updates.push(input);
        savedProfile = {
          version: 1,
          updatedAt: new Date(Date.parse(savedProfile.updatedAt) + 1_000).toISOString(),
          ...input,
        };
        return Effect.succeed(savedProfile);
      });

      await using _app = await render(<ConnectedLearnSettings />, { router: "/settings/learn" });

      await expect
        .element(
          page.getByText(
            "Sent to your chosen AI provider when creating or tutoring courses. Leave blank if you prefer. Never saved in course folders or Git.",
          ),
        )
        .toBeVisible();

      const backgroundBox = page.getByLabelText("What you already know");
      const styleBox = page.getByLabelText("How you like to learn");
      const shareSwitch = page.getByRole("switch", { name: "Share with AI tutors" });
      await expect.element(shareSwitch).toBeChecked();

      await userEvent.fill(backgroundBox, "TypeScript and SQL");
      await userEvent.fill(styleBox, "Examples first");
      await userEvent.click(page.getByRole("button", { name: "Save" }));
      await expect.element(page.getByText("Saved")).toBeVisible();
      expect(updates).toEqual([
        {
          background: "TypeScript and SQL",
          learningStyle: "Examples first",
          goals: "",
          includeInAi: true,
        },
      ]);

      // Toggle Share with AI tutors: failed RPC keeps switch bound to real server state,
      // and a successful toggle preserves unsaved text edits without submitting them.
      await userEvent.fill(backgroundBox, "Unsaved draft text");
      failNextToggle = true;
      await userEvent.click(shareSwitch);
      await expect.element(page.getByRole("alert")).toHaveTextContent("Could not save right now.");
      await expect.element(shareSwitch).toBeChecked();
      expect(savedProfile.includeInAi).toBe(true);

      await userEvent.click(shareSwitch);
      await expect.element(shareSwitch).not.toBeChecked();
      await expect.element(backgroundBox).toHaveValue("Unsaved draft text");
      expect(savedProfile.background).toBe("TypeScript and SQL");
      expect(savedProfile.includeInAi).toBe(false);

      // Secret rejection surfaces clear error without wiping form.
      await userEvent.fill(backgroundBox, "sk-1234567890abcdef12345678");
      await userEvent.click(page.getByRole("button", { name: "Save" }));
      await expect
        .element(page.getByRole("alert"))
        .toHaveTextContent(
          "This looks like it contains a password, token, or API key, so it was not saved. Remove any secrets and try again.",
        );

      // Clear all requires confirmation, then empties all fields.
      await userEvent.click(page.getByRole("button", { name: "Clear all" }));
      await expect.element(page.getByText("Clear your “About you” profile?")).toBeVisible();
      await userEvent.click(
        page.getByRole("alertdialog").getByRole("button", { name: "Clear all" }),
      );
      await expect.element(backgroundBox).toHaveValue("");
      await expect.element(styleBox).toHaveValue("");
      expect(savedProfile.background).toBe("");
      expect(savedProfile.learningStyle).toBe("");
      expect(savedProfile.goals).toBe("");
    }
  });
});
