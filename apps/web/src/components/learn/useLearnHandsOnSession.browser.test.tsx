import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import {
  __resetClientSettingsPersistenceForTests,
  updateClientSettings,
} from "~/hooks/useSettings";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "~/lib/desktopLearnOverlay";

import { render } from "../../../test/render";

import { setLearnQuickHelp } from "./learnQuickHelpStore";
import { useLearnHandsOnShortcuts } from "./notch/useLearnHandsOnShortcuts";
import { useLearnHandsOnSession, type LearnHandsOnTarget } from "./useLearnHandsOnSession";

const state = vi.hoisted(() => ({
  connected: [] as string[],
  getTree: vi.fn(),
  readNode: vi.fn(),
  runCheck: vi.fn(),
  verifyObservation: vi.fn(),
  startTwinRep: vi.fn(),
}));

const audio = vi.hoisted(() => ({
  unlock: vi.fn(async () => undefined),
  play: vi.fn(async () => undefined),
}));
vi.mock(import("~/threadNotifications"), async (original) => ({
  ...(await original()),
  unlockNotificationAudio: audio.unlock,
  playUiSound: audio.play,
}));

vi.mock(import("~/state/environments"), () => ({
  usePrimaryEnvironmentId: () => EnvironmentId.make("primary"),
  useConnectedEnvironmentIds: () => state.connected as never,
}));
vi.mock(import("~/rpc/learn"), () => ({
  useLearnRpcClient: () =>
    ({
      getTree: state.getTree,
      readNode: state.readNode,
      runCheck: state.runCheck,
      verifyObservation: state.verifyObservation,
      startTwinRep: state.startTwinRep,
    }) as never,
  useLearnPermissions: () =>
    ({
      canRunCheck: true,
      canVerifyObservation: true,
      canRequestHint: true,
      canStartTwinRep: true,
    }) as never,
}));

function Probe(props: LearnHandsOnTarget) {
  const session = useLearnHandsOnSession(props);
  return (
    <p data-testid="session">
      {session.environmentId} {session.loading ? "loading" : "idle"} {session.node?.slug ?? "none"}
    </p>
  );
}

const target = { workspaceRoot: "/ws", courseId: null, nodeSlug: "intro" };

it("waits for the window's environment to connect before reading the lesson", async () => {
  state.connected = [];
  state.getTree.mockResolvedValue({ ok: true, data: { courseId: "course", nodes: [] } });
  state.readNode.mockResolvedValue({ ok: true, data: { slug: "intro" } });
  // A window opened from a URL that names only the workspace reads it from this host.
  await using screen = await render(<Probe environmentId={null} {...target} />);

  await expect.element(screen.getByTestId("session")).toHaveTextContent("primary loading none");
  expect(state.getTree).not.toHaveBeenCalled();

  state.connected = ["primary"];
  await screen.rerender(<Probe environmentId={null} {...target} />);

  await expect.element(screen.getByTestId("session")).toHaveTextContent("primary idle intro");
  expect(state.getTree).toHaveBeenCalledTimes(1);
  expect(state.getTree).toHaveBeenCalledWith({ workspaceRoot: "/ws" });
});

it("reads the course's fallback node when the session names a node the course lacks", async () => {
  state.connected = ["primary"];
  state.getTree.mockReset();
  state.readNode.mockReset();
  state.getTree.mockResolvedValue({
    ok: true,
    data: {
      courseId: "sheets",
      activeNodeSlug: "absolute-refs",
      nodes: [{ slug: "basics" }, { slug: "absolute-refs" }],
    },
  });
  state.readNode.mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => ({
    ok: true,
    data: { slug: nodeSlug },
  }));
  await using screen = await render(
    <Probe environmentId={null} workspaceRoot="/ws" courseId={null} nodeSlug="tokens-map" />,
  );

  await expect
    .element(screen.getByTestId("session"))
    .toHaveTextContent("primary idle absolute-refs");
  expect(state.readNode).toHaveBeenCalledTimes(1);
  expect(state.readNode).toHaveBeenCalledWith({
    workspaceRoot: "/ws",
    courseId: "sheets",
    nodeSlug: "absolute-refs",
  });
});

function CheckProbe(props: LearnHandsOnTarget) {
  const session = useLearnHandsOnSession(props);
  return (
    <button
      type="button"
      disabled={session.node === null || !session.canRunCheck}
      onClick={() => void session.runCheck()}
    >
      Check {session.node?.slug ?? "none"}
    </button>
  );
}

it("checks every checkable step: a command for shell, a snap for the tutor otherwise", async () => {
  state.connected = ["primary"];
  const nodes = {
    "bevel-look": { hasCheck: true, status: "active", verifierKind: "visual-uia" },
    "price-lookup": { hasCheck: true, status: "active", verifierKind: "file" },
    "rig-hybrid": { hasCheck: true, status: "active", verifierKind: "hybrid" },
    "unwrap-script": {
      hasCheck: true,
      status: "active",
      verifierKind: "shell",
      checkSpec: { command: "node", args: ["check.js"] },
    },
    "move-quiz": { hasCheck: true, status: "active", kind: "quiz" },
    "why-formulas": { hasCheck: false, status: "stub" },
    "locked-look": { hasCheck: true, status: "locked", verifierKind: "visual-uia" },
  } as const;
  state.getTree.mockReset().mockResolvedValue({ ok: true, data: { courseId: "c", nodes: [] } });
  state.readNode
    .mockReset()
    .mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: keyof typeof nodes }) => ({
      ok: true,
      data: { courseId: "c", slug: nodeSlug, ...nodes[nodeSlug] },
    }));
  state.runCheck.mockReset().mockResolvedValue({ ok: false, message: "stop here" });
  using snap = vi
    .spyOn(desktopLearnOverlay, "snapToTutor")
    .mockResolvedValue({ captured: true, checkStep: true });

  for (const slug of Object.keys(nodes) as Array<keyof typeof nodes>) {
    await using screen = await render(
      <CheckProbe environmentId={null} workspaceRoot="/ws" courseId={null} nodeSlug={slug} />,
    );
    const button = screen.getByRole("button", { name: `Check ${slug}` });
    await expect.element(button).toBeVisible();
    const checkable = ["bevel-look", "price-lookup", "rig-hybrid", "unwrap-script"].includes(slug);
    if (!checkable) {
      await expect.element(button).toBeDisabled();
      continue;
    }
    await expect.element(button).toBeEnabled();
    await userEvent.click(button);
    if (slug === "unwrap-script") {
      await vi.waitFor(() => expect(state.runCheck).toHaveBeenCalledTimes(1));
    } else {
      await vi.waitFor(() => expect(snap).toHaveBeenLastCalledWith({ checkStep: true }));
    }
  }
  expect(snap).toHaveBeenCalledTimes(3);
  expect(state.runCheck).toHaveBeenCalledTimes(1);
  expect(state.runCheck).toHaveBeenCalledWith({
    workspaceRoot: "/ws",
    courseId: "c",
    nodeSlug: "unwrap-script",
  });
});

it("keeps the step the learner switched to when an earlier step's check finishes", async () => {
  state.connected = ["primary"];
  const step = (slug: string) => ({
    courseId: "c",
    slug,
    hasCheck: true,
    status: "active",
    verifierKind: "shell",
    checkSpec: { command: "node", args: ["check.js"] },
  });
  state.getTree.mockReset().mockResolvedValue({ ok: true, data: { courseId: "c", nodes: [] } });
  state.readNode
    .mockReset()
    .mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => ({
      ok: true,
      data: step(nodeSlug),
    }));
  const check = Promise.withResolvers<unknown>();
  state.runCheck.mockReset().mockReturnValue(check.promise);
  const session = { environmentId: null, workspaceRoot: "/ws", courseId: "c" };
  await using screen = await render(<CheckProbe {...session} nodeSlug="first" />);
  await userEvent.click(screen.getByRole("button", { name: "Check first" }));
  await screen.rerender(<CheckProbe {...session} nodeSlug="second" />);
  await expect.element(screen.getByRole("button", { name: "Check second" })).toBeVisible();

  const treeReads = state.getTree.mock.calls.length;
  check.resolve({ ok: true, data: step("first") });
  await vi.waitFor(() => expect(state.getTree.mock.calls.length).toBeGreaterThan(treeReads));
  await expect.element(screen.getByRole("button", { name: "Check second" })).toBeVisible();
});

function ObservationProbe(props: LearnHandsOnTarget) {
  const session = useLearnHandsOnSession(props);
  return (
    <>
      <p data-testid="obs-status">
        {session.node?.status ?? "none"} {session.node?.lastCheck?.verifier ?? "none"}
      </p>
      <button
        type="button"
        disabled={session.node === null || !session.canRunCheck}
        onClick={() => void session.runCheck()}
      >
        Check {session.node?.slug ?? "none"}
      </button>
    </>
  );
}

it("verifies visual-uia predicates directly on pass and falls back to Snap on inconclusive", async () => {
  state.connected = ["primary"];
  const predicateNode = {
    courseId: "c",
    slug: "bevel-ui",
    hasCheck: true,
    status: "active",
    verifierKind: "visual-uia",
    visualCheck: {
      predicates: [{ kind: "value", nameContains: "Segments", equals: "3" }],
      rubric: "Set bevel segments to 3.",
    },
  };
  const accessibility = {
    format: "element-tree" as const,
    coordinateSpace: "captured-image" as const,
    imageSize: { width: 1280, height: 720 },
    truncated: false,
    root: {
      role: "window",
      name: "Bevel.blend - Blender",
      bounds: { x: 0, y: 0, width: 1280, height: 720 },
      children: [
        {
          role: "spinbutton",
          name: "Segments",
          value: "3",
          bounds: { x: 20, y: 40, width: 80, height: 24 },
          children: [],
        },
      ],
    },
  };
  const ownedNode = {
    ...predicateNode,
    status: "owned",
    lastCheck: {
      passed: true,
      exitCode: null,
      output: '✓ "Segments" equals "3"',
      truncated: false,
      usedDirenv: false,
      ranAt: "2026-12-07T00:00:00.000Z",
      verifier: "uia",
    },
  };

  state.getTree.mockReset().mockResolvedValue({ ok: true, data: { courseId: "c", nodes: [] } });
  state.readNode.mockReset().mockResolvedValue({ ok: true, data: predicateNode });
  state.verifyObservation
    .mockReset()
    .mockResolvedValueOnce({ ok: true, data: { verdict: "pass", node: ownedNode } })
    .mockResolvedValueOnce({ ok: true, data: { verdict: "inconclusive" } });
  using capture = vi.spyOn(desktopLearnOverlay, "captureTargetContext").mockResolvedValue({
    captured: true,
    appName: "Blender",
    windowTitle: "Bevel.blend - Blender",
    source: {
      kind: "snap-shot",
      capturedAt: "2026-12-07T00:00:00.000Z",
      appName: "Blender",
      windowTitle: "Bevel.blend - Blender",
      accessibility,
    },
  });
  using snap = vi
    .spyOn(desktopLearnOverlay, "snapToTutor")
    .mockResolvedValue({ captured: true, checkStep: true });

  await using screen = await render(
    <ObservationProbe
      environmentId={null}
      workspaceRoot="/ws"
      courseId={null}
      nodeSlug="bevel-ui"
    />,
  );
  const button = screen.getByRole("button", { name: "Check bevel-ui" });
  await expect.element(button).toBeEnabled();

  // 1. Deterministic pass updates the node directly with zero tutor snap.
  await userEvent.click(button);
  await expect.element(screen.getByTestId("obs-status")).toHaveTextContent("owned uia");
  expect(capture).toHaveBeenCalledTimes(1);
  expect(state.verifyObservation).toHaveBeenCalledWith({
    workspaceRoot: "/ws",
    courseId: "c",
    nodeSlug: "bevel-ui",
    observation: accessibility,
    windowTitle: "Bevel.blend - Blender",
  });
  expect(snap).not.toHaveBeenCalled();

  // 2. Inconclusive observation falls back seamlessly to Snap -> "Check this step".
  await userEvent.click(button);
  await vi.waitFor(() => expect(snap).toHaveBeenCalledWith({ checkStep: true }));
  expect(state.verifyObservation).toHaveBeenCalledTimes(2);
});

function ShortcutProbe(props: LearnHandsOnTarget) {
  const session = useLearnHandsOnSession(props);
  const overlay = useDesktopLearnOverlayState();
  useLearnHandsOnShortcuts(overlay, session, "preview");
  return (
    <p data-testid="shortcut-probe">
      {session.node?.slug ?? "none"} {overlay.notchExpanded ? "expanded" : "collapsed"}{" "}
      {overlay.notchTab}
    </p>
  );
}

it("opens the Check tab from the shortcut only for a command check, never before a snap", async () => {
  state.connected = ["primary"];
  const nodes = {
    "bevel-look": { hasCheck: true, status: "active", verifierKind: "visual-uia" },
    "unwrap-script": {
      hasCheck: true,
      status: "active",
      verifierKind: "shell",
      checkSpec: { command: "node", args: ["check.js"] },
    },
  } as const;
  state.getTree.mockReset().mockResolvedValue({ ok: true, data: { courseId: "c", nodes: [] } });
  state.readNode
    .mockReset()
    .mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: keyof typeof nodes }) => ({
      ok: true,
      data: { courseId: "c", slug: nodeSlug, ...nodes[nodeSlug] },
    }));
  state.runCheck.mockReset().mockResolvedValue({ ok: false, message: "stop here" });
  using snap = vi
    .spyOn(desktopLearnOverlay, "snapToTutor")
    .mockResolvedValue({ captured: true, checkStep: true });
  using reveal = vi.spyOn(desktopLearnOverlay, "updateNotch");
  await desktopLearnOverlay.startHandsOn({ workspaceRoot: "/ws", presentationMode: "notch" });
  await desktopLearnOverlay.updateNotch({ expanded: false, tab: "step" });
  reveal.mockClear();

  {
    await using screen = await render(
      <ShortcutProbe
        environmentId={null}
        workspaceRoot="/ws"
        courseId={null}
        nodeSlug="bevel-look"
      />,
    );
    await expect
      .element(screen.getByTestId("shortcut-probe"))
      .toHaveTextContent("bevel-look collapsed step");
    desktopLearnOverlay.dispatchShortcut("check");
    await vi.waitFor(() => expect(snap).toHaveBeenCalledWith({ checkStep: true }));
    expect(reveal).not.toHaveBeenCalled();
    await expect
      .element(screen.getByTestId("shortcut-probe"))
      .toHaveTextContent("bevel-look collapsed step");
  }

  await using screen = await render(
    <ShortcutProbe
      environmentId={null}
      workspaceRoot="/ws"
      courseId={null}
      nodeSlug="unwrap-script"
    />,
  );
  await expect
    .element(screen.getByTestId("shortcut-probe"))
    .toHaveTextContent("unwrap-script collapsed step");
  desktopLearnOverlay.dispatchShortcut("check");
  await vi.waitFor(() => expect(state.runCheck).toHaveBeenCalledTimes(1));
  await expect
    .element(screen.getByTestId("shortcut-probe"))
    .toHaveTextContent("unwrap-script expanded check");
  expect(snap).toHaveBeenCalledTimes(1);
  await desktopLearnOverlay.endHandsOn();
});

function UploadProbe(props: LearnHandsOnTarget) {
  const session = useLearnHandsOnSession(props);
  return (
    <>
      <p data-testid="upload-status">{session.node?.status ?? "none"}</p>
      <button
        type="button"
        disabled={session.node === null}
        onClick={() => void session.runUploadedFileCheck("pending_learn-1")}
      >
        Check upload
      </button>
    </>
  );
}

it("grades an uploaded file as the session's node and shows the recorded result", async () => {
  state.connected = ["primary"];
  const fileNode = {
    courseId: "c",
    slug: "price-lookup",
    hasCheck: true,
    status: "active",
    fileCheck: { path: "prices.xlsx", assertions: [{ kind: "text-contains", text: "Total" }] },
  };
  state.getTree.mockReset().mockResolvedValue({ ok: true, data: { courseId: "c", nodes: [] } });
  state.readNode.mockReset().mockResolvedValue({ ok: true, data: fileNode });
  state.runCheck
    .mockReset()
    .mockResolvedValue({ ok: true, data: { ...fileNode, status: "owned" } });
  await using screen = await render(
    <UploadProbe
      environmentId={null}
      workspaceRoot="/ws"
      courseId={null}
      nodeSlug="price-lookup"
    />,
  );

  await expect.element(screen.getByTestId("upload-status")).toHaveTextContent("active");
  await userEvent.click(screen.getByRole("button", { name: "Check upload" }));

  await expect.element(screen.getByTestId("upload-status")).toHaveTextContent("owned");
  expect(state.runCheck).toHaveBeenCalledWith({
    workspaceRoot: "/ws",
    courseId: "c",
    nodeSlug: "price-lookup",
    attachmentId: "pending_learn-1",
  });
});

it("ends the session's Quick Help when the learner starts the Twin Rep", async () => {
  state.connected = ["primary"];
  const twinRep = {
    id: "twin-1",
    nodeSlug: "intro",
    conceptTag: "intro",
    prompt: "Solve it again from memory.",
    status: "pending" as const,
    createdAt: "2026-12-06T00:00:00.000Z",
    assistedPassAt: "2026-12-06T00:05:00.000Z",
  };
  const node = { courseId: "course", slug: "intro", status: "assisted", hintLevel: 3, twinRep };
  state.getTree.mockReset();
  state.readNode.mockReset();
  state.getTree.mockResolvedValue({
    ok: true,
    data: { courseId: "course", nodes: [{ slug: "intro" }] },
  });
  state.readNode.mockResolvedValue({ ok: true, data: node });
  state.startTwinRep.mockResolvedValue({
    ok: true,
    data: { ...node, twinRep: { ...twinRep, startedAt: "2026-12-06T00:06:00.000Z" } },
  });
  await desktopLearnOverlay.startHandsOn({
    workspaceRoot: "/ws",
    courseId: "course",
    activeNodeSlug: "intro",
  });
  function TwinRepProbe() {
    const session = useLearnHandsOnSession({
      environmentId: null,
      workspaceRoot: "/ws",
      courseId: "course",
      nodeSlug: "intro",
    });
    return (
      <>
        <p data-testid="quick-help">{session.quickHelp.active ? "on" : "off"}</p>
        <button
          type="button"
          disabled={!session.canStartTwinRep}
          onClick={() => void session.startTwinRep()}
        >
          Start Twin Rep
        </button>
      </>
    );
  }
  await using screen = await render(<TwinRepProbe />);
  const start = screen.getByRole("button", { name: "Start Twin Rep" });
  await expect.element(start).toBeEnabled();
  setLearnQuickHelp({ courseId: "course", nodeSlug: "intro" });
  await expect.element(screen.getByTestId("quick-help")).toHaveTextContent("on");

  await userEvent.click(start);
  await expect.element(screen.getByTestId("quick-help")).toHaveTextContent("off");
  expect(state.startTwinRep).toHaveBeenCalledTimes(1);
  await desktopLearnOverlay.endHandsOn();
});

it("unlocks audio on the Check click and chimes only when the check masters the step", async () => {
  state.connected = ["primary"];
  const shellNode = {
    courseId: "c",
    slug: "unwrap-script",
    hasCheck: true,
    status: "active",
    verifierKind: "shell",
    checkSpec: { command: "node", args: ["check.js"] },
  };
  state.getTree.mockReset().mockResolvedValue({ ok: true, data: { courseId: "c", nodes: [] } });
  state.readNode.mockReset().mockResolvedValue({ ok: true, data: shellNode });
  __resetClientSettingsPersistenceForTests();
  await updateClientSettings({ learnSoundsEnabled: true });
  try {
    for (const [next, chimes] of [
      ["assisted", 0],
      ["owned", 1],
    ] as const) {
      audio.unlock.mockClear();
      audio.play.mockClear();
      state.runCheck
        .mockReset()
        .mockResolvedValue({ ok: true, data: { ...shellNode, status: next } });
      await using screen = await render(
        <CheckProbe
          environmentId={null}
          workspaceRoot="/ws"
          courseId={null}
          nodeSlug="unwrap-script"
        />,
      );
      await userEvent.click(screen.getByRole("button", { name: "Check unwrap-script" }));
      await expect.poll(() => state.runCheck.mock.calls.length).toBe(1);
      expect(audio.unlock).toHaveBeenCalledOnce();
      await expect.poll(() => audio.play.mock.calls.length).toBe(chimes);
    }

    await updateClientSettings({ learnSoundsEnabled: false });
    audio.unlock.mockClear();
    audio.play.mockClear();
    state.runCheck
      .mockReset()
      .mockResolvedValue({ ok: true, data: { ...shellNode, status: "owned" } });
    await using screen = await render(
      <CheckProbe
        environmentId={null}
        workspaceRoot="/ws"
        courseId={null}
        nodeSlug="unwrap-script"
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Check unwrap-script" }));
    await expect.poll(() => state.runCheck.mock.calls.length).toBe(1);
    expect(audio.unlock).not.toHaveBeenCalled();
    expect(audio.play).not.toHaveBeenCalled();
  } finally {
    __resetClientSettingsPersistenceForTests();
  }
});
