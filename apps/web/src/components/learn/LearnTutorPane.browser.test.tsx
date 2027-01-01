import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { AuthOrchestrationReadScope } from "@heurel/contracts/auth";
import {
  CommandId,
  NodeId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@heurel/contracts/baseSchemas";
import { ChatAttachmentId } from "@heurel/contracts/chatAttachment";
import { WS_METHODS } from "@heurel/contracts/rpc";
import type {
  LearnChapterWriting,
  LearnDraft,
  LearnLibraryCourse,
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { DEFAULT_CLIENT_SETTINGS } from "@heurel/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform takes seconds; importing it here
// keeps that out of the test's timeout.
import "~/components/ChatView";
import "./LearnRouteView";
import "./LearnThreadsSidebar";
import { ComposerAttachButton } from "~/components/chat/ComposerAttachmentStrip";
import { SharedTooltipProvider } from "~/components/ui/shared-tooltip";
import { useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useLearnStudioStore } from "~/learnStudioStore";
import { getRouter } from "~/router";
import type { LearnStudioPermissions, LearnStudioRpcClient } from "~/rpc/learn";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  publishFakeThreads,
  pushLearnWritingEvent,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { appAtomRegistry, AppAtomRegistryProvider } from "~/rpc/atomRegistry";
import { environmentSession } from "~/state/session";
import { environmentShell } from "~/state/shell";
import { SidebarProvider } from "../ui/sidebar";
import { LearnCoursePanel } from "./LearnCoursePanel";
import { type LearnActivityTarget, LearnCourseGeneration } from "./LearnCourseGeneration";
import { LearnCourseRows } from "./LearnCourseRows";
import { useLearnHome } from "./useLearnHome";
import { use } from "react";
import { LearnPlanningView } from "./LearnPlanningView";
import {
  LearnCourseWritingStatus,
  LearnStagedBuildBar,
  useLearnCourseWriting,
} from "./LearnStagedBuildBar";
import { LearnThreadsSidebar } from "./LearnThreadsSidebar";
import { groupCourses } from "./learnLibrary.logic";
import type { CourseMaterials } from "./useLearnCourseMaterials";
import { LearnLibraryContext, useLearnLibrary } from "./useLearnLibrary";
import type { LearnTutorController } from "./useLearnTutor";
import { LEARN_SNAP_PROMPTS, learnCaptureToComposerImage } from "./learnTutor.logic";
import { clearLearnBrowserSnaps } from "./learnWindowSnap";

function CourseRows() {
  const studio = use(LearnLibraryContext)!;
  const home = useLearnHome(studio, false);
  return <LearnCourseRows studio={studio} home={home} archived={false} query="" />;
}

// The socket is the only fake layer.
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

const TREE: LearnTreeSnapshot = {
  courseId: "hard-surface",
  title: "Hard Surface Modeling",
  workspaceRoot: "/workspace/render",
  courseDir: "/workspace/render/course",
  nodes: [
    {
      slug: "bevel",
      title: "Bevel & Weighted Normals",
      childrenSlugs: [],
      status: "active",
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
  ],
  updatedAt: "2026-11-28T00:00:00.000Z",
  lastSessionHandoff: {
    nodeSlug: "bevel",
    summary: "Passed the bevel check; weighted normals next.",
    updatedAt: "2026-11-28T00:00:00.000Z",
  },
};
const NODE: LearnNodeDocument = {
  courseId: "hard-surface",
  slug: "bevel",
  title: "Bevel & Weighted Normals",
  childrenSlugs: [],
  status: "active",
  hasCheck: true,
  zoomContent: { material: "# Bevel", sheet: "- Bevel", cue: "Even chamfers." },
  baseMaterial: "# Bevel",
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 1,
  hints: [],
  steps: [{ id: "bevel", title: "Add a 3-segment Bevel", done: false }],
};
const requestHint = vi.hoisted(() => vi.fn());
vi.mock(import("~/rpc/learn"), async (original) => {
  const ok = <T,>(data: T) => ({ ok: true as const, data });
  const client = {
    getTree: async () => ok(TREE),
    readNode: async () => ok(NODE),
    requestHint: async (input: unknown) => {
      requestHint(input);
      return ok({ ...NODE, hintLevel: 3 });
    },
  } as unknown as LearnStudioRpcClient;
  return {
    ...(await original()),
    useLearnRpcClient: () => client,
    useLearnPermissions: () => ({ canRequestHint: true }) as LearnStudioPermissions,
  };
});

// The app's shell subscription outlives a test, so every test serves every thread.
const TYPED_THREAD = threadWithHistory("learn-typed-turn", 1);
const SNAP_THREAD = threadWithHistory("learn-snap-check", 1);
const QUICK_HELP_THREAD = threadWithHistory("learn-quick-help", 1);
const HEAVY_SNAP_THREAD = withSnaps(threadWithHistory("learn-heavy-snaps", 1), 8);
const OVERFLOW_THREAD: FakeThread = {
  ...threadWithHistory("learn-overflow", 1),
  lastError: "prompt is too long: 205000 tokens > 200000 maximum",
};
const BROWSER_SNAP_THREAD = threadWithHistory("learn-browser-snap", 1);
const BROWSER_SNAP_HIDDEN_THREAD = threadWithHistory("learn-browser-snap-hidden", 1);
const THREADS = [
  TYPED_THREAD,
  SNAP_THREAD,
  QUICK_HELP_THREAD,
  HEAVY_SNAP_THREAD,
  OVERFLOW_THREAD,
  BROWSER_SNAP_THREAD,
  BROWSER_SNAP_HIDDEN_THREAD,
];

/** The thread's first prompt carries `count` snaps. */
function withSnaps(thread: FakeThread, count: number): FakeThread {
  const attachments = Array.from({ length: count }, (_, index) => ({
    type: "image" as const,
    id: ChatAttachmentId.make(`${thread.id}-snap-${index}`),
    name: `snap-${index}.jpg`,
    mimeType: "image/jpeg",
    sizeBytes: 1_024,
  }));
  return {
    ...thread,
    items: thread.items.map((item, index) =>
      index === 0 && item.type === "user_message" ? { ...item, attachments } : item,
    ),
  };
}
const LEARN_HREF = "heurel-context://v1/learn/";
const insertText = (text: string) => cdp().send("Input.insertText", { text });

async function openTutorChat(threadId: string) {
  useLearnStudioStore.getState().reset();
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  await using stack = new AsyncDisposableStack();
  stack.use(answerRpc(WS_METHODS.learnGetDraft, () => Effect.succeed(null)));
  stack.use(
    answerRpc(WS_METHODS.learnListLibrary, () => Effect.succeed({ courses: [], drafts: [] })),
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/threads/${ENVIRONMENT_ID}/${threadId}`] }),
  );
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  // The thread link opens the conversation directly. Its messages can arrive after the sidebar.
  await expect
    .element(page.getByRole("heading", { name: "Hard Surface Modeling", level: 1 }))
    .toBeVisible();
  const threads = page.getByRole("complementary", { name: "Conversations" });
  const showThreads = page.getByRole("button", { name: "Show conversations" });
  await expect
    .element(page.getByRole("button", { name: /^(Show|Hide) conversations$/ }))
    .toBeVisible();
  if (showThreads.query()) await userEvent.click(showThreads);
  await expect.element(threads).toBeVisible();
  const answer = page.getByText(`Answer 0 for ${threadId}.`);
  await expect.element(answer).toBeVisible();
  return stack.move();
}

function sentMessages() {
  return dispatchedCommands().filter((command) => command.type === "message.dispatch");
}

it("a typed tutor turn carries the module's learn record and references it", async () => {
  await page.viewport(1400, 900);
  const thread = TYPED_THREAD;
  using _environment = installFakeEnvironment(THREADS, { acceptCommands: true });
  await using _app = await openTutorChat(thread.id);

  await userEvent.click(page.getByTestId("composer-editor"));
  await insertText("Why are my edges uneven?");
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  const [sent] = sentMessages();
  expect(sent).toMatchObject({
    threadId: thread.id,
    context: {
      version: 1,
      records: [
        expect.objectContaining({
          kind: "learn",
          nodeSlug: "bevel",
          hintLevel: 1,
          stepIntent: "Add a 3-segment Bevel",
        }),
      ],
    },
  });
  const text = (sent as { readonly text: string }).text;
  expect(text.startsWith("Why are my edges uneven?")).toBe(true);
  expect(text).toContain(LEARN_HREF);
  // The sent message shows the record as its chip.
  await expect.element(page.getByText("Learn · Bevel & Weighted Normals · rung 1")).toBeVisible();
});

it("a snap waits in the draft until Check this step sends it with the learn record", async () => {
  await page.viewport(1400, 900);
  const thread = SNAP_THREAD;
  using _environment = installFakeEnvironment(THREADS, { acceptCommands: true });
  using _mint = answerRpc(WS_METHODS.attachmentsCreateUploadUrl, () =>
    Effect.succeed({ attachmentId: "upload-1", relativeUrl: "/upload", expiresAt: 0 }),
  );
  using _verify = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/upload-1", expiresAt: 0 }),
  );
  using _status = vi.spyOn(XMLHttpRequest.prototype, "status", "get").mockReturnValue(200);
  using _send = vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(function (
    this: XMLHttpRequest,
  ) {
    queueMicrotask(() => this.dispatchEvent(new ProgressEvent("load")));
  });
  await using _app = await openTutorChat(thread.id);

  const image = learnCaptureToComposerImage(
    {
      captured: true,
      appName: "Blender",
      dataUrl:
        "data:image/jpeg;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      mimeType: "image/jpeg",
      source: {
        kind: "snap-shot",
        capturedAt: "2026-12-06T00:00:00.000Z",
        appName: "Blender",
        windowTitle: "cube.blend",
      },
    },
    "snap-1",
  );
  if (image === null) throw new Error("The capture did not become an image.");
  useComposerDraftStore.getState().addImage(scopeThreadRef(ENVIRONMENT_ID, thread.id), image);

  const check = page.getByRole("button", { name: "Check this step" });
  await expect.element(check).toBeVisible();
  // The snap alone never sends.
  expect(sentMessages()).toHaveLength(0);

  await userEvent.click(check);
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  const [sent] = sentMessages();
  expect(sent).toMatchObject({
    threadId: thread.id,
    attachments: [expect.objectContaining({ type: "image", id: "upload-1" })],
  });
  const records = (sent as { readonly context: { readonly records: ReadonlyArray<unknown> } })
    .context.records;
  expect(records.filter((record) => (record as { kind: string }).kind === "learn")).toHaveLength(1);
  const { text } = sent as { readonly text: string };
  expect(text).toContain(LEARN_SNAP_PROMPTS.check);
  expect(text).toContain(LEARN_HREF);
});

it("Direct help from the composer menu keeps the step at Assisted once, and Back to Mastery ends it", async () => {
  await page.viewport(1400, 900);
  const thread = QUICK_HELP_THREAD;
  requestHint.mockClear();
  using _environment = installFakeEnvironment(THREADS, { acceptCommands: true });
  await using _app = await openTutorChat(thread.id);

  await userEvent.click(page.getByRole("button", { name: "More composer controls" }));
  await userEvent.click(
    page.getByRole("menuitem", { name: "Direct help · this step still counts as Assisted" }),
  );
  const banner = page.getByText("Quick Help · this step still counts as Assisted");
  await expect.element(banner).toBeVisible();
  expect(requestHint).toHaveBeenCalledTimes(1);
  expect(requestHint).toHaveBeenCalledWith(
    expect.objectContaining({ courseId: "hard-surface", nodeSlug: "bevel", mode: "quick-help" }),
  );

  // The next turn tells the tutor to answer directly.
  await userEvent.click(page.getByTestId("composer-editor"));
  await insertText("Just show me the bevel settings.");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  expect(sentMessages()[0]).toMatchObject({
    context: { records: [expect.objectContaining({ kind: "learn", quickHelp: true })] },
  });

  await userEvent.click(page.getByRole("button", { name: "Back to Mastery" }));
  await expect.element(banner).not.toBeInTheDocument();
  expect(requestHint).toHaveBeenCalledTimes(1);
});

it("a chat holding 8 snaps offers a fresh tutor chat seeded with the session handoff", async () => {
  await page.viewport(1400, 900);
  const thread = HEAVY_SNAP_THREAD;
  using _environment = installFakeEnvironment(THREADS, {
    acceptCommands: true,
    publishCreatedThreads: true,
  });
  await using _app = await openTutorChat(thread.id);

  await expect.element(page.getByText("This tutor chat is getting heavy with snaps")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Fresh tutor chat, same progress" }));

  await vi.waitFor(() => expect(sentMessages()).toHaveLength(1));
  const created = dispatchedCommands().find((command) => command.type === "thread.create");
  const [sent] = sentMessages();
  expect(created).toBeDefined();
  expect(sent).toMatchObject({
    threadId: (created as { readonly threadId: string }).threadId,
    context: { records: [expect.objectContaining({ kind: "learn", nodeSlug: "bevel" })] },
  });
  expect((sent as { readonly text: string }).text).toContain(
    "Where the last session ended (bevel): Passed the bevel check; weighted normals next.",
  );
});

it("a context-limit failure offers a fresh tutor chat at once, and can be kept", async () => {
  await page.viewport(1400, 900);
  using _environment = installFakeEnvironment(THREADS, { acceptCommands: true });
  await using _app = await openTutorChat(OVERFLOW_THREAD.id);

  const notice = page.getByText("This tutor chat is too long for the model");
  await expect.element(notice).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Fresh tutor chat, same progress" }))
    .toBeEnabled();
  await userEvent.click(page.getByRole("button", { name: "Keep this tutor chat" }));
  await expect.element(notice).not.toBeInTheDocument();
  expect(dispatchedCommands().some((command) => command.type === "thread.create")).toBe(false);
});

function createSyntheticDisplayStream(displaySurface: "window" | "monitor"): MediaStream {
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext("2d");
  if (ctx !== null) {
    ctx.fillStyle = "#1a365d";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const stream = canvas.captureStream(30);
  const [track] = stream.getVideoTracks();
  if (track) {
    const originalSettings = track.getSettings.bind(track);
    vi.spyOn(track, "getSettings").mockImplementation(
      () => ({ ...originalSettings(), displaySurface }) as MediaTrackSettings,
    );
  }
  return stream;
}

it("offers Snap window in the tutor attach menu on web, lands the JPEG without sending, and warns on monitor capture", async () => {
  await page.viewport(1400, 900);
  clearLearnBrowserSnaps();
  using _clearSnaps = { [Symbol.dispose]: () => clearLearnBrowserSnaps() };
  using _environment = installFakeEnvironment(THREADS, { acceptCommands: true });
  using _media = vi
    .spyOn(navigator.mediaDevices, "getDisplayMedia")
    .mockImplementation(async () => createSyntheticDisplayStream("monitor"));
  await using _app = await openTutorChat(BROWSER_SNAP_THREAD.id);

  await userEvent.click(page.getByRole("button", { name: "Attach files" }));
  const snapItem = page.getByRole("menuitem", { name: "Snap window" });
  await expect.element(snapItem).toBeVisible();
  await userEvent.click(snapItem);

  const threadRef = scopeThreadRef(ENVIRONMENT_ID, BROWSER_SNAP_THREAD.id);
  const images = () => useComposerDraftStore.getState().getComposerDraft(threadRef)?.images ?? [];
  await expect.element(page.getByRole("button", { name: "Remove window-snap.jpg" })).toBeVisible();
  expect(images()).toHaveLength(1);
  expect(images()[0]).toMatchObject({
    name: "window-snap.jpg",
    mimeType: "image/jpeg",
  });
  expect(images()[0]?.source).toBeUndefined();
  expect(sentMessages()).toHaveLength(0);

  await expect.element(page.getByRole("button", { name: "Nudge me" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Check this step" })).toBeVisible();
  const monitorWarning = page.getByText(
    "Full monitor captured. Remove the image before sending if anything private is visible.",
  );
  await expect.element(monitorWarning).toBeVisible();

  // Removing the snapped monitor image clears both the privacy note and the snap banner.
  await userEvent.click(page.getByRole("button", { name: "Remove window-snap.jpg" }));
  await expect.element(monitorWarning).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Check this step" }))
    .not.toBeInTheDocument();
});

it("keeps keyboard focus on the conversations toggle when the panel closes and opens", async () => {
  await page.viewport(1400, 900);
  using _environment = installFakeEnvironment(THREADS, { acceptCommands: true });
  await using _app = await openTutorChat(BROWSER_SNAP_HIDDEN_THREAD.id);
  const sidebar = page.getByTestId("learn-threads-sidebar");
  const hide = page.getByRole("button", { name: "Hide conversations" });
  hide.element().focus();
  await expect.element(hide).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(sidebar).not.toBeInTheDocument();
  const show = page.getByRole("button", { name: "Show conversations" });
  await expect.element(show).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(sidebar).toBeVisible();
  await expect.element(hide).toHaveFocus();

  // A learner whose focus was not on the toggle keeps it that way.
  hide.element().blur();
  useLearnStudioStore.getState().setTutorOpen(false);
  await expect.element(sidebar).not.toBeInTheDocument();
  await expect.element(show).toBeVisible();
  await expect.element(show).not.toHaveFocus();
});

it("hides Snap window in the desktop Electron shell and on insecure LAN HTTP", async () => {
  await page.viewport(1400, 900);
  using _environment = installFakeEnvironment(THREADS, { acceptCommands: true });

  // Insecure LAN HTTP: isSecureContext === false and mediaDevices undefined -> no menu, zero throws.
  const secureDesc = Object.getOwnPropertyDescriptor(globalThis, "isSecureContext");
  const ownMediaDesc = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
  Object.defineProperty(globalThis, "isSecureContext", { value: false, configurable: true });
  Object.defineProperty(navigator, "mediaDevices", { value: undefined, configurable: true });
  try {
    await using _app = await openTutorChat(BROWSER_SNAP_HIDDEN_THREAD.id);
    const attach = page.getByRole("button", { name: "Attach files" });
    await expect.element(attach).toBeVisible();
    await expect.element(attach).not.toHaveAttribute("aria-haspopup", "menu");
  } finally {
    if (secureDesc) Object.defineProperty(globalThis, "isSecureContext", secureDesc);
    if (ownMediaDesc) Object.defineProperty(navigator, "mediaDevices", ownMediaDesc);
    else Reflect.deleteProperty(navigator, "mediaDevices");
  }

  // Desktop Electron shell: once desktopBridge is present, remounting the tutor hides Snap window.
  const originalBridge = Reflect.get(window, "desktopBridge");
  try {
    await using _app = await openTutorChat(BROWSER_SNAP_HIDDEN_THREAD.id);
    const attach = page.getByRole("button", { name: "Attach files" });
    await expect.element(attach).toHaveAttribute("aria-haspopup", "menu");

    await userEvent.click(page.getByRole("button", { name: "Hide conversations" }));
    await expect.element(page.getByTestId("learn-threads-sidebar")).not.toBeInTheDocument();
    await expect.element(attach).not.toBeInTheDocument();
    Reflect.set(window, "desktopBridge", {
      // When off, the app's 3-second environment poll removes this test's environment.
      getLocalEnvironmentEnabled: () => true,
      getLocalEnvironmentBootstraps: () => [],
      getWindowZoomFactor: () => 1,
      getClientPlatform: () => "win32",
      onMenuAction: () => () => {},
      onQuitShortcut: () => () => {},
    });
    const reopen = page.getByRole("button", { name: "Show conversations" });
    await expect.element(reopen).toBeEnabled();
    reopen.element().focus();
    await expect.element(reopen).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByTestId("learn-threads-sidebar")).toBeVisible();
    await expect.element(attach).toBeVisible();
    await expect.element(attach).not.toHaveAttribute("aria-haspopup", "menu");
  } finally {
    if (originalBridge === undefined) Reflect.deleteProperty(window, "desktopBridge");
    else Reflect.set(window, "desktopBridge", originalBridge);
  }
});

it("leaves non-Learn composer attach buttons untouched without Snap window", async () => {
  const onOpenPicker = vi.fn();
  await using screen = await render(
    <SharedTooltipProvider>
      <ComposerAttachButton onOpenPicker={onOpenPicker} />
    </SharedTooltipProvider>,
  );
  const attach = screen.getByRole("button", { name: "Attach files" });
  await expect.element(attach).toBeVisible();
  await expect.element(attach).not.toHaveAttribute("aria-haspopup", "menu");
  await userEvent.click(attach);
  expect(onOpenPicker).toHaveBeenCalledTimes(1);
  expect(page.getByRole("menuitem", { name: "Snap window" }).elements()).toHaveLength(0);
});

it("shows tutor approval and helper question states on the generation page and library card, opens the helper chat in place, and restores focus on close", async () => {
  await page.viewport(1400, 900);
  const parentBase = threadWithHistory("course-writer", 1);
  const at = parentBase.items[0]!.updatedAt;
  const sessionId = ProviderSessionId.make("session-learn");
  const nodeId = NodeId.make("node-learn");
  const helperQuestionId = RuntimeRequestId.make("req-helper-q");

  const parentThread: FakeThread = {
    ...parentBase,
    title: "Course writer",
    runs: [{ ...parentBase.runs[0]!, status: "running", completedAt: null }],
  };
  const helperBase = threadWithHistory("course-helper", 1);
  const helperThread: FakeThread = {
    ...helperBase,
    title: "Chapter 1 helper",
    subagentOf: parentThread.id,
    runs: [{ ...helperBase.runs[0]!, status: "running", completedAt: null }],
    runtimeRequests: [
      {
        id: helperQuestionId,
        nodeId,
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "live", providerSessionId: sessionId },
        createdAt: at,
        resolvedAt: null,
      },
    ],
    items: [
      ...helperBase.items,
      {
        id: TurnItemId.make("helper-q-item"),
        threadId: helperBase.id,
        runId: helperBase.runs[0]!.id,
        nodeId,
        providerThreadId: null,
        providerTurnId: null,
        nativeItemRef: null,
        parentItemId: null,
        ordinal: 2,
        status: "running",
        title: null,
        startedAt: at,
        completedAt: null,
        updatedAt: at,
        type: "user_input_request",
        requestId: helperQuestionId,
        questions: [
          {
            id: "focus",
            header: "Focus",
            question: "Should examples use TypeScript?",
            required: true,
            options: [{ label: "Yes, TypeScript", value: "ts", description: "Typed examples" }],
          },
        ],
      },
    ],
  };

  using _environment = installFakeEnvironment([parentThread, helperThread], {
    acceptCommands: true,
  });
  const unmountShell = appAtomRegistry.mount(environmentShell.stateAtom(ENVIRONMENT_ID));
  using _shell = { [Symbol.dispose]: unmountShell };
  const now = "2026-12-01T00:00:00Z";
  const generatingDraft: LearnDraft = {
    id: "ts-course",
    revision: 1,
    phase: "generating",
    topic: "TypeScript basics",
    title: "TypeScript basics",
    createdAt: now,
    updatedAt: now,
    sources: [],
    linkedCourses: [],
    lastAttempt: {
      attemptId: "attempt-1",
      attemptNumber: 1,
      revision: 1,
      threadId: parentThread.id,
      commandId: CommandId.make("cmd-1"),
      startedAt: now,
    },
  };
  function Harness() {
    const library = useLearnLibrary(ENVIRONMENT_ID);
    const studio: typeof library = {
      ...library,
      drafts: [generatingDraft],
      live: new Map([[generatingDraft.id, generatingDraft]]),
      actions: {
        ...library.actions,
        getDraft: async () => ({ ok: true, data: generatingDraft }),
      },
    };
    return (
      <LearnLibraryContext value={studio}>
        <div className="flex h-screen flex-col">
          <CourseRows />
          <LearnPlanningView
            search={{ draft: generatingDraft.id }}
            environmentId={ENVIRONMENT_ID}
          />
        </div>
      </LearnLibraryContext>
    );
  }

  await using screen = await render(
    <AppAtomRegistryProvider>
      <Harness />
    </AppAtomRegistryProvider>,
    { router: `/learn/new?draft=${generatingDraft.id}` },
  );

  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Your tutor has a question" }))
    .toBeVisible();
  // Library draft folder also reflects the helper question state.
  await expect
    .element(screen.getByRole("button", { name: /^TypeScript basics/ }))
    .toMatchTextContent(/Your tutor has a question/);

  const answerButton = screen.getByRole("button", { name: "Answer question" });
  await expect.element(answerButton).toBeVisible();
  (answerButton.element() as HTMLElement).focus();
  await userEvent.click(answerButton);

  // Opens the helper chat itself with Back to creation activity and focuses the question.
  await expect
    .element(screen.getByRole("button", { name: "Back to creation activity" }))
    .toBeVisible();
  await expect.element(screen.getByText("Should examples use TypeScript?")).toBeVisible();
  await vi.waitFor(() => expect(document.activeElement?.textContent).toContain("Yes, TypeScript"));

  // Returning to creation activity stays in Learn and shows the helper question card.
  await userEvent.click(screen.getByRole("button", { name: "Back to creation activity" }));
  await expect
    .element(screen.getByRole("button", { name: "Back to creation activity" }))
    .not.toBeInTheDocument();
  await expect
    .element(
      screen
        .getByRole("region", { name: "Question from Chapter 1 helper" })
        .getByRole("button", { name: "Chapter 1 helper" }),
    )
    .toBeVisible();

  // Closing restores keyboard focus back to the trigger button.
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  await expect
    .element(screen.getByRole("heading", { level: 1, name: "Your tutor has a question" }))
    .toBeVisible();
  await vi.waitFor(() => expect(document.activeElement).toBe(answerButton.element()));

  // Paused with the question still waiting: the question leads, and the pause note stays.
  const pausedDraft: LearnDraft = {
    ...generatingDraft,
    phase: "drafting",
    lastAttempt: { ...generatingDraft.lastAttempt!, pausedAt: now },
  };
  await screen.rerender(
    <AppAtomRegistryProvider>
      <LearnCourseGeneration
        environmentId={ENVIRONMENT_ID}
        draft={pausedDraft}
        busy={false}
        onRetry={null}
        onChooseTutor={null}
        onStop={null}
        onReturn={() => {}}
        error={null}
      />
    </AppAtomRegistryProvider>,
  );
  await expect.element(screen.getByText("Your course plan is saved.")).toBeVisible();
  expect(screen.container.querySelector(".learn-panorama")?.getAttribute("data-status")).toBe(
    "question",
  );
});

it("drives staged chapter writing states over the real stream, preserves focus, fits 288px, and respects limited connections and legacy servers", async () => {
  const workspaceRoot = "/workspace/render";
  const courseUid = "course-uid-python";
  const at = DateTime.makeUnsafe("2026-12-28T10:00:00.000Z");
  const futureReset = "2099-07-01T15:40:00.000Z";

  const makeStagedTree = (overrides: Partial<LearnTreeSnapshot> = {}): LearnTreeSnapshot => ({
    courseId: "python-basics",
    courseUid,
    title: "Python Basics",
    workspaceRoot,
    courseDir: `${workspaceRoot}/course`,
    updatedAt: "2026-12-28T10:00:00.000Z",
    clusters: [
      { id: "variables", title: "Variables", color: "blue" },
      { id: "functions", title: "Functions", color: "amber" },
    ],
    nodes: [
      {
        slug: "vars-intro",
        title: "Variables Intro",
        childrenSlugs: ["fn-basics"],
        cluster: "variables",
        status: "owned",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
      {
        slug: "fn-basics",
        title: "Function Basics",
        childrenSlugs: ["fn-args"],
        cluster: "functions",
        readiness: "planned",
        status: "active",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
      {
        slug: "fn-args",
        title: "Arguments",
        childrenSlugs: [],
        cluster: "functions",
        readiness: "planned",
        status: "locked",
        hasCheck: true,
        isOverlaySplit: false,
        pendingProposalCount: 0,
        orphanedPatchCount: 0,
        hasPendingTwinRep: false,
      },
    ],
    ...overrides,
  });

  const makeTutorStub = (overrides: Partial<LearnTutorController> = {}): LearnTutorController =>
    ({
      canUseTutor: true,
      canStartTutorElsewhere: true,
      busy: false,
      error: null,
      clearError: vi.fn(),
      activeTutorThreadId: null,
      recentProjectThreads: [],
      isLiveThread: () => false,
      selectTutorThread: vi.fn(),
      startNewTutorThread: vi.fn(async () => null),
      startFreshTutorThread: vi.fn(async () => null),
      startTutorThreadIn: vi.fn(async () => null),
      sendToTutor: vi.fn(async () => null),
      ...overrides,
    }) as LearnTutorController;

  const writerBase = threadWithHistory("writer-fn", 1);
  const runningWriter: FakeThread = {
    ...writerBase,
    title: "Write chapter: Functions",
    runs: [{ ...writerBase.runs[0]!, status: "running", completedAt: null }],
  };
  const record: LearnChapterWriting = {
    stage: "continue:fn-basics,fn-args",
    slugs: ["fn-basics", "fn-args"],
    clusterTitle: "Functions",
    threadId: runningWriter.id,
    startedBy: "learner",
    startedAt: "2026-12-28T10:00:00.000Z",
  };

  function DetailsHarness({
    tree,
    tutor,
    onCourseChanged,
    onOpenActivity,
  }: {
    tree: LearnTreeSnapshot;
    tutor: LearnTutorController;
    onCourseChanged?: () => void;
    onOpenActivity?: (target: LearnActivityTarget) => void;
  }) {
    const writing = useLearnCourseWriting({
      environmentId: ENVIRONMENT_ID,
      projectId: PROJECT_ID,
      tree,
      tutor,
      onCourseChanged,
      onOpenActivity,
    });
    return (
      <div style={{ width: 288 }} data-testid="details-288">
        {writing ? <LearnCourseWritingStatus writing={writing} /> : null}
      </div>
    );
  }

  // 1. Server-backed chapter writer lifecycle over the real stream + focus + 288px + all states.
  {
    const writeCalls: unknown[] = [];
    const stopCalls: unknown[] = [];
    const onOpenActivity = vi.fn();
    const onCourseChanged = vi.fn();

    using _env = installFakeEnvironment([], {
      acceptCommands: true,
      capabilities: { learnChapterWriter: true },
    });
    using _start = answerRpc(WS_METHODS.learnWriteNextChapter, (input) => {
      writeCalls.push(input);
      publishFakeThreads([runningWriter]);
      pushLearnWritingEvent({
        _tag: "Upsert",
        course: { courseUid, workspaceRoot, writing: record },
      });
      return Effect.succeed({ _tag: "Started", writing: record });
    });
    using _stop = answerRpc(WS_METHODS.learnStopChapter, (input) => {
      stopCalls.push(input);
      const stopped: LearnChapterWriting = {
        ...record,
        closedAt: "2026-12-28T10:02:00.000Z",
        ended: { at: "2026-12-28T10:02:00.000Z", outcome: "stopped" },
      };
      publishFakeThreads([{ ...runningWriter, status: "interrupted" }]);
      pushLearnWritingEvent({
        _tag: "Upsert",
        course: { courseUid, workspaceRoot, writing: stopped },
      });
      return Effect.succeed({ writing: stopped });
    });
    const unmountShell = appAtomRegistry.mount(environmentShell.stateAtom(ENVIRONMENT_ID));
    using _shell = { [Symbol.dispose]: unmountShell };

    const tutor = makeTutorStub();
    const tree = makeStagedTree();
    await using screen = await render(
      <AppAtomRegistryProvider>
        <DetailsHarness
          tree={tree}
          tutor={tutor}
          onCourseChanged={onCourseChanged}
          onOpenActivity={onOpenActivity}
        />
      </AppAtomRegistryProvider>,
    );

    const card = screen.getByTestId("details-288").element() as HTMLElement;
    const status = screen.getByTestId("learn-course-writing");
    await expect.element(status).toMatchTextContent(/Next chapter · Functions/);
    expect(card.scrollWidth).toBeLessThanOrEqual(288);

    const live = status.element().querySelector('[role="status"]')!;
    expect(live).not.toBeNull();
    expect(live.querySelector("button")).toBeNull();
    expect(live.textContent).toBe("");

    // Write now -> Writing Functions… without opening chat; focus stays on View activity.
    const writeBtn = status.getByRole("button", { name: "Write chapter Functions" });
    (writeBtn.element() as HTMLElement).focus();
    await userEvent.click(writeBtn);
    await expect.poll(() => writeCalls.length).toBe(1);
    expect(writeCalls[0]).toEqual({
      workspaceRoot,
      courseUid,
      stage: "continue:fn-basics,fn-args",
    });
    expect(tutor.sendToTutor).not.toHaveBeenCalled();
    await expect.element(status).toMatchTextContent(/Writing Functions…/);
    expect(live.textContent).toBe("Writing Functions…");
    const viewBtn = status.getByRole("button", { name: "View creation activity for Functions" });
    await expect.poll(() => document.activeElement).toBe(viewBtn.element());
    expect(card.scrollWidth).toBeLessThanOrEqual(288);

    // Stop -> Writing Functions stopped.; focus moves to replacement Try again button.
    const stopBtn = status.getByRole("button", { name: "Stop writing Functions" });
    (stopBtn.element() as HTMLElement).focus();
    await userEvent.click(stopBtn);
    await expect.poll(() => stopCalls.length).toBe(1);
    await expect.element(status).toMatchTextContent(/Writing Functions stopped\./);
    expect(live.textContent).toBe("Writing Functions stopped.");
    const retryBtn = status.getByRole("button", { name: "Try writing Functions again" });
    await expect.poll(() => document.activeElement).toBe(retryBtn.element());

    // Approval needed on root thread -> Review request
    const approvalReqId = RuntimeRequestId.make("req-approval-1");
    publishFakeThreads([
      {
        ...runningWriter,
        runtimeRequests: [
          {
            id: approvalReqId,
            nodeId: NodeId.make("node-a"),
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "command",
            status: "pending",
            responseCapability: {
              type: "live",
              providerSessionId: ProviderSessionId.make("sess-a"),
            },
            createdAt: at,
            resolvedAt: null,
          },
        ],
      },
    ]);
    pushLearnWritingEvent({
      _tag: "Upsert",
      course: { courseUid, workspaceRoot, writing: record },
    });
    await expect.element(status).toMatchTextContent(/Functions needs your OK\./);
    await userEvent.click(status.getByRole("button", { name: "Review request for Functions" }));
    expect(onOpenActivity).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: record.threadId, focusRequest: "approval" }),
    );

    // Question from a helper thread -> Answer question
    const helperBase = threadWithHistory("writer-fn-helper", 1);
    const helperThread: FakeThread = {
      ...helperBase,
      title: "Functions helper",
      subagentOf: runningWriter.id,
      runs: [{ ...helperBase.runs[0]!, status: "running", completedAt: null }],
      runtimeRequests: [
        {
          id: RuntimeRequestId.make("req-q-1"),
          nodeId: NodeId.make("node-q"),
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: {
            type: "live",
            providerSessionId: ProviderSessionId.make("sess-q"),
          },
          createdAt: at,
          resolvedAt: null,
        },
      ],
    };
    publishFakeThreads([runningWriter, helperThread]);
    await expect.element(status).toMatchTextContent(/Your tutor has a question about Functions\./);
    await userEvent.click(status.getByRole("button", { name: "Answer question about Functions" }));
    expect(onOpenActivity).toHaveBeenLastCalledWith({
      threadId: record.threadId,
      initialThreadRef: scopeThreadRef(ENVIRONMENT_ID, helperThread.id),
      focusRequest: "user_input",
    });

    // Paused with future reset -> Resume at reset -> Resume planned -> Cancel auto-resume
    const pausedThread: FakeThread = {
      ...runningWriter,
      runs: [{ ...writerBase.runs[0]!, status: "failed" }],
      lastError: "Rate limit",
      lastErrorClass: "usage_limit",
      usageLimitResetAt: futureReset,
    };
    publishFakeThreads([pausedThread]);
    await expect.element(status).toMatchTextContent(/Functions paused\. Limit resets/);
    await userEvent.click(
      status.getByRole("button", { name: "Resume writing Functions at reset" }),
    );
    await expect
      .poll(() =>
        dispatchedCommands().some(
          (command) =>
            command.type === "thread.metadata.update" &&
            command.threadId === runningWriter.id &&
            command.limitRecovery?.autoResume === true,
        ),
      )
      .toBe(true);

    publishFakeThreads([
      {
        ...pausedThread,
        limitRecovery: {
          runId: writerBase.runs[0]!.id,
          resetAt: futureReset,
          autoResume: true,
        },
      },
    ]);
    await expect.element(status).toMatchTextContent(/Functions resumes/);
    await userEvent.click(status.getByRole("button", { name: "Cancel auto-resume for Functions" }));
    await expect
      .poll(() =>
        dispatchedCommands().some(
          (command) =>
            command.type === "thread.metadata.update" &&
            command.threadId === runningWriter.id &&
            command.limitRecovery?.autoResume === false,
        ),
      )
      .toBe(true);

    // Paused without reset time -> Resume now
    publishFakeThreads([{ ...pausedThread, usageLimitResetAt: null, limitRecovery: null }]);
    await expect.element(status).toMatchTextContent(/Functions paused\./);
    await userEvent.click(status.getByRole("button", { name: "Resume writing Functions now" }));
    await expect
      .poll(() =>
        dispatchedCommands().some(
          (command) =>
            command.type === "message.dispatch" &&
            command.threadId === runningWriter.id &&
            command.manualContinuationOfRunId === writerBase.runs[0]!.id,
        ),
      )
      .toBe(true);

    // Unfinished (1 of 2 lessons ready) & Failed
    pushLearnWritingEvent({
      _tag: "Upsert",
      course: {
        courseUid,
        workspaceRoot,
        writing: {
          ...record,
          ended: { at: "2026-12-28T10:05:00.000Z", outcome: "unfinished" },
        },
      },
    });
    await screen.rerender(
      <AppAtomRegistryProvider>
        <DetailsHarness
          tree={makeStagedTree({
            nodes: tree.nodes.map((node) =>
              node.slug === "fn-basics" ? { ...node, readiness: undefined } : node,
            ),
          })}
          tutor={tutor}
          onCourseChanged={onCourseChanged}
          onOpenActivity={onOpenActivity}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(status)
      .toMatchTextContent(/Functions isn't finished\. 1 of 2 lessons are ready\./);

    pushLearnWritingEvent({
      _tag: "Upsert",
      course: {
        courseUid,
        workspaceRoot,
        writing: {
          ...record,
          ended: { at: "2026-12-28T10:06:00.000Z", outcome: "failed" },
        },
      },
    });
    await expect.element(status).toMatchTextContent(/Writing Functions failed\./);

    // Reopen -> Removed + all lessons ready -> "Functions is ready."
    publishFakeThreads([runningWriter]);
    pushLearnWritingEvent({
      _tag: "Upsert",
      course: { courseUid, workspaceRoot, writing: record },
    });
    await expect.element(status).toMatchTextContent(/Writing Functions…/);
    pushLearnWritingEvent({ _tag: "Removed", courseUid, workspaceRoot });
    await screen.rerender(
      <AppAtomRegistryProvider>
        <DetailsHarness
          tree={makeStagedTree({
            updatedAt: "2026-12-28T10:10:00.000Z",
            nodes: tree.nodes.map((node) => ({ ...node, readiness: undefined })),
          })}
          tutor={tutor}
          onCourseChanged={onCourseChanged}
          onOpenActivity={onOpenActivity}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(status).toMatchTextContent(/Functions is ready\./);
    expect(status.element().querySelectorAll("button")).toHaveLength(0);

    // Tutor working in course vs Repair on fresh courses
    const otherTutor = threadWithHistory("other-tutor", 1);
    publishFakeThreads([
      {
        ...otherTutor,
        runs: [{ ...otherTutor.runs[0]!, status: "running", completedAt: null }],
      },
    ]);
    await screen.rerender(
      <AppAtomRegistryProvider>
        <DetailsHarness
          tree={makeStagedTree({ courseId: "busy-course", courseUid: "busy-uid" })}
          tutor={tutor}
          onOpenActivity={onOpenActivity}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(status).toMatchTextContent(/Your tutor is working in this course\./);
    await expect
      .element(status.getByRole("button", { name: "Write chapter Functions" }))
      .toBeDisabled();

    publishFakeThreads([]);
    await screen.rerender(
      <AppAtomRegistryProvider>
        <DetailsHarness
          tree={makeStagedTree({
            courseId: "repair-course",
            courseUid: "repair-uid",
            nodes: tree.nodes.map((node) =>
              node.slug === "fn-basics" || node.slug === "fn-args"
                ? { ...node, readiness: "needs-repair" }
                : node,
            ),
          })}
          tutor={tutor}
          onOpenActivity={onOpenActivity}
        />
      </AppAtomRegistryProvider>,
    );
    await expect.element(status).toMatchTextContent(/2 lessons need repair\./);
    await expect.element(status.getByRole("button", { name: "Repair 2 lessons" })).toBeEnabled();
  }

  // 2. Limited connection: shows state line without buttons in LearnStagedBuildBar.
  {
    using _env = installFakeEnvironment([runningWriter], {
      capabilities: { learnChapterWriter: true },
      scopes: [AuthOrchestrationReadScope],
      learnWritingInitial: [
        { _tag: "Snapshot", courses: [{ courseUid, workspaceRoot, writing: record }] },
      ],
    });
    appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
    const unmountShell = appAtomRegistry.mount(environmentShell.stateAtom(ENVIRONMENT_ID));
    using _shell = {
      [Symbol.dispose]: () => {
        unmountShell();
        appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
      },
    };

    await using screen = await render(
      <AppAtomRegistryProvider>
        <LearnStagedBuildBar
          environmentId={ENVIRONMENT_ID}
          projectId={PROJECT_ID}
          tree={makeStagedTree()}
          tutor={makeTutorStub({ canUseTutor: false })}
        />
      </AppAtomRegistryProvider>,
    );
    const status = screen.getByTestId("learn-course-writing");
    await expect.element(status).toMatchTextContent(/Writing Functions…/);
    await expect.poll(() => status.element().querySelectorAll("button").length).toBe(0);
  }

  // 3. Older server without `learnChapterWriter`: falls back to legacy client turn sending.
  {
    using _env = installFakeEnvironment([], { acceptCommands: true });
    const unmountShell = appAtomRegistry.mount(environmentShell.stateAtom(ENVIRONMENT_ID));
    using _shell = { [Symbol.dispose]: unmountShell };
    const sendToTutor = vi.fn(async () => ThreadId.make("legacy-writer"));
    const onStageSent = vi.fn();

    await using screen = await render(
      <AppAtomRegistryProvider>
        <LearnStagedBuildBar
          environmentId={ENVIRONMENT_ID}
          projectId={PROJECT_ID}
          tree={makeStagedTree()}
          tutor={makeTutorStub({ sendToTutor })}
          onStageSent={onStageSent}
        />
      </AppAtomRegistryProvider>,
    );
    const status = screen.getByTestId("learn-course-writing");
    await expect.element(status).toMatchTextContent(/Next chapter · Functions/);
    await userEvent.click(status.getByRole("button", { name: "Write chapter Functions" }));
    await expect.poll(() => sendToTutor.mock.calls.length).toBe(1);
    expect(onStageSent).toHaveBeenCalledTimes(1);
  }

  // 4. LearnCoursePanel single placement (Project on map vs above lesson in lesson),
  //    LearnThreadsSidebar chapter naming, and Library course tags behind missing/results issues.
  {
    const oldInitial = {
      ...threadWithHistory("initial-course-1", 1),
      title: "Create a Heurel course on: Python",
    };
    const stoppedChapter: FakeThread = {
      ...threadWithHistory("writer-fn-stopped", 1),
      title: "Write chapter: Functions",
      status: "interrupted",
    };
    const pausedBookThread: FakeThread = {
      ...threadWithHistory("writer-paused-book", 1),
      title: "Write chapter: Loops",
      lastError: "Usage limit",
      lastErrorClass: "usage_limit",
    };
    const approvalBookThread: FakeThread = {
      ...threadWithHistory("writer-approval-book", 1),
      title: "Write chapter: Classes",
      runtimeRequests: [
        {
          id: RuntimeRequestId.make("req-book-ok"),
          nodeId: NodeId.make("node-book-ok"),
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "command",
          status: "pending",
          responseCapability: {
            type: "live",
            providerSessionId: ProviderSessionId.make("sess-book-ok"),
          },
          createdAt: at,
          resolvedAt: null,
        },
      ],
    };

    const baseCourse: LearnLibraryCourse = {
      courseUid: "c-base",
      courseId: "c-base",
      courseIdSource: "authored",
      title: "Base",
      workspaceRoot: "/study/base",
      edition: 1,
      status: "active",
      progress: { mastered: 1, total: 4 },
      authoringThreadIds: [],
    };
    const taggedCourses: LearnLibraryCourse[] = [
      {
        ...baseCourse,
        courseUid: "c-paused",
        title: "Limit Course",
        workspaceRoot: "/study/paused",
        writing: { ...record, threadId: pausedBookThread.id },
      },
      {
        ...baseCourse,
        courseUid: "c-ok",
        title: "Approval Course",
        workspaceRoot: "/study/ok",
        writing: { ...record, threadId: approvalBookThread.id },
      },
      {
        ...baseCourse,
        courseUid: "c-unfinished",
        title: "Unfinished Course",
        workspaceRoot: "/study/unfinished",
        writing: {
          ...record,
          threadId: stoppedChapter.id,
          ended: { at: "2026-12-28T10:05:00.000Z", outcome: "unfinished" },
        },
      },
      {
        ...baseCourse,
        courseUid: "c-missing",
        title: "Missing Course",
        workspaceRoot: "/study/missing",
        issue: "missing_folder",
        writing: { ...record, threadId: pausedBookThread.id },
      },
      {
        ...baseCourse,
        courseUid: "c-results",
        title: "Results Issue Course",
        workspaceRoot: "/study/results",
        resultsIssue: "other-results",
        writing: { ...record, threadId: approvalBookThread.id },
      },
    ];

    using _env = installFakeEnvironment(
      [oldInitial, stoppedChapter, pausedBookThread, approvalBookThread],
      {
        capabilities: { learnChapterWriter: true },
        learnWritingInitial: [
          {
            _tag: "Snapshot",
            courses: taggedCourses.flatMap((course) =>
              course.writing
                ? [
                    {
                      courseUid: course.courseUid,
                      workspaceRoot: course.workspaceRoot,
                      writing: course.writing,
                    },
                  ]
                : [],
            ),
          },
        ],
      },
    );
    const unmountShell = appAtomRegistry.mount(environmentShell.stateAtom(ENVIRONMENT_ID));
    using _shell = { [Symbol.dispose]: unmountShell };

    const tree = makeStagedTree();
    const tutor = makeTutorStub();
    const doc = {
      courseId: tree.courseId,
      slug: "vars-intro",
      title: "Variables Intro",
      status: "active",
      hasCheck: false,
      zoomContent: { material: "Hello", sheet: "Sheet", cue: "Cue" },
      hintLevel: 0,
      pendingPatches: [],
      orphanedPatches: [],
      disputes: [],
      evidence: [],
      mistakes: [],
    } as unknown as LearnNodeDocument;
    const materials = {
      environmentId: ENVIRONMENT_ID,
      courseUid,
      list: { materials: [], removed: [] },
      hasMaterial: false,
      works: new Map(),
      canEdit: false,
      open: false,
      focus: null,
      dialogOpen: false,
      dialogFile: null,
      closeDialog: vi.fn(),
      addFile: vi.fn(),
      addCourse: vi.fn(),
      addPage: vi.fn(),
      remove: vi.fn(),
      allow: vi.fn(),
      refreshPage: vi.fn(),
      stopWork: vi.fn(),
      openMaterial: vi.fn(),
      setDialogOpen: vi.fn(),
    } as unknown as CourseMaterials;

    const stoppedWriting: LearnChapterWriting = {
      ...record,
      threadId: stoppedChapter.id,
      ended: { at: "2026-12-28T10:02:00.000Z", outcome: "stopped" },
    };

    function SurfaceHarness({ lessonOpen }: { lessonOpen: boolean }) {
      const writing = useLearnCourseWriting({
        environmentId: ENVIRONMENT_ID,
        projectId: PROJECT_ID,
        tree,
        tutor,
      });
      const studio = useLearnLibrary(ENVIRONMENT_ID);
      return (
        <SidebarProvider>
          <LearnLibraryContext
            value={{
              ...studio,
              library: { courses: taggedCourses, drafts: [] },
              groups: groupCourses(taggedCourses),
            }}
          >
            <div className="flex flex-col gap-4">
              <div className="relative h-96">
                <LearnCoursePanel
                  materials={materials}

                  tree={tree}
                  selected={tree.nodes[0]!}
                  nodeDoc={doc}
                  lessonOpen={lessonOpen}
                  onAskTutorAboutNode={undefined}
                  canRecordReview={false}
                  canResolveMistake={false}
                  busyId={null}
                  onSelectNode={vi.fn()}
                  onOpenLesson={vi.fn()}
                  onRecordReview={vi.fn()}
                  onResolveMistake={vi.fn()}
                  savedRouteName={null}
                  onExploreSidePath={vi.fn()}
                  routeSlugs={["vars-intro"]}
                  courseWriting={writing}
                />
              </div>
              <LearnThreadsSidebar
                environmentId={ENVIRONMENT_ID}
                projectId={PROJECT_ID}
                files={[]}
                file={null}
                tutor={tutor}
                authoringThreadIds={[oldInitial.id, stoppedChapter.id]}
                writing={stoppedWriting}
                view="list"
                onViewChange={vi.fn()}
                onTutorTurnSettled={vi.fn()}
                readLearnContext={undefined}
                readSessionHandoff={() => null}
                mode="inline"
                maximized={false}
                layoutControls={null}
              />
              <LearnLibraryContext
                value={{
                  ...studio,
                  library: { courses: taggedCourses, drafts: [] },
                  groups: groupCourses(taggedCourses),
                }}
              >
                <CourseRows />
              </LearnLibraryContext>
            </div>
          </LearnLibraryContext>
        </SidebarProvider>
      );
    }

    await using screen = await render(
      <AppAtomRegistryProvider>
        <SurfaceHarness lessonOpen={false} />
      </AppAtomRegistryProvider>,
    );

    const details = screen.getByTestId("learn-course-details");
    expect(details.getByTestId("learn-course-writing").elements()).toHaveLength(1);
    // Library book tags
    await expect
      .element(screen.getByRole("button", { name: /^Limit Course/ }))
      .toMatchTextContent(/Paused/);
    await expect
      .element(screen.getByRole("button", { name: /^Approval Course/ }))
      .toMatchTextContent(/Needs your OK/);
    await expect
      .element(screen.getByRole("button", { name: /^Unfinished Course/ }))
      .toMatchTextContent(/Not finished/);
    expect(
      screen.getByRole("button", { name: /^Missing Course/ }).element().textContent,
    ).not.toMatch(/Paused/);
    expect(
      screen.getByRole("button", { name: /^Results Issue Course/ }).element().textContent,
    ).not.toMatch(/Needs your OK/);

    // Removing a course from the live writing stream clears its book tag even while cached course.writing remains.
    pushLearnWritingEvent({
      _tag: "Removed",
      courseUid: "c-paused",
      workspaceRoot: "/study/paused",
    });
    await expect
      .element(screen.getByRole("button", { name: /^Limit Course/ }))
      .not.toMatchTextContent(/Paused/);

    // Creation activity sidebar labels
    await userEvent.click(screen.getByText("Creation activity"));
    await expect
      .element(screen.getByRole("button", { name: "View creation activity · 1" }))
      .toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Functions · Stopped" })).toBeVisible();

    // In a lesson: status line moves above Node section, never twice.
    await screen.rerender(
      <AppAtomRegistryProvider>
        <SurfaceHarness lessonOpen />
      </AppAtomRegistryProvider>,
    );
    expect(details.getByTestId("learn-course-writing").elements()).toHaveLength(1);
    const writingSection = details.getByRole("region", { name: "Chapter writing" }).element();
    const nodeSection = details.getByRole("region", { name: "Node" }).element();
    expect(
      Boolean(
        writingSection.compareDocumentPosition(nodeSection) & Node.DOCUMENT_POSITION_FOLLOWING,
      ),
    ).toBe(true);
  }
});

it("shows all automatic next-chapter planned and server-waiting lines while keeping Write now available", async () => {
  const courseUid = "auto-write-lines-uid";
  const workspaceRoot = "/study/auto-lines";
  const baseNodes: ReadonlyArray<LearnTreeNodeSummary> = [
    {
      slug: "v1",
      title: "Variables 1",
      kind: "article",
      cluster: "vars",
      readiness: "ready",
      status: "active",
      hasCheck: false,
      childrenSlugs: [],
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
    {
      slug: "v2",
      title: "Variables 2",
      kind: "article",
      cluster: "vars",
      readiness: "ready",
      status: "active",
      hasCheck: false,
      childrenSlugs: [],
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
    {
      slug: "v3",
      title: "Variables Quiz",
      kind: "quiz",
      cluster: "vars",
      readiness: "ready",
      status: "active",
      hasCheck: true,
      hasQuiz: true,
      childrenSlugs: [],
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
    {
      slug: "v4",
      title: "Variables Lab",
      kind: "hands-on",
      cluster: "vars",
      readiness: "ready",
      status: "active",
      hasCheck: true,
      childrenSlugs: [],
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
    {
      slug: "f1",
      title: "Functions Intro",
      kind: "article",
      cluster: "fns",
      readiness: "planned",
      status: "locked",
      hasCheck: false,
      childrenSlugs: [],
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
    {
      slug: "f2",
      title: "Functions Quiz",
      kind: "quiz",
      cluster: "fns",
      readiness: "planned",
      status: "locked",
      hasCheck: true,
      hasQuiz: true,
      childrenSlugs: [],
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
    },
  ];
  const makeTree = (nodes: ReadonlyArray<LearnTreeNodeSummary>): LearnTreeSnapshot => ({
    courseId: "auto-lines",
    courseUid,
    title: "Auto Lines",
    workspaceRoot,
    courseDir: `${workspaceRoot}/course`,
    hasMaterial: false,
    updatedAt: "2026-12-28T10:00:00.000Z",
    clusters: [
      { id: "vars", title: "Variables", color: "blue" },
      { id: "fns", title: "Functions", color: "amber" },
    ],
    nodes,
    mistakes: [],
    journal: [],
  });

  const tutorStub = {
    threadId: null,
    busy: false,
    canUseTutor: true,
    sendToTutor: vi.fn(async () => null),
  } as unknown as LearnTutorController;

  // Switch OFF -> plain "Next chapter · Functions"
  {
    using _env = installFakeEnvironment([], {
      capabilities: { learnChapterWriter: true, learnAutoWriteNextChapter: true },
      settings: { autoWriteNextChapter: false },
    });
    appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
    const unmountShell = appAtomRegistry.mount(environmentShell.stateAtom(ENVIRONMENT_ID));
    using _shell = { [Symbol.dispose]: unmountShell };
    await using screen = await render(
      <AppAtomRegistryProvider>
        <LearnStagedBuildBar
          environmentId={ENVIRONMENT_ID}
          projectId={PROJECT_ID}
          tree={makeTree(baseNodes)}
          tutor={tutorStub}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByTestId("learn-course-writing"))
      .toMatchTextContent(/Next chapter · Functions/);
    await expect
      .element(screen.getByRole("button", { name: /Write chapter Functions/ }))
      .toBeEnabled();
  }

  // Switch ON: all 3 "half" lines, already-past-half promise-nothing fallback, and all 3 server-only autoWrite states
  {
    using _env = installFakeEnvironment([], {
      capabilities: { learnChapterWriter: true, learnAutoWriteNextChapter: true },
      settings: { autoWriteNextChapter: true },
      learnWritingInitial: [{ _tag: "Snapshot", courses: [] }],
    });
    appAtomRegistry.refresh(environmentSession.sessionStateAtom(ENVIRONMENT_ID));
    const unmountShell = appAtomRegistry.mount(environmentShell.stateAtom(ENVIRONMENT_ID));
    using _shell = { [Symbol.dispose]: unmountShell };

    // 1. Neither half nor quiz done
    await using screen = await render(
      <AppAtomRegistryProvider>
        <LearnStagedBuildBar
          environmentId={ENVIRONMENT_ID}
          projectId={PROJECT_ID}
          tree={makeTree(baseNodes)}
          tutor={tutorStub}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByTestId("learn-course-writing"))
      .toMatchTextContent(
        /Functions starts when you finish half of Variables, including a quiz or exercise\./,
      );
    await expect
      .element(screen.getByRole("button", { name: /Write chapter Functions/ }))
      .toBeEnabled();

    // 2. Quiz done, < half
    await screen.rerender(
      <AppAtomRegistryProvider>
        <LearnStagedBuildBar
          environmentId={ENVIRONMENT_ID}
          projectId={PROJECT_ID}
          tree={makeTree(
            baseNodes.map((node) =>
              node.slug === "v3" ? { ...node, status: "owned" as const } : node,
            ),
          )}
          tutor={tutorStub}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByTestId("learn-course-writing"))
      .toMatchTextContent(/Functions starts when you're halfway through Variables\./);

    // 3. Half done (2 articles read), no quiz/exercise done
    await screen.rerender(
      <AppAtomRegistryProvider>
        <LearnStagedBuildBar
          environmentId={ENVIRONMENT_ID}
          projectId={PROJECT_ID}
          tree={makeTree(
            baseNodes.map((node) =>
              node.slug === "v1" || node.slug === "v2"
                ? { ...node, readAt: "2026-12-28T10:00:00.000Z" }
                : node,
            ),
          )}
          tutor={tutorStub}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByTestId("learn-course-writing"))
      .toMatchTextContent(/Finish a quiz or exercise to start Functions automatically\./);

    // 4. Already past halfway with no server autoWrite waiting -> promises nothing (Case #47)
    const pastHalfTree = makeTree(
      baseNodes.map((node) =>
        node.slug === "v1"
          ? { ...node, readAt: "2026-12-28T10:00:00.000Z" }
          : node.slug === "v3"
            ? { ...node, status: "owned" as const }
            : node,
      ),
    );
    await screen.rerender(
      <AppAtomRegistryProvider>
        <LearnStagedBuildBar
          environmentId={ENVIRONMENT_ID}
          projectId={PROJECT_ID}
          tree={pastHalfTree}
          tutor={tutorStub}
        />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(screen.getByTestId("learn-course-writing"))
      .toMatchTextContent(/Next chapter · Functions/);

    // 5. Server autoWrite: "tutor-busy"
    pushLearnWritingEvent({
      _tag: "AutoWriteUpsert",
      course: { courseUid, workspaceRoot, autoWrite: "tutor-busy" },
    });
    await expect
      .element(screen.getByTestId("learn-course-writing"))
      .toMatchTextContent(/Functions will start when your tutor is free\./);

    // 6. Server autoWrite: "other-course"
    pushLearnWritingEvent({
      _tag: "AutoWriteUpsert",
      course: { courseUid, workspaceRoot, autoWrite: "other-course" },
    });
    await expect
      .element(screen.getByTestId("learn-course-writing"))
      .toMatchTextContent(/Functions will start after another course's chapter\./);
    await expect
      .element(screen.getByRole("button", { name: /Write chapter Functions/ }))
      .toBeEnabled();

    // 7. Server autoWrite: { limitUntil }
    pushLearnWritingEvent({
      _tag: "AutoWriteUpsert",
      course: {
        courseUid,
        workspaceRoot,
        autoWrite: { limitUntil: "2026-12-28T15:40:00.000Z" },
      },
    });
    await expect
      .element(screen.getByTestId("learn-course-writing"))
      .toMatchTextContent(/Functions waits until your limit resets/);
    await expect
      .element(screen.getByRole("button", { name: /Write chapter Functions/ }))
      .toBeEnabled();

    // AutoWriteRemoved returns to the plain planned line.
    pushLearnWritingEvent({
      _tag: "AutoWriteRemoved",
      courseUid,
      workspaceRoot,
    });
    await expect
      .element(screen.getByTestId("learn-course-writing"))
      .toMatchTextContent(/Next chapter · Functions/);
  }
});
