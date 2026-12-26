import { createMemoryHistory } from "@tanstack/react-router";
import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { ChatAttachmentId } from "@heurel/contracts/chatAttachment";
import { WS_METHODS } from "@heurel/contracts/rpc";
import type { LearnNodeDocument, LearnTreeSnapshot } from "@heurel/contracts/learn";
import { DEFAULT_CLIENT_SETTINGS } from "@heurel/contracts/settings";
import type * as Context from "effect/Context";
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
  answerRpc,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { LEARN_SNAP_PROMPTS, learnCaptureToComposerImage } from "./learnTutor.logic";
import { clearLearnBrowserSnaps } from "./learnWindowSnap";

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
