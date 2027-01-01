import { threadKey } from "@heurel/client-runtime/state/entities";
import { EnvironmentId, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { installLearnOverlayBridge } from "../../test/learnOverlayBridge";
import { act, render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { dispatchCommandPalette, useCommandPaletteStore } from "../commandPaletteStore";
import { LAST_USED_PROJECT_STORAGE_KEY } from "../hooks/useHandleNewThread";
import { removeLocalStorageItem } from "../hooks/useLocalStorage";
import {
  __resetClientSettingsPersistenceForTests,
  getClientSettings,
  updateClientSettings,
} from "../hooks/useSettings";
import {
  desktopLearnOverlay,
  readDesktopLearnOverlayState,
  useDesktopLearnOverlayState,
} from "../lib/desktopLearnOverlay";
import { useLearnStudioStore } from "../learnStudioStore";
import { learnTutorWorkspaceKey, readLearnTutorThreadId } from "./learn/learnTutor.logic";
import { makeThreadFixture } from "../test-fixtures";
import type { Project, Thread } from "../types";
import { CommandPalette } from "./CommandPaletteHost";
import { filterCommandPaletteGroups } from "./CommandPalette.logic";

const entities = vi.hoisted(() => ({
  projects: [] as ReadonlyArray<Project>,
  threads: [] as ReadonlyArray<Thread>,
  activeThread: undefined as Thread | undefined,
  delegatedUnderParent: new Set<string>() as ReadonlySet<string>,
  handleNewThread: vi.fn(async () => undefined),
  preloadThreadPullRequestsPanel: vi.fn(),
}));
vi.mock("./CommandPalette.logic", { spy: true });
vi.mock("./chat/rightPanelSurfacePreload", async (original) => ({
  ...(await original<typeof import("./chat/rightPanelSurfacePreload")>()),
  preloadThreadPullRequestsPanel: entities.preloadThreadPullRequestsPanel,
}));
vi.mock("../state/server", async (original) => {
  const actual = await original<typeof import("../state/server")>();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@heurel/shared/keybindings");
  const { THREAD_JUMP_KEYBINDING_COMMANDS } = await import("@heurel/contracts/keybindings");
  // The default jump bindings are desktop-only; these hold in the browser too.
  const jumpBindings = compileResolvedKeybindingsConfig(
    THREAD_JUMP_KEYBINDING_COMMANDS.map((command, index) => ({
      key: `mod+${index + 1}`,
      command,
    })),
  );
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(jumpBindings) };
});
vi.mock("../hooks/useHandleNewThread", async (original) => {
  const actual = await original<typeof import("../hooks/useHandleNewThread")>();
  return {
    ...actual,
    useHandleNewThread: () => ({
      ...actual.useHandleNewThread(),
      activeThread: entities.activeThread,
      handleNewThread: entities.handleNewThread,
    }),
  };
});
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  useProjects: () => entities.projects,
  useVisibleThreadShells: () => entities.threads,
  useDelegatedUnderParent: () => entities.delegatedUnderParent,
  usePaletteThreadShells: () => entities.threads,
  readVisibleThreadShells: () => entities.threads,
  useServerConfigs: () =>
    new Map([[EnvironmentId.make("local"), { environment: { capabilities: {} } }]]),
}));

function setup(state: Partial<typeof entities> = {}) {
  // Earlier browser test files share this origin's localStorage; a remembered project
  // that is not listed here hides the default "New thread in <project>" row.
  removeLocalStorageItem(LAST_USED_PROJECT_STORAGE_KEY);
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  useLearnStudioStore.getState().reset();
  entities.projects = state.projects ?? [];
  entities.threads = state.threads ?? [];
  entities.activeThread = state.activeThread;
  entities.delegatedUnderParent = state.delegatedUnderParent ?? new Set();
  entities.handleNewThread.mockClear();
  entities.preloadThreadPullRequestsPanel.mockClear();
}

function setupThreadWithLinkedPullRequest() {
  const thread = makeThreadFixture({
    environmentId: EnvironmentId.make("local"),
    pullRequests: [
      {
        host: "github.com",
        repository: "acme/app",
        number: 1,
        url: "https://github.com/acme/app/pull/1",
        source: "manual",
        linkedAt: "2026-03-01T00:00:00.000Z",
        snapshot: null,
        stack: null,
      },
    ],
  });
  setup({ threads: [thread], activeThread: thread });
}

function makeProject(title: string): Project {
  return {
    id: ProjectId.make(title),
    environmentId: EnvironmentId.make("local"),
    title,
    workspaceRoot: `/work/${title}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-03-01T00:00:00.000Z",
    updatedAt: "2026-03-01T00:00:00.000Z",
    scripts: [],
  };
}

/** Newest first, so `alpha N` is the Nth search result. */
function makeSearchableThreads(count: number) {
  return Array.from({ length: count }, (_, index) =>
    makeThreadFixture({
      id: ThreadId.make(`alpha-${index}`),
      environmentId: EnvironmentId.make("local"),
      title: `alpha ${index}`,
      updatedAt: new Date(Date.UTC(2026, 2, 1, 0, count - index)).toISOString(),
    }),
  );
}

describe("CommandPalette open intents", () => {
  it("drags a searched thread into the current composer without navigating", async () => {
    const environmentId = EnvironmentId.make("remote");
    const threadId = ThreadId.make("dragged-thread");
    setup({
      threads: [makeThreadFixture({ environmentId, id: threadId, title: "Drag this thread" })],
    });
    const onDrop = vi.fn();
    await using screen = await render(
      <CommandPalette>
        <div
          data-thread-context-drop="true"
          ref={(node) => {
            node?.addEventListener("heurel-thread-context-drop", onDrop);
          }}
          style={{ position: "fixed", bottom: 0, width: 300, height: 100 }}
        >
          Composer
        </div>
      </CommandPalette>,
    );
    const pathname = screen.router?.state.location.pathname;
    openCommandPalette({ query: "Drag this thread" });
    const row = page.getByRole("option", { name: /Drag this thread/ });
    await expect.element(row).toBeVisible();
    const bounds = row.element().getBoundingClientRect();
    const pointer = (type: string, x: number, y: number) =>
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        isPrimary: true,
        button: 0,
        buttons: type === "pointerup" ? 0 : 1,
        clientX: x,
        clientY: y,
      });
    await act(() => {
      row.element().dispatchEvent(pointer("pointerdown", bounds.x + 20, bounds.y + 10));
      document.dispatchEvent(pointer("pointermove", bounds.x + 30, bounds.y + 20));
    });
    expect(useCommandPaletteStore.getState().open).toBe(false);
    await act(() => {
      document.dispatchEvent(pointer("pointermove", 50, window.innerHeight - 30));
      document.dispatchEvent(pointer("pointerup", 50, window.innerHeight - 30));
    });
    expect(onDrop).toHaveBeenCalledOnce();
    expect((onDrop.mock.calls[0]![0] as CustomEvent).detail).toEqual([
      { environmentId, threadId, title: "Drag this thread" },
    ]);
    expect(screen.router?.state.location.pathname).toBe(pathname);
  });

  it("opens a submenu with focus in the search input, not the Back button", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    dispatchCommandPalette({ _tag: "OpenChangeTheme" });

    await expect.element(page.getByPlaceholder("Search...")).toHaveFocus();
  });

  it("highlights the first item when a submenu opens from the root list", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({});
    const rootInput = page.getByPlaceholder("Search commands, projects, and threads...");
    await expect.element(rootInput).toHaveFocus();
    await userEvent.fill(rootInput, "Change appearance");
    await expect
      .element(page.getByRole("option", { name: /^Change appearance/ }))
      .toHaveAttribute("data-highlighted");
    await userEvent.keyboard("{Enter}");

    await expect.element(page.getByPlaceholder("Search...")).toHaveFocus();
    await expect.element(page.getByRole("option").first()).toHaveAttribute("data-highlighted");
    await expect.element(page.getByRole("option").nth(1)).not.toHaveAttribute("data-highlighted");
  });

  it("opens a search intent with its query in the focused input", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "acme" });

    const input = page.getByPlaceholder("Search commands, projects, and threads...");
    await expect.element(input).toHaveFocus();
    await expect.element(input).toHaveValue("acme");
  });

  it("offers Stop Hands-On Session from any route while a session runs", async () => {
    setup();
    await desktopLearnOverlay.startHandsOn({ workspaceRoot: "/work/blender" });
    function ActiveFlag() {
      return (
        <output aria-label="Hands-On active">{String(useDesktopLearnOverlayState().active)}</output>
      );
    }
    await using _screen = await render(
      <CommandPalette>
        <ActiveFlag />
      </CommandPalette>,
    );

    openCommandPalette({ query: "stop hands" });
    await userEvent.click(page.getByText("Stop Hands-On Session"));
    await expect.element(page.getByLabelText("Hands-On active")).toHaveTextContent("false");

    openCommandPalette({ query: "stop hands" });
    await expect
      .element(page.getByPlaceholder("Search commands, projects, and threads..."))
      .toHaveValue("stop hands");
    await expect.element(page.getByText("Stop Hands-On Session")).not.toBeInTheDocument();
  });

  it("offers Next beat and Toggle lesson sounds outside /learn, as in a thread's Learn pane", async () => {
    setup();
    const nextBeat = vi.fn();
    useLearnStudioStore.getState().setBeatLesson({ nextBeat });
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);
    expect(screen.router?.state.location.pathname).not.toBe("/learn");

    openCommandPalette({ query: "next beat" });
    await userEvent.click(page.getByText("Next beat"));
    expect(nextBeat).toHaveBeenCalledOnce();

    openCommandPalette({ query: "lesson sounds" });
    await expect.element(page.getByText("Toggle lesson sounds")).toBeVisible();
  });

  it("offers Back to Mastery while a Hands-On session's step has Quick Help", async () => {
    setup();
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/work/excel",
      courseId: "excel",
      activeNodeSlug: "sumifs",
    });
    await desktopLearnOverlay.setQuickHelp({ courseId: "excel", nodeSlug: "sumifs" });
    function QuickHelpFlag() {
      const { quickHelp } = useDesktopLearnOverlayState();
      return <output aria-label="Quick Help">{quickHelp?.nodeSlug ?? "none"}</output>;
    }
    await using _screen = await render(
      <CommandPalette>
        <QuickHelpFlag />
      </CommandPalette>,
    );
    await expect.element(page.getByLabelText("Quick Help")).toHaveTextContent("sumifs");

    openCommandPalette({ query: "mastery" });
    await userEvent.click(page.getByText("Back to Mastery"));
    await expect.element(page.getByLabelText("Quick Help")).toHaveTextContent("none");

    openCommandPalette({ query: "mastery" });
    await expect
      .element(page.getByPlaceholder("Search commands, projects, and threads..."))
      .toHaveValue("mastery");
    await expect.element(page.getByText("Back to Mastery")).not.toBeInTheDocument();
    await desktopLearnOverlay.endHandsOn();
  });

  it("does not offer removed Heurel homepage or thread-creation actions", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>, {
      router: "/learn",
    });

    openCommandPalette();
    await expect.element(page.getByText("Open usage")).toBeInTheDocument();
    await expect.element(page.getByText("Switch to T3 Chat")).not.toBeInTheDocument();
    await expect.element(page.getByText("New thread in...")).not.toBeInTheDocument();
    await expect.element(page.getByText("New thread without a project")).not.toBeInTheDocument();
    await expect.element(page.getByText("Triage an issue")).not.toBeInTheDocument();
    await expect.element(page.getByText("Open pull requests")).not.toBeInTheDocument();
    await expect.element(page.getByText("Open issues")).not.toBeInTheDocument();
    await expect.element(page.getByText("Open workflows")).not.toBeInTheDocument();
  });

  it("opens a searched project in Heurel instead of a standalone thread route", async () => {
    const environmentId = EnvironmentId.make("local");
    const projectId = ProjectId.make("acme");
    const parentId = ThreadId.make("parent");
    const delegatedId = ThreadId.make("delegated");
    setup({
      delegatedUnderParent: new Set([threadKey({ environmentId, threadId: delegatedId })]),
      projects: [
        {
          id: projectId,
          environmentId,
          title: "Acme",
          workspaceRoot: "/work/acme",
          repositoryIdentity: null,
          defaultModelSelection: null,
          createdAt: "2026-03-01T00:00:00.000Z",
          updatedAt: "2026-03-01T00:00:00.000Z",
          scripts: [],
        },
      ],
      threads: [
        makeThreadFixture({
          id: parentId,
          environmentId,
          projectId,
          latestUserMessageAt: "2026-03-02T00:00:00.000Z",
        }),
        makeThreadFixture({
          id: ThreadId.make("subagent"),
          environmentId,
          projectId,
          updatedAt: "2026-03-03T00:00:00.000Z",
          lineage: {
            rootThreadId: parentId,
            parentThreadId: parentId,
            relationshipToParent: "subagent",
          },
        }),
        makeThreadFixture({
          id: delegatedId,
          environmentId,
          projectId,
          latestUserMessageAt: "2026-03-04T00:00:00.000Z",
        }),
      ],
    });
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "Acme" });
    await page.getByRole("option", { name: /^Acme/ }).first().click();

    await vi.waitFor(() => {
      expect(screen.router?.state.location.pathname).toBe("/learn");
      expect(screen.router?.state.location.search).toMatchObject({
        env: "local",
        workspace: "/work/acme",
      });
    });
    expect(entities.handleNewThread).not.toHaveBeenCalled();
  });

  it("opens an unarchived copy in Heurel when another copy is archived", async () => {
    const repositoryIdentity = {
      canonicalKey: "github.com/example/acme",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/example/acme.git",
      },
    };
    const archived = {
      ...makeProject("acme"),
      repositoryIdentity,
      archivedAt: "2026-03-02T00:00:00.000Z",
    };
    const open = {
      ...makeProject("acme"),
      environmentId: EnvironmentId.make("remote"),
      repositoryIdentity,
    };
    setup({
      projects: [archived, open],
      activeThread: makeThreadFixture({
        environmentId: archived.environmentId,
        projectId: archived.id,
      }),
    });
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "acme" });
    await page.getByRole("option", { name: /acme/i }).first().click();

    await vi.waitFor(() => {
      expect(screen.router?.state.location.pathname).toBe("/learn");
      expect(screen.router?.state.location.search).toMatchObject({
        env: open.environmentId,
        workspace: open.workspaceRoot,
      });
    });
    expect(entities.handleNewThread).not.toHaveBeenCalled();
  });

  it("opens a searched thread inside Heurel's docked threads sidebar", async () => {
    const environmentId = EnvironmentId.make("local");
    const project = makeProject("acme");
    const threadId = ThreadId.make("searched-thread");
    setup({
      projects: [project],
      threads: [
        makeThreadFixture({
          id: threadId,
          environmentId,
          projectId: project.id,
          title: "Fix matrix rank bug",
        }),
      ],
    });
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "Fix matrix rank bug" });
    await page.getByRole("option", { name: /Fix matrix rank bug/ }).click();

    await vi.waitFor(() => {
      expect(screen.router?.state.location.pathname).toBe("/learn");
      expect(screen.router?.state.location.search).toMatchObject({
        env: environmentId,
        workspace: project.workspaceRoot,
      });
    });
    expect(useLearnStudioStore.getState().tutorOpen).toBe(true);
    expect(useLearnStudioStore.getState().threadsView).toBe("chat");
    expect(
      readLearnTutorThreadId(learnTutorWorkspaceKey(environmentId, project.workspaceRoot)),
    ).toBe(threadId);
    expect(entities.handleNewThread).not.toHaveBeenCalled();
  });

  it("leaves a submenu only on a fresh, unmodified Backspace", async () => {
    setup({ projects: [makeProject("Acme"), makeProject("Beta")] });
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({});
    const rootInput = page.getByPlaceholder("Search commands, projects, and threads...");
    await expect.element(rootInput).toHaveFocus();
    await userEvent.fill(rootInput, "Change appearance");
    await expect
      .element(page.getByRole("option", { name: /^Change appearance/ }))
      .toHaveAttribute("data-highlighted");
    await userEvent.keyboard("{Enter}");

    const submenuInput = page.getByPlaceholder("Search...");
    await expect.element(submenuInput).toHaveFocus();

    for (const init of [
      { repeat: true },
      { ctrlKey: true },
      { isComposing: true },
    ] satisfies ReadonlyArray<KeyboardEventInit>) {
      const event = new KeyboardEvent("keydown", {
        key: "Backspace",
        bubbles: true,
        cancelable: true,
        ...init,
      });
      await act(() => submenuInput.element().dispatchEvent(event));
      expect(event.defaultPrevented).toBe(false);
      await expect.element(submenuInput).toBeVisible();
    }

    await userEvent.keyboard("{Backspace}");
    await expect.element(rootInput).toHaveFocus();
  });

  it("ignores repeated Escape keydowns after stepping back from file search", async () => {
    setup();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({});
    const palette = page.getByTestId("command-palette");
    await expect.element(palette).toHaveAttribute("data-palette-mode", "command");

    await act(() => {
      dispatchCommandPalette({
        _tag: "OpenChildSearch",
        mode: "files",
        context: { query: "", linkedThreadSearch: null },
      });
    });
    await expect.element(palette).toHaveAttribute("data-palette-mode", "files");

    await userEvent.keyboard("{Escape}");
    await expect.element(palette).toHaveAttribute("data-palette-mode", "command");
    await expect
      .element(page.getByPlaceholder("Search commands, projects, and threads..."))
      .toHaveFocus();

    await act(() => {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          repeat: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(useCommandPaletteStore.getState().open).toBe(true);
    await expect.element(palette).toHaveAttribute("data-palette-mode", "command");

    await userEvent.keyboard("{Escape}");
    await expect.element(palette).not.toBeInTheDocument();
  });

  it("shows Learn shortcut actions with live rebound and Wayland snap chords", async () => {
    const project = makeProject("Rust");
    setup({ projects: [project] });
    __resetClientSettingsPersistenceForTests();
    await updateClientSettings({
      learnShortcuts: {
        hint: "mod+alt+h",
        snap: "mod+alt+s",
      },
    });
    const platformSpy = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const requestHint = vi.fn();
    useLearnStudioStore.getState().setWorkspaceActions({
      canStartHandsOn: true,
      startHandsOn: vi.fn(),
      canRunCheck: false,
      runCheck: vi.fn(),
      canRequestHint: true,
      requestHint,
      canStartQuickHelp: false,
      startQuickHelp: vi.fn(),
      quickHelpActive: false,
      stopQuickHelp: vi.fn(),
    });

    try {
      await using _screen = await render(<CommandPalette>{null}</CommandPalette>, {
        router: "/learn",
      });

      openCommandPalette({});
      const input = page.getByPlaceholder("Search commands, projects, and threads...");
      await userEvent.fill(input, "Request Learn Hint");
      const hintOption = page.getByRole("option", { name: /Request Learn Hint/ });
      await expect.element(hintOption).toBeVisible();
      expect(hintOption.element().textContent).toContain("Ctrl+Alt+H");
      await userEvent.click(hintOption);
      expect(requestHint).toHaveBeenCalledTimes(1);
    } finally {
      platformSpy.mockRestore();
      __resetClientSettingsPersistenceForTests();
    }
  });

  it("offers Hide Learn Overlay from Recordings on desktop before Hands-On, but never in a browser", async () => {
    const project = makeProject("Rust");
    setup({ projects: [project] });
    __resetClientSettingsPersistenceForTests();
    await updateClientSettings({ learnHideFromRecordings: false });
    const search = page.getByPlaceholder("Search commands, projects, and threads...");
    const hideOption = page.getByRole("option", { name: /Hide Learn Overlay from Recordings/ });

    try {
      {
        await using _browser = await render(<CommandPalette>{null}</CommandPalette>, {
          router: "/learn",
        });
        openCommandPalette({});
        await userEvent.fill(search, "Learn");
        await expect.element(page.getByRole("option", { name: /All courses/ })).toBeVisible();
        expect(hideOption.query()).toBeNull();
      }

      useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
      using _bridge = installLearnOverlayBridge("win32");
      await using _desktop = await render(<CommandPalette>{null}</CommandPalette>, {
        router: "/learn",
      });
      openCommandPalette({});
      await userEvent.fill(search, "Hide Learn Overlay from Recordings");
      await expect.element(hideOption).toBeVisible();
      await userEvent.click(hideOption);
      await expect.poll(() => getClientSettings().learnHideFromRecordings).toBe(true);
    } finally {
      __resetClientSettingsPersistenceForTests();
    }
  });

  it("offers Snap Region to Tutor during Hands-On only where the desktop host can capture a region", async () => {
    const project = makeProject("Rust");
    setup({ projects: [project] });
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: project.workspaceRoot,
      targetLock: { appName: "Code" },
    });
    using snapRegionSpy = vi.spyOn(desktopLearnOverlay, "snapRegion").mockResolvedValue({
      captured: true,
      dataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      mimeType: "image/jpeg",
    });
    const search = page.getByPlaceholder("Search commands, projects, and threads...");
    const snapOption = page.getByRole("option", { name: /Snap Region to Tutor/ });

    try {
      for (const platform of [null, "linux"] as const) {
        using _bridge = platform === null ? null : installLearnOverlayBridge(platform);
        await using _screen = await render(<CommandPalette>{null}</CommandPalette>, {
          router: "/learn",
        });
        openCommandPalette({});
        await userEvent.fill(search, "Snap");
        await expect
          .element(page.getByRole("option", { name: /Snap Target Window to Tutor/ }))
          .toBeVisible();
        expect(snapOption.query()).toBeNull();
        useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
      }

      using _bridge = installLearnOverlayBridge("darwin");
      await using _screen = await render(<CommandPalette>{null}</CommandPalette>, {
        router: "/learn",
      });

      openCommandPalette({});
      await userEvent.fill(search, "Snap Region to Tutor");
      await expect.element(snapOption).toBeVisible();
      await userEvent.click(snapOption);
      await expect.poll(() => snapRegionSpy.mock.calls.length).toBe(1);
    } finally {
      await desktopLearnOverlay.endHandsOn();
    }
  });

  it("attaches an open window and detaches it again during a desktop Hands-On session", async () => {
    const project = makeProject("Rust");
    setup({ projects: [project] });
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: project.workspaceRoot,
      targetSurface: "concept",
    });
    using setTargetLockSpy = vi
      .spyOn(desktopLearnOverlay, "setTargetLock")
      .mockResolvedValue(undefined);
    const listTargetWindows = vi.fn(async () => [
      { id: "hwnd:7", appName: "GeoGebra", title: "slope.ggb", platform: "windows" as const },
    ]);
    const search = page.getByPlaceholder("Search commands, projects, and threads...");

    try {
      {
        using _bridge = installLearnOverlayBridge("win32", { listTargetWindows });
        await using _screen = await render(<CommandPalette>{null}</CommandPalette>, {
          router: "/learn",
        });
        openCommandPalette({});
        await userEvent.fill(search, "window");
        const attach = page.getByRole("option", { name: /Attach a window/ });
        await expect.element(attach).toBeVisible();
        // A concept session has no window yet: nothing to Snap or Detach, and no desktop scan.
        expect(page.getByRole("option", { name: /Detach window/ }).query()).toBeNull();
        expect(
          page.getByRole("option", { name: /Snap Target Window to Tutor/ }).query(),
        ).toBeNull();
        expect(listTargetWindows).not.toHaveBeenCalled();

        await userEvent.click(attach);
        await userEvent.click(page.getByRole("option", { name: /GeoGebra/ }));
        await expect
          .poll(() => setTargetLockSpy.mock.calls.at(-1)?.[0])
          .toEqual({
            windowId: "hwnd:7",
            appName: "GeoGebra",
            windowTitleContains: "slope.ggb",
          });
        useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
      }

      await desktopLearnOverlay.startHandsOn({
        workspaceRoot: project.workspaceRoot,
        targetLock: { appName: "GeoGebra", windowId: "hwnd:7" },
      });
      using _bridge = installLearnOverlayBridge("win32", { listTargetWindows });
      await using _screen = await render(<CommandPalette>{null}</CommandPalette>, {
        router: "/learn",
      });
      openCommandPalette({});
      await userEvent.fill(search, "Detach window");
      await userEvent.click(page.getByRole("option", { name: /Detach window/ }));
      await expect.poll(() => setTargetLockSpy.mock.calls.at(-1)?.[0]).toBeNull();
    } finally {
      await desktopLearnOverlay.endHandsOn();
    }
  });

  // W-U1
  it("offers Stop sharing with tutor only while a desktop observation grant is active", async () => {
    const project = makeProject("Rust");
    setup({ projects: [project] });
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: project.workspaceRoot,
      targetLock: { appName: "Code", windowId: "hwnd:7" },
    });
    const search = page.getByPlaceholder("Search commands, projects, and threads...");
    const stopOption = page.getByRole("option", { name: /Stop sharing with tutor/ });

    try {
      {
        using _bridge = installLearnOverlayBridge("win32");
        await using _screen = await render(<CommandPalette>{null}</CommandPalette>, {
          router: "/learn",
        });
        openCommandPalette({});
        await userEvent.fill(search, "Snap");
        await expect
          .element(page.getByRole("option", { name: /Snap Target Window to Tutor/ }))
          .toBeVisible();
        await userEvent.fill(search, "Stop sharing");
        expect(stopOption.query()).toBeNull();
        useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
      }

      const sharing = {
        ...readDesktopLearnOverlayState(),
        observationGrant: { appName: "Code", title: "retry.ts - proj - Visual Studio Code" },
      };
      const { observationGrant: _grant, ...stopped } = sharing;
      const revokeObservationGrant = vi.fn(async () => stopped);
      using _bridge = installLearnOverlayBridge("win32", {
        getState: async () => sharing,
        revokeObservationGrant,
      });
      await using _screen = await render(<CommandPalette>{null}</CommandPalette>, {
        router: "/learn",
      });
      openCommandPalette({});
      await userEvent.fill(search, "Stop sharing");
      await expect.element(stopOption).toBeVisible();
      await userEvent.click(stopOption);
      await expect.poll(() => revokeObservationGrant.mock.calls.length).toBe(1);
      expect(readDesktopLearnOverlayState().observationGrant).toBeUndefined();
    } finally {
      await desktopLearnOverlay.endHandsOn();
    }
  });

  it("preloads the linked items panel when hover after typing highlights its row", async () => {
    setupThreadWithLinkedPullRequest();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({});
    await userEvent.fill(page.getByRole("combobox"), "linked");
    const option = page.getByRole("option", { name: /Show linked items/ });
    await option.hover();

    await expect.element(option).toHaveAttribute("data-highlighted");
    expect(entities.preloadThreadPullRequestsPanel).toHaveBeenCalled();
  });

  it("highlights the first row after typing, and one ArrowDown reaches and preloads the second", async () => {
    setupThreadWithLinkedPullRequest();
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({});
    await userEvent.fill(page.getByRole("combobox"), "stack");
    const rows = page.getByRole("option");
    await expect.element(rows.nth(1)).toMatchTextContent("Show linked items");
    await expect.element(rows.first()).toHaveAttribute("data-active");
    expect(entities.preloadThreadPullRequestsPanel).not.toHaveBeenCalled();
    await userEvent.keyboard("{ArrowDown}");

    await expect.element(rows.nth(1)).toHaveAttribute("data-active");
    await expect.element(rows.first()).not.toHaveAttribute("data-active");
    expect(entities.preloadThreadPullRequestsPanel).toHaveBeenCalled();
  });

  it("moves the highlight without filtering again, and Enter opens the row it reached", async () => {
    setup({ threads: makeSearchableThreads(20) });
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    // Typing would leave a debounced message search to land among the moves.
    openCommandPalette({ query: "alpha" });
    const rows = page.getByRole("option", { name: /alpha/ });
    // The first move also records that the user reached the results.
    await rows.nth(1).hover();
    await expect.element(rows.nth(1)).toHaveAttribute("data-active");

    const filterPasses = vi.mocked(filterCommandPaletteGroups);
    filterPasses.mockClear();
    await rows.nth(2).hover();
    await expect.element(rows.nth(2)).toHaveAttribute("data-active");
    await userEvent.keyboard("{ArrowDown>15/}");

    const active = page.getByRole("option", { name: /alpha 17/ });
    await expect.element(active).toHaveAttribute("data-active");
    await expect.element(active).toBeInViewport();
    expect(document.querySelectorAll('[role="option"][data-active]')).toHaveLength(1);
    expect(filterPasses.mock.calls.length, "redundant palette filter passes").toBe(0);

    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/learn"));
  });
});
