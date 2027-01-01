import { type CourseSourceReviewBridge, useLearnCourseMaterials } from "./useLearnCourseMaterials";
import { LearnCompareSources } from "./LearnCompareSources";
import { LearnFreshnessBanner, LearnFreshnessDialog, LearnUpdateCheck } from "./LearnFreshness";
import { type LearnFreshnessBridge, useLearnFreshness } from "./useLearnFreshness";
import { LearnSourceConflictsDialog } from "./LearnSourceConflictsDialog";
import { type SourceConflictsBridge, useLearnSourceConflicts } from "./useLearnSourceConflicts";
import { LearnCourseMaterials } from "./LearnCourseMaterials";
import {
  scopedProjectKey,
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@heurel/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { KnownComposerContextRecord } from "@heurel/contracts/composerContext";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type {
  LearnConnectedCourse,
  LearnCourseDepth,
  LearnDraft,
  LearnLessonNote,
  LearnLibraryCourse,
  LearnMaterial,
  LearnMaterialProblem,
  LearnNodeDocument,
  LearnNoteRecord,
  LearnPatchRecord,
  LearnFreshness,
  LearnSourceConflict,
  LearnSimplification,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { isMacPlatform } from "@heurel/shared/keybindings";
import { AuthTerminalOperateScope, AuthTerminalReadScope } from "@heurel/contracts/auth";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { installLearnOverlayBridge } from "../../../test/learnOverlayBridge";
import { act, render } from "../../../test/render";
import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import {
  __resetClientSettingsPersistenceForTests,
  updateClientSettings,
} from "../../hooks/useSettings";
import { useLearnStudioStore } from "../../learnStudioStore";
import { selectThreadTerminalUiState, useTerminalUiStateStore } from "../../terminalUiStateStore";
import { desktopLearnOverlay, readDesktopLearnOverlayState } from "../../lib/desktopLearnOverlay";
import type {
  LearnLibraryPermissions,
  LearnLibraryRpcClient,
  LearnStudioPermissions,
  LearnStudioRpcClient,
} from "../../rpc/learn";
import { HostImageUrlContext } from "../chat/hostImageUrl";
import type { SidebarEmbedding } from "../Sidebar";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { SidebarProvider } from "../ui/sidebar";
import { readLocalLearnQuickHelp, setLearnQuickHelp } from "./learnQuickHelpStore";
import { forgetLearnConnectedSession } from "./learnConnectedCourses.logic";
import { forgetLearnTrees } from "./learnKeptTrees";
import { forgetLearnMapCameras } from "./LearnSkillTreeCanvas";
import { learnChatFile, learnMaterialFile } from "./learnPane.logic";
import { learnShortcutLabel } from "./learnShortcuts";
import { LEARN_SNAP_PROMPTS } from "./learnTutor.logic";
import { clearLearnBrowserSnaps } from "./learnWindowSnap";

vi.mock(import("~/assets/assetUrls"), async (original) => {
  const actual = await original();
  const savedPage = async () =>
    "data:text/plain," + encodeURIComponent("![](http://192.168.1.1/x)");
  return {
    ...actual,
    useAssetUrlRefresh: (environmentId, resource) => {
      const refresh = actual.useAssetUrlRefresh(environmentId, resource);
      return resource?._tag === "learn-material" && resource.sourceId === "web-page"
        ? savedPage
        : refresh;
    },
  };
});

// Highlighting starts a worker pool. Keep the real preview's choice between raw text and Markdown.
vi.mock(import("../files/ReadOnlySourcePreview"), () => ({
  default: ({ text }: { text: string }) => <pre>{text}</pre>,
}));

const rpc = vi.hoisted(() => ({
  client: null as LearnStudioRpcClient | null,
  canRefresh: true,
  canConnectedCourses: false,
  canSimplify: false,
  canUseNotebook: false,
  canChangeMaterial: undefined as boolean | undefined,
  canUpdateConnectedCourse: undefined as boolean | undefined,
  libraryCourses: null as ReadonlyArray<LearnLibraryCourse> | null,
  materials: null as Partial<LearnLibraryRpcClient> | null,
  canUpdateRoutes: true,
  chapterWriterSupported: false,
  writingListeners: new Set<
    (state: import("@heurel/client-runtime/state/learn").LearnWritingState) => void
  >(),
  writingState: {
    courses: new Map(),
    autoWrite: new Map(),
  } as import("@heurel/client-runtime/state/learn").LearnWritingState,
  threadShells: new Map<
    string,
    import("@heurel/client-runtime/state/models").EnvironmentThreadShell
  >(),
}));
vi.mock(import("../../rpc/learn"), async (original) => {
  const actual = await original();
  const [{ Atom }, AsyncResult] = await Promise.all([
    import("effect/reactivity"),
    import("effect/reactivity/AsyncResult"),
  ]);
  return {
    ...actual,
    learnLibraryQuery: (input: Parameters<typeof actual.learnLibraryQuery>[0]) =>
      rpc.libraryCourses !== null
        ? (Atom.make(() =>
            AsyncResult.success({ courses: rpc.libraryCourses!, drafts: [] }),
          ) as unknown as ReturnType<typeof actual.learnLibraryQuery>)
        : actual.learnLibraryQuery(input),
    subscribeLearnWriting: ({ onChange }) => {
      rpc.writingListeners.add(onChange);
      onChange(rpc.writingState);
      return () => {
        rpc.writingListeners.delete(onChange);
      };
    },
    useLearnChapterWriter: (id) => {
      const real = actual.useLearnChapterWriter(id);
      if (!rpc.chapterWriterSupported) return real;
      return {
        ...real,
        supported: true,
        canOperate: true,
      };
    },
    useLearnLibraryRpcClient: (id) => ({
      ...actual.useLearnLibraryRpcClient(id),
      ...rpc.materials,
    }),
    useLearnRpcClient: () => rpc.client!,
    // Only the course material tests provide library writes.
    useLearnLibraryPermissions: (): LearnLibraryPermissions => ({
      canEnsureDraft: true,
      canUpdateDraft: false,
      canGenerateDraft: false,
      canStopGeneration: false,
      canPlanDraftWizard: false,
      canSetDraftArchived: false,
      canDeleteDraft: false,
      canSetCourseArchived: false,
      canRecordCourseOpened: false,
      canSeparateDuplicateCourse: false,
      canUpdateShelf: false,
      canChangeIdeas: false,
      canRenameCourse: false,
      canDeleteCourse: false,
      canRegenerateTitle: false,
      canChooseResults: false,
      canChangeMaterial: rpc.canChangeMaterial ?? !!rpc.materials,
      canUpdateConnectedCourse:
        rpc.canUpdateConnectedCourse ?? rpc.canChangeMaterial ?? !!rpc.materials,
    }),
    useLearnPermissions: (): LearnStudioPermissions => ({
      canProposePatch: true,
      canResolvePatch: true,
      canRequestHint: true,
      canStartTwinRep: true,
      canRunCheck: true,
      canVerifyObservation: true,
      canPreflight: true,
      canCompileCourse: true,
      canRecordWager: true,
      canDisputeEvidence: true,
      canSetDepth: true,
      canMarkRead: true,
      canUpdateRoutes: rpc.canUpdateRoutes,
      canUseNotes: true,
      canReadSimplifications: true,
      canSimplify: true,
      canSwitchSimplification: true,
      canRecordReview: true,
      canRecordMistake: true,
      canResolveMistake: true,
      canRecordExternalCheck: true,
      canAppendJournal: true,
      canRemoveJournalEntry: true,
      canTestOutCluster: true,
      canRedoCluster: true,
      canGetUnlockCheck: true,
      canUnlockByCheck: true,
      canGetPretest: true,
      canSubmitPretest: true,
      canDismissPretest: true,
      canStartCapstoneChallenge: true,
      canCancelCapstoneChallenge: true,
      canDismissEscalation: true,
      canChooseResults: true,
      canReviewPracticeSnapshot: true,
      canSuggestSourceChanges: true,
      canReadSourceConflicts: true,
      canCompareSources: true,
      canResolveSourceConflict: true,
      canReadFreshness: true,
      canCheckFreshness: true,
      canDismissFreshness: true,
    }),
  };
});
vi.mock(import("../../state/entities"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useQuietThreadShell: (ref) => {
      const real = actual.useQuietThreadShell(ref);
      return ref && rpc.threadShells.has(ref.threadId)
        ? (rpc.threadShells.get(ref.threadId) ?? null)
        : real;
    },
    useServerConfigs: () => {
      const configs = actual.useServerConfigs();
      return rpc.materials ||
        rpc.chapterWriterSupported ||
        rpc.canConnectedCourses ||
        rpc.canUseNotebook ||
        rpc.canSimplify
        ? (new Map([
            [
              ENVIRONMENT,
              {
                environment: {
                  label: "Study-PC",
                  capabilities: {
                    learnMaterials: Boolean(rpc.materials),
                    learnPages: Boolean(rpc.materials),
                    learnPageRefresh: rpc.canRefresh,
                    learnChapterWriter: rpc.chapterWriterSupported,
                    learnConnectedCourses: rpc.canConnectedCourses,
                    learnSimplify: rpc.canSimplify,
                    learnMarginNotes: rpc.canUseNotebook,
                    learnNotebook: rpc.canUseNotebook,
                    learnCourseFromNotes: rpc.canUseNotebook,
                  },
                },
              },
            ],
          ]) as unknown as typeof configs)
        : configs;
    },
  };
});
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make(() => ({
    availableEditors: [],
    shellRevealInFileManager: true,
    environment: { platform: { os: "linux" }, capabilities: {} },
  }));
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => config) as never },
  };
});
// Terminal grants only; every other scope reads the real, empty session.
const terminalScopes = vi.hoisted(() => ({ read: false, operate: false }));
vi.mock(import("../../state/session"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    useEnvironmentScope: (environmentId, scope) => {
      const real = actual.useEnvironmentScope(environmentId, scope);
      if (scope === AuthTerminalReadScope) return terminalScopes.read;
      if (scope === AuthTerminalOperateScope) return terminalScopes.operate;
      return real;
    },
  };
});
// The drawer itself needs a live thread and PTY; the chat's terminal tests cover it.
vi.mock(import("../chat/ChatTerminalDrawers"), () => ({
  ChatTerminalDrawers: ({
    activeThreadKey,
    activeTerminalOpen,
  }: {
    readonly activeThreadKey: string | null;
    readonly activeTerminalOpen: boolean;
  }) =>
    activeThreadKey !== null && activeTerminalOpen
      ? [
          <div
            key={activeThreadKey}
            data-testid="learn-terminal-drawer"
            data-thread={activeThreadKey}
          />,
        ]
      : [],
}));
vi.mock(import("../terminal/useThreadTerminalActions"), () => ({
  useThreadTerminalActions: () => ({
    canWrite: () => true,
    allocateTerminalId: () => "terminal-1",
    launchTerminal: ({ place }: { readonly place: (terminalId: string) => void }) => {
      place("terminal-1");
      return { terminalId: "terminal-1", result: new Promise<never>(() => {}) };
    },
    closeTerminalSession: () => {},
    writeToTerminal: async () => null,
  }),
}));
const tutor = vi.hoisted(() => ({
  canUseTutor: false,
  busy: false,
  activeTutorThreadId: null as ThreadId | null,
  reply: null as import("react").ReactNode,
  startNewTutorThread: async (): Promise<ThreadId | null> => null,
  selectTutorThread: (_threadId: ThreadId | null): void => {},
  sendToTutor: vi.fn(async (_request: unknown): Promise<ThreadId | null> => null),
  startTutorThreadIn: vi.fn(
    async (
      _target: { readonly projectId: ProjectId; readonly workspaceRoot: string },
      _request: {
        readonly prompt: string;
        readonly titleSeed: string;
        readonly learnContext?: KnownComposerContextRecord | null | undefined;
      },
    ): Promise<ThreadId | null> => null,
  ),
}));
const courseFolder = vi.hoisted(() => ({
  open: vi.fn(
    async (
      _environmentId: EnvironmentId,
      _name: string,
    ): Promise<{ readonly projectId: ProjectId; readonly workspaceRoot: string } | null> => null,
  ),
}));
vi.mock(import("./useLearnCourseFolder"), () => ({
  useLearnCourseFolder: () => courseFolder.open,
}));
// The tutor drives real threads; these tests cover the workspace around it.
vi.mock(import("./useLearnTutor"), async () => {
  const { useReducer } = await import("react");
  return {
    useLearnTutor: () => {
      // The real hook re-renders its owner when the tutor thread changes.
      const [, rerender] = useReducer((count: number) => count + 1, 0);
      return {
        canUseTutor: tutor.canUseTutor,
        activeTutorThreadId: tutor.activeTutorThreadId,
        recentProjectThreads: [],
        busy: tutor.busy,
        error: null,
        clearError: () => {},
        isLiveThread: () => true,
        selectTutorThread: (threadId: ThreadId | null) => {
          tutor.selectTutorThread(threadId);
          tutor.activeTutorThreadId = threadId;
          rerender();
        },
        startNewTutorThread: () => tutor.startNewTutorThread(),
        startFreshTutorThread: async () => null,
        sendToTutor: (request: unknown) => tutor.sendToTutor(request),
        canStartTutorElsewhere: tutor.canUseTutor,
        startTutorThreadIn: tutor.startTutorThreadIn,
      };
    },
    useLearnTutorRotationReason: () => null,
    readTutorExplicitModelSelection: () => undefined,
  };
});
const sidebarPicks = vi.hoisted(() => ({
  threadId: "picked",
  draftId: null as DraftId | null,
}));
// The thread list and chat room read real threads; Sidebar.browser.test.tsx covers the embedded list.
vi.mock(import("../Sidebar"), () => ({
  default: ({ embedded }: { readonly embedded?: SidebarEmbedding | null }) => (
    <div
      data-testid="embedded-thread-list"
      data-project={embedded ? scopedProjectKey(embedded.projectRef) : ""}
      data-active={embedded?.activeThreadRef?.threadId ?? ""}
      data-active-draft={embedded?.activeDraftId ?? ""}
    >
      <button
        type="button"
        onClick={() =>
          embedded?.onSelectThread({
            environmentId: embedded.projectRef.environmentId,
            threadId: ThreadId.make(sidebarPicks.threadId),
          })
        }
      >
        Pick thread
      </button>
      <button
        type="button"
        onClick={() => {
          if (sidebarPicks.draftId !== null) embedded?.onSelectDraft?.(sidebarPicks.draftId);
        }}
      >
        Pick draft
      </button>
      <button
        type="button"
        disabled={embedded?.newThreadDisabled ?? true}
        onClick={() => embedded?.onNewThread()}
      >
        Embedded new thread
      </button>
    </div>
  ),
}));
const chatRoomMounts = vi.hoisted(() => ({ count: 0 }));
// The real pane loads the whole chat view, which these tests leave alone.
vi.mock(import("./LearnTutorPane"), async () => {
  const [{ use, useState }, { LearnLookActionsContext }, { parseLearnLook }] = await Promise.all([
    import("react"),
    import("./LearnLookCard"),
    import("@heurel/shared/learnLook"),
  ]);
  // An exact, live rung-3 pointer: the strongest case for a beacon firing by itself.
  const look = parseLearnLook(
    JSON.stringify({ attachmentId: "snap-1", box: [0.1, 0.1, 0.2, 0.2], label: "Render", rung: 3 }),
  )!;
  const LookActionsProbe = () =>
    use(LearnLookActionsContext)?.({
      look,
      resolved: { box: look.box, precision: "exact" },
      imageSize: { width: 200, height: 100 },
      arrivedLive: true,
    }) ?? null;
  return {
    LearnTutorThread: ({
      threadRef,
      draftId,
    }: {
      readonly threadRef: ScopedThreadRef;
      readonly draftId?: DraftId | null;
    }) => {
      const [mount] = useState(() => ++chatRoomMounts.count);
      return (
        <div data-testid="learn-chat-room" data-draft={draftId ?? ""} data-mount={mount}>
          {threadRef.threadId}
          {tutor.reply}
          <LookActionsProbe />
        </div>
      );
    },
    useLearnTutorTurnSettled: () => {},
  };
});

import ChatMarkdown from "../ChatMarkdown";
import { LearnLibraryView } from "./LearnLibraryView";
import { LearnPlanningView } from "./LearnPlanningView";
import { LearnStudioSidebar } from "./LearnStudioNavigation";
import { groupCourses } from "./learnLibrary.logic";
import { LearnLibraryContext, useLearnLibrary } from "./useLearnLibrary";
import { forgetLearnUnsavedAnswers } from "./useLearnUnsavedAnswers";
import { parseLearnStudioSearch, type LearnView } from "./learnRouteSearch";
import { LearnWorkspaceView } from "./LearnWorkspaceView";

const ENVIRONMENT = EnvironmentId.make("learn-workspace");
const PROJECT = ProjectId.make("learn-project");
const MOD = isMacPlatform(navigator.platform) ? { metaKey: true } : { ctrlKey: true };

function makeTree(
  depth: LearnCourseDepth = "standard",
  extra: Partial<LearnTreeSnapshot> = {},
): LearnTreeSnapshot {
  return {
    courseId: "hard-surface",
    title: "Hard Surface Modeling",
    workspaceRoot: "/workspace/blender",
    courseDir: "/workspace/blender/course",
    depth,
    targetApp: "Blender",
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
        handsOn: true,
      },
    ],
    updatedAt: "2026-11-28T00:00:00.000Z",
    ...extra,
  };
}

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
  hintLevel: 0,
  hints: [],
  steps: [
    { id: "scale", title: "Apply scale", done: true },
    { id: "bevel", title: "Add a 3-segment Bevel", done: false },
  ],
  handsOn: true,
};

function makeRouteTree(): LearnTreeSnapshot {
  const summary = (
    slug: string,
    title: string,
    patch: Partial<LearnTreeSnapshot["nodes"][number]>,
  ): LearnTreeSnapshot["nodes"][number] => ({
    slug,
    title,
    childrenSlugs: [],
    status: "active",
    hasCheck: true,
    isOverlaySplit: false,
    pendingProposalCount: 0,
    orphanedPatchCount: 0,
    hasPendingTwinRep: false,
    ...patch,
  });
  return makeTree("standard", {
    nodes: [
      summary("basics", "Viewport Basics", { status: "owned" }),
      summary("bevel", "Bevel & Weighted Normals", { prerequisites: ["basics"] }),
      summary("boolean", "Clean Boolean Cutouts", {
        status: "locked",
        prerequisites: ["bevel"],
      }),
      summary("tips", "Quick Tips", { role: "side", prerequisites: ["basics"] }),
    ],
  });
}

const LOCKED_NODE: LearnNodeDocument = {
  ...NODE,
  slug: "boolean",
  title: "Clean Boolean Cutouts",
  status: "locked",
  prerequisites: ["bevel"],
};

function createClient(tree: LearnTreeSnapshot, node: LearnNodeDocument = NODE) {
  const ok = <T,>(data: T) => ({ ok: true as const, data });
  return {
    getTree: vi.fn(async () => ok(tree)),
    preflight: vi.fn(async () =>
      ok({
        ready: false,
        status: "missing_toolchain",
        runtime: "go",
        message: "Go runtime missing",
        guidance: "Install Go",
        fallbackAvailable: true,
      }),
    ),
    recordWager: vi.fn(),
    disputeEvidence: vi.fn(),
    readNode: vi.fn(async () => ok(node)),
    runCheck: vi.fn(async () => ok(NODE)),
    verifyObservation: vi.fn(async () => ok({ verdict: "inconclusive" as const })),
    setDepth: vi.fn(async ({ depth }: { readonly depth: LearnCourseDepth }) =>
      ok({ ...tree, depth }),
    ),
    recordExternalCheck: vi.fn(async () => ok(node)),
    recordReview: vi.fn(async () => ok(node)),
    resolveMistake: vi.fn(async () => ok(node)),
    markRead: vi.fn(async ({ nodeSlug }: { readonly nodeSlug: string }) =>
      ok({
        ...tree,
        nodes: tree.nodes.map((entry) =>
          entry.slug === nodeSlug ? { ...entry, readAt: "2026-11-28T00:00:00.000Z" } : entry,
        ),
      }),
    ),
    appendJournal: vi.fn(async () => ok(tree)),
    removeJournalEntry: vi.fn(async () => ok(tree)),
    testOutCluster: vi.fn(async () =>
      ok({ passed: true, testedOutSlugs: [], excludedSlugs: [], tree }),
    ),
    redoCluster: vi.fn(async () => ok(tree)),
    getUnlockCheck: vi.fn(async () =>
      ok({
        sampleRevision: "unlock-1",
        questions: [
          {
            nodeSlug: "bevel",
            nodeTitle: "Bevel & Weighted Normals",
            questionId: "q-1",
            kind: "single-choice",
            prompt: "What does bevel add?",
            options: ["Extra edge loops", "Camera blur"],
          },
        ],
      }),
    ),
    unlockByCheck: vi.fn(async () => ok(tree)),
    getPretest: vi.fn(async () =>
      ok({
        available: tree.pretestAvailable === true,
        sampleRevision: "sample-1",
        questions: [],
        eligibleNodeCount: 0,
        handsOnNodeCount: 0,
        ...(tree.pretest === undefined ? {} : { pretest: tree.pretest }),
      }),
    ),
    submitPretest: vi.fn(async () =>
      ok({
        score: 1,
        correctCount: 0,
        totalCount: 0,
        testedOutSlugs: [],
        handsOnSlugs: [],
        tree,
      }),
    ),
    dismissPretest: vi.fn(async () =>
      ok({
        ...tree,
        pretest: {
          status: "dismissed" as const,
          at: "2026-12-30T00:00:00.000Z",
          testedOutSlugs: [],
        },
      }),
    ),
    startCapstoneChallenge: vi.fn(async () => ok(tree)),
    dismissEscalation: vi.fn(async () => ok(node)),
    updateRoutes: vi.fn(async () => ok(tree)),
    reviewPracticeSnapshot: vi.fn(async () => ok({ hint: "Check your frame width." })),
  } as unknown as LearnStudioRpcClient & {
    readonly recordWager: ReturnType<typeof vi.fn>;
    readonly preflight: ReturnType<typeof vi.fn>;
    readonly getTree: ReturnType<typeof vi.fn>;
    readonly readNode: ReturnType<typeof vi.fn>;
    readonly runCheck: ReturnType<typeof vi.fn>;
    readonly verifyObservation: ReturnType<typeof vi.fn>;
    readonly setDepth: ReturnType<typeof vi.fn>;
    readonly recordExternalCheck: ReturnType<typeof vi.fn>;
    readonly recordReview: ReturnType<typeof vi.fn>;
    readonly resolveMistake: ReturnType<typeof vi.fn>;
    readonly markRead: ReturnType<typeof vi.fn>;
    readonly appendJournal: ReturnType<typeof vi.fn>;
    readonly removeJournalEntry: ReturnType<typeof vi.fn>;
    readonly testOutCluster: ReturnType<typeof vi.fn>;
    readonly redoCluster: ReturnType<typeof vi.fn>;
    readonly getUnlockCheck: ReturnType<typeof vi.fn>;
    readonly unlockByCheck: ReturnType<typeof vi.fn>;
    readonly getPretest: ReturnType<typeof vi.fn>;
    readonly submitPretest: ReturnType<typeof vi.fn>;
    readonly dismissPretest: ReturnType<typeof vi.fn>;
    readonly startCapstoneChallenge: ReturnType<typeof vi.fn>;
    readonly dismissEscalation: ReturnType<typeof vi.fn>;
    readonly updateRoutes: ReturnType<typeof vi.fn>;
  };
}

function Workspace({
  workspaceRoot = "/workspace/blender",
  projectId = null,
  initialNodeSlug = "bevel",
  initialView,
  followSelection = false,
  asyncSelection = false,
  background = false,
  onNodeChange,
}: {
  readonly workspaceRoot?: string | null;
  readonly projectId?: ProjectId | null;
  /** Null opens the page with no `node` in the URL. */
  readonly initialNodeSlug?: string | null;
  readonly initialView?: LearnView;
  /** Moves the URL's node with the selection, as the Learn route does. */
  readonly followSelection?: boolean;
  /** Commits `nodeSlug` asynchronously, matching TanStack Router's `navigate(...)`. */
  readonly asyncSelection?: boolean;
  readonly background?: boolean;
  readonly onNodeChange?: (slug: string) => void;
}) {
  const [nodeSlug, setNodeSlug] = useState(initialNodeSlug ?? undefined);
  const [view, setView] = useState(initialView);
  const library = useLearnLibrary(ENVIRONMENT);
  return (
    <SharedTooltipProvider>
      <LearnLibraryContext value={library}>
        <LearnWorkspaceView
          environmentId={ENVIRONMENT}
          workspaceRoot={workspaceRoot}
          projectId={projectId}
          background={background}
          courseId={undefined}
          nodeSlug={nodeSlug}
          {...(view ? { view, onViewChange: setView } : {})}
          onNodeChange={(slug, next) => {
            if (view) setView(next ?? view);
            onNodeChange?.(slug);
            if (followSelection) {
              if (asyncSelection) {
                void Promise.resolve().then(() => setNodeSlug(slug));
              } else {
                setNodeSlug(slug);
              }
            }
          }}
        />
      </LearnLibraryContext>
    </SharedTooltipProvider>
  );
}

/** The tab bar's New conversation button. */
function tabBarNewThread() {
  return document.querySelector<HTMLElement>(
    "[data-testid='learn-threads-sidebar'] [data-right-panel-tabbar] button[aria-label='New conversation']",
  );
}

function threadsCrumb() {
  return page
    .getByRole("navigation", { name: "Conversation breadcrumb" })
    .getByRole("button", { name: "Conversations" });
}

async function widenViewport(width = 1400, height = 900) {
  const initial = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, height);
  return { [Symbol.asyncDispose]: () => page.viewport(initial.width, initial.height) };
}

const INITIAL_DRAFT_STATE = useComposerDraftStore.getState();

async function reset(tree = makeTree(), node: LearnNodeDocument = NODE) {
  useLearnStudioStore.getState().reset();
  forgetLearnMapCameras();
  forgetLearnTrees();
  forgetLearnConnectedSession();
  rpc.canConnectedCourses = false;
  rpc.canSimplify = false;
  rpc.canUseNotebook = false;
  rpc.canChangeMaterial = undefined;
  rpc.canUpdateConnectedCourse = undefined;
  rpc.libraryCourses = null;
  rpc.materials = null;
  useComposerDraftStore.setState(INITIAL_DRAFT_STATE, true);
  tutor.canUseTutor = false;
  tutor.busy = false;
  terminalScopes.read = false;
  terminalScopes.operate = false;
  useTerminalUiStateStore.setState({ terminalUiStateByThreadKey: {} });
  tutor.activeTutorThreadId = null;
  tutor.reply = null;
  tutor.startNewTutorThread = async () => null;
  tutor.selectTutorThread = () => {};
  tutor.sendToTutor.mockClear();
  tutor.startTutorThreadIn.mockReset();
  courseFolder.open.mockReset();
  sidebarPicks.threadId = "picked";
  sidebarPicks.draftId = null;
  await desktopLearnOverlay.endHandsOn();
  const client = createClient(tree, node);
  rpc.client = client;
  rpc.canUpdateRoutes = true;
  return client;
}

function makeSpreadsheetTree(): LearnTreeSnapshot {
  const [base] = makeTree().nodes;
  return makeTree("standard", {
    courseId: "spreadsheet-financial-modeling",
    title: "Spreadsheet Financial Modeling",
    workspaceRoot: "/workspace/spreadsheet-modeling",
    courseDir: "/workspace/spreadsheet-modeling/course",
    targetApp: "Excel",
    nodes: [
      { ...base!, slug: "why-formulas-break", title: "Why Formulas Break" },
      {
        ...base!,
        slug: "absolute-refs",
        title: "Absolute References",
        prerequisites: ["why-formulas-break"],
      },
    ],
  });
}

/** Reads a node of `tree`, failing like the server for a slug the course doesn't have. */
function readSpreadsheetNode(tree: LearnTreeSnapshot) {
  return async ({ nodeSlug }: { readonly nodeSlug: string }) => {
    const summary = tree.nodes.find((node) => node.slug === nodeSlug);
    if (!summary) {
      return {
        ok: false as const,
        code: "not_found",
        message: `Course ${tree.courseId} has no node ${nodeSlug}.`,
      };
    }
    return {
      ok: true as const,
      data: { ...NODE, courseId: tree.courseId, slug: nodeSlug, title: summary.title },
    };
  };
}

function readNodeSlugs(client: { readonly readNode: ReturnType<typeof vi.fn> }) {
  return client.readNode.mock.calls.map(
    ([input]) => (input as { readonly nodeSlug: string }).nodeSlug,
  );
}

describe("course material", () => {
  const first = {
    kind: "file",
    sourceId: "first",
    number: 1,
    name: "Exposure",
    page: { site: "photos.test", type: "html", readAt: "2025-01-03T12:00:00Z" },
  } as const;
  const second = { ...first, sourceId: "second", name: "Lenses", number: 2 };
  const latest = { ...first, sourceId: "latest", name: "Exposure (2)", number: 5 };
  const tree = makeTree("standard", { courseUid: "modeling" });
  const ok = <T,>(data: T) => ({ ok: true as const, data });
  const problem = (materialProblem: LearnMaterialProblem) =>
    ({ ok: false, code: "unavailable", message: "failed", materialProblem }) as const;
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const menu = (name: string) => page.getByRole("menuitem", { name, exact: true });
  const check = async (name: string = first.name) => {
    await userEvent.click(button(`Actions for ${name}`));
    await userEvent.click(menu("Read again"));
  };

  function setup(
    materials: LearnMaterial[],
    canRefresh = true,
    sourceReview?: CourseSourceReviewBridge,
  ) {
    rpc.canRefresh = canRefresh;
    const actions = {
      listMaterials: vi.fn<LearnLibraryRpcClient["listMaterials"]>(async () =>
        ok({ materials: [...materials], removed: [] }),
      ),
      refreshMaterial: vi.fn<LearnLibraryRpcClient["refreshMaterial"]>(),
      addMaterial: vi.fn<LearnLibraryRpcClient["addMaterial"]>(),
      removeMaterial: vi.fn<LearnLibraryRpcClient["removeMaterial"]>(),
    };
    rpc.materials = actions;
    const openFile = vi.fn();
    function Details({ open }: { open: boolean }) {
      const state = useLearnCourseMaterials(ENVIRONMENT, tree, {
        open,
        show: () => {},
        openFile,
        onList: () => {},
        sourceReview,
      });
      return open ? <LearnCourseMaterials state={state} /> : null;
    }
    function Course({ open = true }: { open?: boolean }) {
      return (
        <SharedTooltipProvider>
          <div dir="rtl" className="w-80">
            <Details open={open} />
          </div>
        </SharedTooltipProvider>
      );
    }
    return {
      Course,
      openFile,
      ...actions,
      [Symbol.dispose]() {
        rpc.materials = null;
        rpc.canRefresh = true;
      },
    };
  }

  it("compares two sources and leaves the decision to the learner", async () => {
    const side = {
      kind: "material",
      origin: "page",
      site: "photos.test",
      claim: "It says so.",
    } as const;
    const conflict = {
      id: "conflict-1",
      courseId: tree.courseId,
      topic: "Shutter speed",
      summary: "They name another speed.",
      sideA: { ...side, refId: first.sourceId, label: first.name, quote: "Use 1/60 or faster." },
      sideB: {
        ...side,
        refId: "gone",
        label: "Old notes",
        quote: "Use 1/30 or faster.",
        sourceRemoved: true,
      },
      affectedLessonSlugs: [],
      resolution: "unresolved",
      createdAt: tree.updatedAt,
      updatedAt: tree.updatedAt,
    } as const satisfies LearnSourceConflict;
    let saved: LearnSourceConflict[] = [];
    const compare = vi.fn<SourceConflictsBridge["compare"]>(async () => {
      saved = [conflict];
      return ok({
        conflicts: [conflict],
        added: 1,
        cutTexts: [{ kind: "material" as const, refId: second.sourceId, label: "File 2" }],
      });
    });
    const resolve = vi.fn<SourceConflictsBridge["resolve"]>(async (_id, resolution) => {
      saved = [{ ...conflict, resolution }];
      return ok(saved[0]!);
    });
    const openSource = vi.fn();
    const askTutor = vi.fn();
    function Compare() {
      const conflicts = useLearnSourceConflicts(
        {
          courseKey: "modeling",
          modelLabel: "Codex (Luna)",
          canCompare: true,
          canResolve: true,
          hasLessons: true,
          list: async () => ok({ conflicts: saved }),
          compare,
          resolve,
          openLesson: () => {},
          askTutor,
        },
        "",
        undefined,
      );
      return (
        <div className="w-80">
          <LearnCompareSources conflicts={conflicts!} materials={[first, second]} />
          {conflicts!.isReviewing && (
            <LearnSourceConflictsDialog
              conflicts={conflicts!}
              materials={[first, second]}
              openSource={openSource}
            />
          )}
        </div>
      );
    }
    await using _screen = await render(<Compare />);
    await userEvent.click(button("Compare sources"));
    await expect.element(page.getByText(/Codex \(Luna\)/)).toBeVisible();
    expect(compare).not.toHaveBeenCalled();
    await userEvent.click(button("Compare"));
    expect(compare.mock.calls[0]![0]).toEqual({
      sourceIds: [first.sourceId, second.sourceId],
      includeLessons: false,
    });
    await expect.element(page.getByText(/only the beginning was compared: Lenses/)).toBeVisible();

    await userEvent.click(button("Review"));
    await expect.element(page.getByText(conflict.sideA.quote)).toBeVisible();
    await expect.element(page.getByText(conflict.sideB.quote)).toBeVisible();
    await expect.element(page.getByText("Source removed")).toBeVisible();
    await userEvent.click(button("Prefer A"));
    expect(resolve).toHaveBeenLastCalledWith(conflict.id, "prefer-a");
    await expect.element(page.getByText("Nothing left to decide.")).toBeVisible();

    await userEvent.click(button("Resolved: 1"));
    await userEvent.click(button("Decide again"));
    expect(resolve).toHaveBeenLastCalledWith(conflict.id, "unresolved");
    await expect.element(button("Keep both")).toBeVisible();
    await userEvent.click(button("Open source"));
    expect(openSource).toHaveBeenCalledWith(first);
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("checks for updates, shows what may be out of date, and puts it aside", async () => {
    let freshness: LearnFreshness = { isDismissed: false, flaggedLessons: [] };
    const answers = [
      { pages: 2, unreadablePages: 2, postponedPages: 0, comparedSources: 0 },
      { pages: 2, unreadablePages: 0, postponedPages: 1, comparedSources: 2 },
    ];
    const check = vi.fn<LearnFreshnessBridge["check"]>(async () => {
      const counts = answers.shift()!;
      if (counts.unreadablePages === 0) {
        freshness = {
          checkedAt: "2026-12-30T00:00:00.000Z",
          isDismissed: false,
          flaggedLessons: [
            { slug: "bevel", reason: "The shortcut changed.", sourceTitle: "Bevel manual" },
            { slug: "gone", reason: "A lesson that is not here any more." },
          ],
        };
      }
      return ok({ freshness, ...counts });
    });
    const openLesson = vi.fn();
    function Updates() {
      const state = useLearnFreshness({
        courseKey: "modeling",
        target: undefined,
        canCheck: true,
        canDismiss: true,
        lessonTitle: (slug) => (slug === "bevel" ? "Bevel edges" : undefined),
        openLesson,
        read: async () => ok(freshness),
        check,
        dismiss: async () => {
          freshness = { ...freshness, isDismissed: true };
          return ok(freshness);
        },
      })!;
      return (
        <div className="w-96">
          <LearnFreshnessBanner freshness={state} />
          <LearnUpdateCheck freshness={state} hasPages />
          {state.isReviewing && <LearnFreshnessDialog freshness={state} />}
        </div>
      );
    }
    await using _screen = await render(<Updates />);
    const banner = page.getByTestId("learn-freshness-banner");
    await userEvent.click(button("Check for updates now"));
    await expect.element(page.getByText("Pages that could not be read: 2")).toBeVisible();
    await expect.element(page.getByText("Nothing could be compared this time.")).toBeVisible();
    await expect.element(page.getByText("No lesson looks out of date.")).not.toBeInTheDocument();
    await expect.element(banner).not.toBeInTheDocument();

    await userEvent.click(button("Check for updates now"));
    await expect.element(banner.getByText("Lessons that may be out of date: 1")).toBeVisible();
    await expect.element(page.getByText("Changed pages left for the next check: 1")).toBeVisible();
    await userEvent.click(banner.getByRole("button", { name: "Review" }));
    await expect.element(page.getByText("The shortcut changed.")).toBeVisible();
    await expect.element(page.getByText("Changed source: Bevel manual")).toBeVisible();
    await userEvent.click(button("Open the lesson Bevel edges"));
    expect(openLesson).toHaveBeenCalledWith("bevel");

    await userEvent.click(banner.getByRole("button", { name: "Dismiss" }));
    await expect.element(banner).not.toBeInTheDocument();
    // Course details still lead back to them.
    await userEvent.click(button("Review"));
    await expect.element(page.getByRole("dialog").getByText("Bevel edges")).toBeVisible();
    await expect.element(button("Dismiss")).not.toBeInTheDocument();
  });

  it("offers to suggest changes from an added page, and reviews what comes back", async () => {
    const materials: LearnMaterial[] = [first];
    const patch = (id: string, op: LearnPatchRecord["op"]): LearnPatchRecord => ({
      id,
      courseId: tree.courseId,
      nodeSlug: "bevel",
      op,
      anchor: { text: "A bevel rounds an edge.", start: 0, end: 23, prefix: "", suffix: "" },
      status: "pending",
      summary: `Change ${id}`,
      sourceId: second.sourceId,
      createdAt: tree.updatedAt,
      updatedAt: tree.updatedAt,
    });
    const rewrite = patch("one", { op: "rewrite", replacement: "A bevel softens an edge." });
    const insert = patch("two", {
      op: "insert",
      position: "after",
      markdown: Array.from({ length: 12 }, (_, line) => `Line ${line + 1}`).join("\n\n"),
    });
    const suggest = vi.fn<CourseSourceReviewBridge["suggest"]>();
    const resolve = vi.fn<CourseSourceReviewBridge["resolve"]>(async () => ok(NODE));
    using client = setup(materials, true, {
      workspaceRoot: "/workspace/modeling",
      modelLabel: "Codex (Luna)",
      canResolve: true,
      lessonTitle: () => "Bevel",
      suggest,
      resolve,
      settle: async () => {},
    });
    client.addMaterial.mockImplementation(async () => {
      materials.push(second);
      return ok(second);
    });
    await using _screen = await render(<client.Course />);
    const addPage = async () => {
      await userEvent.click(button("Add"));
      await userEvent.click(menu("Web page..."));
      await userEvent.fill(page.getByRole("textbox"), "https://photos.test/lenses");
      await userEvent.click(button("Add page"));
    };
    await addPage();
    // Keeping it as a reference asks no model.
    await userEvent.click(button("Keep as reference"));
    await expect.element(button("Keep as reference")).not.toBeInTheDocument();
    expect(suggest).not.toHaveBeenCalled();

    const ask = async () => {
      await userEvent.click(button("Actions for Lenses"));
      await userEvent.click(menu("Suggest course changes…"));
      await expect.element(page.getByText(/to Codex \(Luna\)/)).toBeVisible();
      await userEvent.click(button("Suggest changes"));
    };
    suggest.mockImplementationOnce(() => new Promise(() => {}));
    await ask();
    await userEvent.click(button("Stop"));
    expect(suggest.mock.calls[0]?.[1].aborted).toBe(true);

    suggest.mockResolvedValueOnce(
      ok({ proposedPatches: [rewrite, insert], summary: "Adds a softer way to say it." }),
    );
    await ask();
    const dialog = page.getByRole("dialog", { name: "Suggested changes" });
    // Long text shows whole: the learner decides here, away from the lesson.
    await expect.element(dialog.getByText(/Line 12$/)).toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Accept", exact: true }).first());
    await userEvent.click(dialog.getByRole("button", { name: "Revert", exact: true }));
    await userEvent.click(dialog.getByRole("button", { name: "Discard", exact: true }));
    await expect.element(dialog.getByText("Reverted")).toBeVisible();
    await expect.element(dialog.getByText("Discarded")).toBeVisible();
    expect(resolve.mock.calls).toEqual([
      ["one", "accept"],
      ["one", "revert"],
      ["two", "discard"],
    ]);
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByText("You reviewed all the changes.")).toBeVisible();
  });

  it("keeps both row results across closing details and out-of-order list replies", async () => {
    const materials: LearnMaterial[] = [{ ...first, missing: true }, second];
    using client = setup(materials);
    const slow =
      Promise.withResolvers<Awaited<ReturnType<LearnLibraryRpcClient["refreshMaterial"]>>>();
    const stale =
      Promise.withResolvers<Awaited<ReturnType<LearnLibraryRpcClient["listMaterials"]>>>();
    client.refreshMaterial
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(problem("site-down"));
    await using screen = await render(<client.Course />);
    await check();
    await expect.element(button("Add")).toBeEnabled();
    await expect.element(button("Actions for Lenses")).toBeEnabled();
    await screen.rerender(<client.Course open={false} />);
    await screen.rerender(<client.Course />);
    await expect.element(screen.getByText("Checking for changes…")).toBeVisible();
    client.listMaterials.mockReturnValueOnce(stale.promise);
    await check(second.name);
    await expect.element(screen.getByText(/Your saved copy is still here/)).toBeVisible();
    const old = [...materials];
    const restored = { ...first, page: { ...first.page, readAt: "2026-12-27T12:00:00Z" } };
    materials[0] = restored;
    slow.resolve(ok({ result: "same", material: restored }));
    await expect.element(screen.getByText("The page hasn't changed")).toBeVisible();
    await expect.element(screen.getByText(/Read .*2026/)).toBeVisible();
    await act(() => stale.resolve(ok({ materials: old, removed: [] })));
    await expect.element(screen.getByText("File is missing")).not.toBeInTheDocument();
    await expect.element(screen.getByText("This website is unavailable right now.")).toBeVisible();
    client.refreshMaterial.mockResolvedValueOnce(problem("page-not-found"));
    await userEvent.click(button("Try again"));
    expect(client.refreshMaterial.mock.calls.at(-1)?.[0].sourceId).toBe(second.sourceId);
    await expect.element(screen.getByText("We couldn't find this page.")).toBeVisible();
    await expect.element(button("Try again")).not.toBeInTheDocument();
    await expect.element(screen.getByText("The page hasn't changed")).toBeVisible();
  });

  it("opens the newest text and removes the older one only after confirmation", async () => {
    const materials: LearnMaterial[] = [first];
    using client = setup(materials);
    client.refreshMaterial
      .mockImplementationOnce(async () => {
        materials.push({
          ...latest,
          page: { ...latest.page, url: "https://photos.test/exposure" },
        });
        return ok({ result: "changed", material: latest } as const);
      })
      .mockResolvedValueOnce(ok({ result: "already-newest", existing: latest }));
    client.removeMaterial.mockImplementationOnce(async () => {
      materials.shift();
      return ok(undefined);
    });
    await using screen = await render(<client.Course />);
    const pendingList =
      Promise.withResolvers<Awaited<ReturnType<LearnLibraryRpcClient["listMaterials"]>>>();
    client.listMaterials.mockReturnValueOnce(pendingList.promise);
    await check();
    await expect.element(screen.getByText("Checking for changes…")).toBeVisible();
    await expect.element(button("View new text")).not.toBeInTheDocument();
    const reopenedList =
      Promise.withResolvers<Awaited<ReturnType<LearnLibraryRpcClient["listMaterials"]>>>();
    client.listMaterials.mockReturnValueOnce(reopenedList.promise);
    await screen.rerender(<client.Course open={false} />);
    await screen.rerender(<client.Course />);
    await act(() => pendingList.resolve(ok({ materials: [...materials], removed: [] })));
    await expect.element(button("View new text")).not.toBeInTheDocument();
    await act(() => reopenedList.resolve(ok({ materials: [...materials], removed: [] })));
    await expect
      .element(screen.getByText("This page has changed. You now have both texts."))
      .toBeVisible();
    await userEvent.click(button("View new text"));
    const preview = expect.objectContaining({
      source: expect.objectContaining({ sourceId: latest.sourceId }),
      page: expect.objectContaining({ url: "https://photos.test/exposure" }),
    });
    expect(client.openFile).toHaveBeenCalledWith(preview);
    await userEvent.click(button("Remove the old text"));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    expect(client.removeMaterial).not.toHaveBeenCalled();
    await userEvent.click(button("Cancel"));
    await check();
    await expect
      .element(screen.getByText("You already have the newest text (File 5)."))
      .toBeVisible();
    await userEvent.click(button("View it"));
    expect(client.openFile).toHaveBeenNthCalledWith(2, preview);
    await userEvent.click(button("Dismiss"));
    await expect.element(button("View it")).not.toBeInTheDocument();
    await userEvent.click(button("Actions for Exposure"));
    await userEvent.click(menu("Remove"));
    await userEvent.click(button("Remove"));
    await expect.element(button("Actions for Exposure")).not.toBeInTheDocument();
    await expect.element(button("Actions for Exposure (2)")).toBeEnabled();
    expect(client.removeMaterial.mock.calls[0]?.[0].sourceId).toBe(first.sourceId);
  });

  it("warns before replacing a changed page on a full list and uses the new number", async () => {
    const materials: LearnMaterial[] = [first];
    using client = setup(materials);
    client.refreshMaterial
      .mockResolvedValueOnce(ok({ result: "no-room", problem: "too-many-files" }))
      .mockImplementationOnce(async () => {
        materials[0] = latest;
        return ok({ result: "changed", material: latest } as const);
      });
    await using screen = await render(<client.Course />);
    await check();
    await expect
      .element(screen.getByText(/finished lessons will no longer open the old text/))
      .toBeVisible();
    expect(client.refreshMaterial).toHaveBeenCalledTimes(1);
    await userEvent.click(button("Replace the old text"));
    expect(client.refreshMaterial.mock.calls[1]?.[0]).toEqual({
      courseUid: "modeling",
      sourceId: first.sourceId,
      replace: true,
    });
    await expect.element(screen.getByText(/File 5/)).toBeVisible();
    await expect.element(button("Actions for Exposure")).not.toBeInTheDocument();
    await expect.element(button("Remove the old text")).not.toBeInTheDocument();
  });

  it("keeps the saved copy when even replacing it would exceed the limit", async () => {
    using client = setup([first]);
    client.refreshMaterial.mockResolvedValue(
      ok({ result: "no-room", problem: "too-much-together" }),
    );
    await using screen = await render(<client.Course />);
    await check();
    await userEvent.click(button("Replace the old text"));
    await expect.element(screen.getByText("Choose files totaling up to 100 MB.")).toBeVisible();
    await expect.element(screen.getByText(/Your saved copy is still here/)).toBeVisible();
    await expect.element(button("Replace the old text")).not.toBeInTheDocument();
    await userEvent.click(button("Dismiss"));
    await expect.element(button("Actions for Exposure")).toBeEnabled();
  });

  it("stops only the check and drops a row removed in another window", async () => {
    const materials: LearnMaterial[] = [first];
    using client = setup(materials);
    const late =
      Promise.withResolvers<Awaited<ReturnType<LearnLibraryRpcClient["refreshMaterial"]>>>();
    client.refreshMaterial.mockReturnValueOnce(late.promise).mockImplementationOnce(async () => {
      materials.pop();
      return { ok: false, code: "not_found", message: "gone" };
    });
    await using screen = await render(<client.Course />);
    await check();
    await userEvent.click(button("Stop"));
    await expect.element(button("Actions for Exposure")).toBeEnabled();
    expect(client.refreshMaterial.mock.calls[0]?.[1].aborted).toBe(true);
    await check();
    await expect.element(button("Actions for Exposure")).not.toBeInTheDocument();
    await act(() => late.resolve(ok({ result: "same", material: first })));
    await expect.element(screen.getByText("This page was removed.")).toBeVisible();
    expect(client.removeMaterial).not.toHaveBeenCalled();
    await userEvent.click(button("Dismiss"));
    await expect.element(screen.getByText("This page was removed.")).not.toBeInTheDocument();
  });

  it("keeps page replacement on older servers and cleans up only the stopped upload", async () => {
    using client = setup([first], false);
    const late = Promise.withResolvers<Awaited<ReturnType<LearnLibraryRpcClient["addMaterial"]>>>();
    client.addMaterial.mockReturnValueOnce(late.promise);
    client.removeMaterial.mockResolvedValueOnce(ok(undefined));
    await using screen = await render(<client.Course />);
    button("Actions for Exposure").element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(menu("Replace")).toBeVisible();
    await expect.element(menu("Read again")).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowRight}");
    await expect.element(menu("File…")).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{Enter}");
    await userEvent.fill(
      page.getByRole("textbox", { name: "Page address" }),
      "https://photos.test/article",
    );
    await userEvent.click(button("Add page"));
    await userEvent.click(button("Stop reading photos.test"));
    const [input, signal] = client.addMaterial.mock.calls[0]!;
    expect(signal?.aborted).toBe(true);
    if (input.item._tag !== "Page") throw new Error("Expected a page");
    expect(input.item.sourceId).not.toBe(first.sourceId);
    await act(() => late.resolve(ok(latest)));
    expect(client.removeMaterial.mock.calls[0]?.[0].sourceId).toBe(input.item.sourceId);
    await expect.element(screen.getByText("Exposure")).toBeVisible();
  });

  it("replaces a file with a page after editing and retrying the same failed replacement", async () => {
    const materials: LearnMaterial[] = [
      { kind: "file", name: "Notes.txt", sourceId: "notes", number: 1 },
    ];
    using client = setup(materials);
    client.addMaterial
      .mockResolvedValueOnce(problem("page-not-found"))
      .mockResolvedValueOnce(problem("timeout"))
      .mockImplementationOnce(async ({ item }) => {
        if (item._tag !== "Page") throw new Error("Expected a page");
        const saved = { ...latest, sourceId: item.sourceId };
        materials[0] = saved;
        return ok(saved);
      });
    await using screen = await render(<client.Course />);
    await userEvent.click(button("Actions for Notes.txt"));
    await expect.element(menu("Read again")).not.toBeInTheDocument();
    await userEvent.click(menu("Replace"));
    await userEvent.click(menu("Web page…"));
    const address = page.getByRole("textbox", { name: "Page address" });
    await userEvent.fill(address, "https://photos.test/missing");
    await userEvent.click(button("Add page"));
    await expect.element(button("Actions for Notes.txt")).toBeEnabled();
    await userEvent.click(button("Edit address"));
    await expect.element(address).toHaveValue("https://photos.test/missing");
    await userEvent.fill(address, "https://photos.test/working");
    await userEvent.click(button("Add page"));
    await expect.element(button("Paste the text")).toBeEnabled();
    await userEvent.click(button("Try again"));
    await expect.element(button("Actions for Exposure (2)")).toBeEnabled();
    await expect.element(screen.getByText("Notes.txt")).not.toBeInTheDocument();
    expect(client.addMaterial.mock.calls.map(([input]) => input.replaces)).toEqual([
      "notes",
      "notes",
      "notes",
    ]);
    expect(client.addMaterial.mock.calls[2]?.[0].item).toMatchObject({
      _tag: "Page",
      url: "https://photos.test/working",
    });
  });
});

describe("LearnWorkspaceView", () => {
  it("keeps copies distinct and resumes the exact lesson from Library Home", async () => {
    const course: LearnLibraryCourse = {
      courseUid: "stable-id",
      courseId: "music",
      courseIdSource: "authored",
      title: "Music",
      workspaceRoot: "/work/music",
      edition: 1,
      status: "active",
      progress: { mastered: 2, total: 5 },
      authoringThreadIds: [],
    };
    const copy = {
      ...course,
      issue: "duplicate" as const,
      workspaceRoot: "/work/second",
    };
    const courses = [course, copy];
    const resume = {
      courseUid: course.courseUid,
      courseId: course.courseId,
      workspaceRoot: course.workspaceRoot,
      courseTitle: course.title,
      nodeSlug: "play-a-song",
      nodeTitle: "Play a song",
      handoffSummary: "I can play the first verse.",
      lastActiveAt: "2026-01-01T00:00:00Z",
    };
    function Library() {
      const studio = useLearnLibrary(ENVIRONMENT);
      return (
        <LearnLibraryContext
          value={{
            ...studio,
            groups: groupCourses(courses),
            library: { courses, drafts: [], resume },
          }}
        >
          <SidebarProvider>
            <LearnLibraryView />
          </SidebarProvider>
        </LearnLibraryContext>
      );
    }
    // A flag at the edge of a small window first brings its island.
    await using _viewport = await widenViewport(1280, 800);
    await using screen = await render(<Library />, { router: "/learn" });
    // A copy has no island of its own; its row in the course panel says what it is.
    await userEvent.click(screen.getByRole("button", { name: "Show your courses" }));
    const copyRow = screen.getByRole("button", { name: "Music Copy", exact: true });
    await userEvent.click(copyRow);
    await expect
      .poll(() => screen.router?.state.location.search)
      .toEqual({
        env: ENVIRONMENT,
        course: course.courseUid,
        workspace: copy.workspaceRoot,
        view: "map",
      });
    const search = screen.getByRole("combobox");
    await userEvent.click(search);
    await userEvent.keyboard("music");
    await expect.element(screen.getByRole("heading", { name: "Lessons" })).toBeVisible();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    await expect.element(copyRow.last()).toHaveFocus();
    await userEvent.clear(search);
    await userEvent.click(screen.getByRole("button", { name: "Resume Play a song, Music" }));
    await expect
      .poll(() => screen.router?.state.location.search)
      .toEqual({
        env: ENVIRONMENT,
        course: course.courseUid,
        view: "lesson",
        node: resume.nodeSlug,
        workspace: resume.workspaceRoot,
      });
  });

  it("starts the first course from the topic typed in an empty library, and keeps the text when that fails", async () => {
    const created: LearnDraft = {
      id: "first",
      topic: "Tie better knots",
      phase: "drafting",
      revision: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
      sources: [],
      linkedCourses: [],
    };
    const ensureDraft = vi
      .fn<LearnLibraryRpcClient["ensureDraft"]>()
      .mockResolvedValueOnce({ ok: false, code: "unavailable", message: "" })
      .mockResolvedValueOnce({ ok: true, data: created });
    function Library() {
      const studio = useLearnLibrary(ENVIRONMENT);
      return (
        <LearnLibraryContext
          value={{
            ...studio,
            drafts: [],
            archivedDrafts: [],
            permissions: { ...studio.permissions, canEnsureDraft: true },
            actions: { ...studio.actions, ensureDraft },
            library: { courses: [], drafts: [] },
          }}
        >
          <SidebarProvider>
            <LearnLibraryView />
          </SidebarProvider>
        </LearnLibraryContext>
      );
    }
    await using screen = await render(<Library />, { router: "/learn" });
    const line = screen.getByRole("textbox", { name: "What do you want to learn?" });
    await userEvent.click(screen.getByRole("button", { name: "Understand my data" }));
    await expect.element(line).toHaveValue("Understand my data");
    await expect.element(line).toHaveFocus();
    expect(ensureDraft).not.toHaveBeenCalled();
    await userEvent.fill(line, "  Tie better   knots ");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByRole("alert")).toBeVisible();
    await expect.element(line).toHaveValue("  Tie better   knots ");
    await userEvent.click(screen.getByRole("button", { name: "Start", exact: true }));
    await expect.poll(() => screen.router?.state.location.href).toContain("/learn/new?");
    expect(screen.router?.state.location.search).toMatchObject({ draft: created.id });
    const [first, second] = ensureDraft.mock.calls.map(([input]) => input);
    expect(first).toMatchObject({ topic: created.topic, brief: { goal: created.topic } });
    expect(second?.draftId).toBe(first?.draftId);
  });

  it("opens a saved draft from new course planning and returns directly to the library", async () => {
    await reset();
    await using _viewport = await widenViewport();
    const draft: LearnDraft = {
      id: "music",
      title: "Music",
      brief: { title: "Reading music" },
      phase: "drafting",
      revision: 1,
      planningThreadId: ThreadId.make("music-chat"),
      sources: [],
      linkedCourses: [],
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };
    function Planner({ saved = false }: { saved?: boolean }) {
      const studio = useLearnLibrary(ENVIRONMENT);
      return (
        <LearnLibraryContext
          value={{
            ...studio,
            drafts: [draft],
            live: new Map([[draft.id, draft]]),
            actions: { ...studio.actions, getDraft: async () => ({ ok: true, data: draft }) },
          }}
        >
          <SharedTooltipProvider>
            <SidebarProvider>
              <LearnStudioSidebar activeWorkspaceRoot={null} />
              <LearnPlanningView
                environmentId={ENVIRONMENT}
                search={saved ? { draft: draft.id } : {}}
              />
            </SidebarProvider>
          </SharedTooltipProvider>
        </LearnLibraryContext>
      );
    }
    await using screen = await render(<Planner />, { router: "/learn/new" });
    const header = screen.getByRole("button", { name: /All courses, / });
    const home = header;
    const add = screen.getByRole("button", { name: "New course" }).first();
    await expect.element(header.getByText("New course")).toBeVisible();
    await expect
      .element(screen.getByRole("heading", { level: 1 }))
      .toHaveTextContent("What would you like to learn?");
    await expect.element(home).toBeVisible();
    const sidebar = screen.getByRole("navigation", { name: "Learning studio" });
    await userEvent.fill(sidebar.getByRole("searchbox"), "Reading");
    await expect
      .element(sidebar.getByRole("button", { name: "Reading music, draft" }))
      .toBeVisible();
    await userEvent.click(sidebar.getByRole("button", { name: "Reading music, draft" }));
    await expect
      .poll(() => screen.router?.state.location.search)
      .toEqual({ env: ENVIRONMENT, draft: draft.id });
    await screen.rerender(<Planner saved />);
    await expect.element(header.getByText("Reading music")).toBeVisible();
    await expect
      .element(screen.getByRole("heading", { level: 1 }))
      .toHaveTextContent("Ready to create your course");
    await userEvent.click(add);
    await expect.poll(() => screen.router?.state.location.search).toEqual({ env: ENVIRONMENT });
    await userEvent.click(home);
    await expect.poll(() => screen.router?.state.location.pathname).toBe("/learn");
    expect(screen.router?.state.location.search).toEqual({ env: ENVIRONMENT });
  });

  const workspaceHeader = () => page.getByTestId("learn-workspace-header");
  const showGraph = () => userEvent.click(workspaceHeader().getByRole("button", { name: "Graph" }));
  const followRecommended = () =>
    userEvent.click(page.getByRole("button", { name: /Recommended path/ }));

  it("opens legacy introduction links on the map and enters a lesson from there", async () => {
    await reset(makeTree());
    await using _viewport = await widenViewport();
    const { view } = parseLearnStudioSearch({ view: "intro" });
    expect(view).toBe("map");
    await using screen = await render(<Workspace initialView={view!} followSelection />);
    await expect
      .element(workspaceHeader().getByRole("button", { name: "Path" }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: "Open node" }));
    await expect.element(screen.getByTestId("learn-lesson-reader")).toBeVisible();
  });

  it("never reads the previous project's selected node in another project", async () => {
    const spreadsheet = makeSpreadsheetTree();
    const client = await reset(spreadsheet);
    client.readNode.mockImplementation(readSpreadsheetNode(spreadsheet));
    const figma = makeTree("standard", {
      courseId: "figma-ui-systems",
      workspaceRoot: "/workspace/figma-ui-systems",
      nodes: [{ ...makeTree().nodes[0]!, slug: "tokens-map", title: "Tokens Map" }],
    });
    useLearnStudioStore.getState().syncCourseSnapshot({
      environmentId: ENVIRONMENT,
      workspaceRoot: "/workspace/figma-ui-systems",
      tree: figma,
      activeSlug: "tokens-map",
      loadingTree: false,
      courseMissing: false,
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Workspace workspaceRoot="/workspace/spreadsheet-modeling" initialNodeSlug={null} />,
    );

    await expect.poll(() => readNodeSlugs(client)).toContain("why-formulas-break");
    await expect.poll(() => useLearnStudioStore.getState().activeSlug).toBe("why-formulas-break");
    expect(readNodeSlugs(client)).not.toContain("tokens-map");
    expect(page.getByRole("alert").elements()).toHaveLength(0);
    expect(useLearnStudioStore.getState().lessonOpen).toBe(false);
  });

  it("falls back from a stale URL node and clears a node error once a read succeeds", async () => {
    const spreadsheet = makeSpreadsheetTree();
    const client = await reset(spreadsheet);
    const read = readSpreadsheetNode(spreadsheet);
    let failFirstRead = true;
    client.readNode.mockImplementation(async (input: { readonly nodeSlug: string }) => {
      if (input.nodeSlug === "why-formulas-break" && failFirstRead) {
        failFirstRead = false;
        return { ok: false, code: "internal", message: "Lesson file is unreadable." };
      }
      return read(input);
    });
    const onNodeChange = vi.fn();
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Workspace
        workspaceRoot="/workspace/spreadsheet-modeling"
        initialNodeSlug="tokens-map"
        followSelection
        onNodeChange={onNodeChange}
      />,
    );

    await expect.poll(() => onNodeChange.mock.calls).toContainEqual(["why-formulas-break"]);
    await expect.element(page.getByRole("alert")).toHaveTextContent("Lesson file is unreadable.");
    expect(readNodeSlugs(client)).not.toContain("tokens-map");

    const details = page.getByTestId("learn-course-details");
    await userEvent.click(details.getByRole("button", { name: "Next step" }));
    await expect.poll(() => readNodeSlugs(client)).toContain("absolute-refs");
    await expect.poll(() => page.getByRole("alert").elements()).toHaveLength(0);
    expect(readNodeSlugs(client)).not.toContain("tokens-map");
  });

  it("flips Start Hands-On to Stop Hands-On and back", async () => {
    await reset();
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);

    const start = page.getByRole("button", { name: /Start Hands-On/ }).first();
    await expect.element(start).toBeEnabled();
    const shortcut = learnShortcutLabel("toggle-hands-on");
    expect(start.element().textContent).toBe("Start Hands-On");
    expect(shortcut).toContain(isMacPlatform(navigator.platform) ? "⌘" : "Ctrl");
    await userEvent.hover(start);
    await expect.element(page.getByText(`Start Hands-On (${shortcut})`)).toBeVisible();

    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      activeNodeSlug: "bevel",
    });
    const stop = page.getByRole("button", { name: /Stop Hands-On/ }).first();
    await expect.element(stop).toBeVisible();
    expect(stop.element().textContent).toBe("Stop Hands-On");
    await userEvent.click(stop);
    await expect
      .element(page.getByRole("button", { name: /Start Hands-On/ }).first())
      .toBeVisible();
  });

  it("names a rebound Hands-On shortcut in course details, and drops an empty () once cleared", async () => {
    await reset();
    __resetClientSettingsPersistenceForTests();
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await updateClientSettings({ learnShortcuts: { "toggle-hands-on": "mod+alt+p" } });
    try {
      useLearnStudioStore.getState().setLessonOpen(true);
      await using _viewport = await widenViewport();
      await using _screen = await render(<Workspace />);

      const start = page
        .getByTestId("learn-course-details")
        .getByRole("button", { name: /Start Hands-On/ });
      await userEvent.hover(start);
      await expect.element(page.getByText("Start Hands-On (Ctrl+Alt+P)")).toBeVisible();

      await updateClientSettings({ learnShortcuts: { "toggle-hands-on": null } });
      await userEvent.unhover(start);
      await userEvent.hover(start);
      await expect
        .poll(() => page.getByText("Start Hands-On", { exact: true }).elements().length)
        .toBeGreaterThan(1);
      expect(document.body.textContent).not.toContain("Start Hands-On ()");
    } finally {
      await updateClientSettings({ learnShortcuts: {} });
      __resetClientSettingsPersistenceForTests();
    }
  });

  it("names the session's module on Stop Hands-On only when another module is shown", async () => {
    const tree = makeTree();
    await reset({
      ...tree,
      recommendedGoal: "bevel",
      nodes: [
        ...tree.nodes,
        { ...tree.nodes[0]!, slug: "edge-flow", title: "Edge Flow", status: "active" },
      ],
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    await expect.element(workspaceHeader().getByRole("button", { name: "Path" })).toBeVisible();

    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      activeNodeSlug: "bevel",
    });
    const stop = page.getByRole("button", { name: /Stop Hands-On/ }).first();
    await expect.element(stop).toBeVisible();
    expect(stop.element().textContent).not.toContain("·");

    await desktopLearnOverlay.updateNotch({ activeNodeSlug: "edge-flow" });
    await expect
      .poll(
        () =>
          page
            .getByRole("button", { name: /Stop Hands-On/ })
            .first()
            .element().textContent,
      )
      .toContain("Stop Hands-On · Edge Flow");
  });

  it("starts Hands-On from the shortcut, but not while typing", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    await expect.element(workspaceHeader().getByRole("button", { name: "Path" })).toBeVisible();
    using startHandsOn = vi.spyOn(desktopLearnOverlay, "startHandsOn");

    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "L",
        code: "KeyL",
        shiftKey: true,
        bubbles: true,
        ...MOD,
      }),
    );
    input.remove();
    expect(startHandsOn).not.toHaveBeenCalled();

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...MOD }),
    );
    await expect.poll(() => startHandsOn.mock.calls.length).toBe(1);
    expect(startHandsOn.mock.calls[0]?.[0]).toMatchObject({ activeNodeSlug: "bevel" });
    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
  });

  it.each(["article", "quiz"] as const)(
    "keeps Hands-On and the check list off a reading %s module",
    async (kind) => {
      const [base] = makeTree().nodes;
      const tree = makeTree("standard", {
        nodes: [{ ...base!, kind, hasCheck: false, handsOn: undefined }],
      });
      const client = await reset(tree, { ...NODE, kind, hasCheck: false, handsOn: undefined });
      useLearnStudioStore.getState().setLessonOpen(true);
      await using _viewport = await widenViewport();
      await using _screen = await render(<Workspace />);

      const details = page.getByTestId("learn-course-details");
      await expect
        .element(details.getByRole("heading", { name: "Bevel & Weighted Normals" }))
        .toBeVisible();
      await expect.element(page.getByTestId("learn-lesson-reader")).toBeVisible();
      expect(page.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
      expect(page.getByTestId("learn-check-list-summary").elements()).toHaveLength(0);
      expect(page.getByTestId("learn-hands-on-card").elements()).toHaveLength(0);
      expect(useLearnStudioStore.getState().workspaceActions?.canStartHandsOn).toBe(false);
      // No command check: a stray Run Check would record a "no check" failure over the module.
      expect(useLearnStudioStore.getState().workspaceActions?.canRunCheck).toBe(false);

      using startHandsOn = vi.spyOn(desktopLearnOverlay, "startHandsOn");
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...MOD }),
      );
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "C", code: "KeyC", shiftKey: true, ...MOD }),
      );
      useLearnStudioStore.getState().workspaceActions?.startHandsOn();
      useLearnStudioStore.getState().workspaceActions?.runCheck();
      await expect.poll(() => page.getByTestId("learn-lesson-reader").elements()).toHaveLength(1);
      expect(startHandsOn).not.toHaveBeenCalled();
      expect(client.runCheck).not.toHaveBeenCalled();
    },
  );

  it("checks a step no command can check through the tutor, with a snap while a session runs", async () => {
    const client = await reset(makeTree(), {
      ...NODE,
      kind: "hands-on",
      verifierKind: "visual-uia",
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    {
      await using _screen = await render(<Workspace />);
      await expect.element(page.getByTestId("learn-lesson-reader")).toBeVisible();
      // Without a tutor nobody could grade it, so Check stays off.
      expect(useLearnStudioStore.getState().workspaceActions?.canRunCheck).toBe(false);
    }

    tutor.canUseTutor = true;
    await using _screen = await render(<Workspace />);
    await expect
      .poll(() => useLearnStudioStore.getState().workspaceActions?.canRunCheck)
      .toBe(true);
    const card = page.getByTestId("learn-hands-on-card");
    await userEvent.click(card.getByRole("button", { name: "Check with tutor" }));
    await expect.poll(() => tutor.sendToTutor.mock.calls.length).toBe(1);
    expect(tutor.sendToTutor.mock.calls[0]?.[0]).toMatchObject({
      prompt: LEARN_SNAP_PROMPTS.checkWithoutSnap,
      learnContext: {
        kind: "learn",
        nodeSlug: "bevel",
        verifierKind: "visual-uia",
        rubric: expect.stringContaining("Add a 3-segment Bevel"),
      },
    });

    using snap = vi.spyOn(desktopLearnOverlay, "snapToTutor").mockResolvedValue({
      captured: true,
      checkStep: true,
    });
    using _cleanup = { [Symbol.dispose]: () => void desktopLearnOverlay.endHandsOn() };
    // A session on another course, or another module of this one, has a different target in
    // front, so this module's Check still goes to the tutor without a snap.
    for (const [sessionCourseId, sessionNodeSlug] of [
      ["another-course", "bevel"],
      ["hard-surface", "edge-flow"],
    ] as const) {
      await desktopLearnOverlay.startHandsOn({
        workspaceRoot: "/workspace/blender",
        courseId: sessionCourseId,
        activeNodeSlug: sessionNodeSlug,
      });
      const asked = tutor.sendToTutor.mock.calls.length;
      useLearnStudioStore.getState().workspaceActions?.runCheck();
      await expect.poll(() => tutor.sendToTutor.mock.calls.length).toBe(asked + 1);
      expect(tutor.sendToTutor.mock.calls.at(-1)?.[0]).toMatchObject({
        prompt: LEARN_SNAP_PROMPTS.checkWithoutSnap,
      });
    }
    expect(snap).not.toHaveBeenCalled();

    // A session on this module snaps its target into its own tutor instead.
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      activeNodeSlug: "bevel",
    });
    useLearnStudioStore.getState().workspaceActions?.runCheck();
    await expect.poll(() => snap.mock.calls.length).toBe(1);
    expect(snap).toHaveBeenCalledWith({ checkStep: true });
    expect(tutor.sendToTutor).toHaveBeenCalledTimes(3);
    expect(client.runCheck).not.toHaveBeenCalled();
    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
  });

  it("verifies visualCheck predicates in Studio before snapping and falls back on inconclusive", async () => {
    const predicateNode: LearnNodeDocument = {
      ...NODE,
      kind: "hands-on",
      verifierKind: "visual-uia",
      visualCheck: {
        predicates: [{ kind: "value", nameContains: "Segments", equals: "3" }],
        rubric: "Add a 3-segment bevel.",
      },
    };
    const ownedNode: LearnNodeDocument = {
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
      lastCheckCriteria: [{ label: '"Segments" equals "3"', passed: true }],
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
            bounds: { x: 10, y: 20, width: 80, height: 24 },
            children: [],
          },
        ],
      },
    };

    const client = await reset(makeTree(), predicateNode);
    tutor.canUseTutor = true;
    client.verifyObservation
      .mockResolvedValueOnce({
        ok: true as const,
        data: { verdict: "pass" as const, node: ownedNode },
      })
      .mockResolvedValueOnce({ ok: true as const, data: { verdict: "inconclusive" as const } });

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
    using snap = vi.spyOn(desktopLearnOverlay, "snapToTutor").mockResolvedValue({
      captured: true,
      checkStep: true,
    });
    using _cleanup = { [Symbol.dispose]: () => void desktopLearnOverlay.endHandsOn() };

    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      activeNodeSlug: "bevel",
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    await expect
      .poll(() => useLearnStudioStore.getState().workspaceActions?.canRunCheck)
      .toBe(true);

    // 1. Deterministic pass updates Studio directly without forcing a tutor snap turn.
    useLearnStudioStore.getState().workspaceActions?.runCheck();
    await expect.poll(() => client.verifyObservation.mock.calls.length).toBe(1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(snap).not.toHaveBeenCalled();
    expect(tutor.sendToTutor).not.toHaveBeenCalled();
    await expect.element(page.getByRole("region", { name: "Reflect" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Resume lesson" }));
    await userEvent.click(page.getByTestId("learn-check-list-toggle"));
    await expect
      .element(page.getByTestId("learn-check-verifier"))
      .toHaveTextContent("Checked by: UI");

    // 2. Inconclusive observation falls back cleanly to Snap -> "Check this step".
    useLearnStudioStore.getState().workspaceActions?.runCheck();
    await expect.poll(() => snap.mock.calls.length).toBe(1);
    expect(snap).toHaveBeenCalledWith({ checkStep: true });
    expect(client.verifyObservation).toHaveBeenCalledTimes(2);
    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
  });

  it("stages a browser window snap for Check this step on observation nodes on web, and hides it on desktop", async () => {
    clearLearnBrowserSnaps();
    using _clearSnaps = { [Symbol.dispose]: () => clearLearnBrowserSnaps() };
    await reset(makeTree(), {
      ...NODE,
      kind: "hands-on",
      verifierKind: "visual-uia",
    });
    const tutorThreadId = ThreadId.make("web-snap-check-thread");
    tutor.canUseTutor = true;
    tutor.activeTutorThreadId = tutorThreadId;
    useLearnStudioStore.getState().setLessonOpen(true);

    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    canvas.getContext("2d")?.fillRect(0, 0, canvas.width, canvas.height);
    const stream = canvas.captureStream(30);
    using _media = vi.spyOn(navigator.mediaDevices, "getDisplayMedia").mockResolvedValue(stream);

    await using _viewport = await widenViewport();
    {
      await using _screen = await render(<Workspace />);
      const card = page.getByTestId("learn-hands-on-card");
      const snapButton = card.getByRole("button", { name: "Snap window" });
      await expect.element(snapButton).toBeVisible();
      await userEvent.click(snapButton);

      const target = scopeThreadRef(ENVIRONMENT, tutorThreadId);
      const draft = () => useComposerDraftStore.getState().getComposerDraft(target);
      await vi.waitFor(() => expect(draft()?.images).toHaveLength(1));
      expect(draft()?.images[0]).toMatchObject({
        name: "window-snap.jpg",
        mimeType: "image/jpeg",
      });
      expect(draft()?.images[0]?.source).toBeUndefined();
      expect(draft()?.prompt).toBe(LEARN_SNAP_PROMPTS.check);
      expect(tutor.sendToTutor).not.toHaveBeenCalled();
      expect(useLearnStudioStore.getState().tutorOpen).toBe(true);
    }

    // Desktop Electron shell hides the browser-only Snap window button.
    const originalBridge = Reflect.get(window, "desktopBridge");
    Reflect.set(window, "desktopBridge", {});
    try {
      await using _screen = await render(<Workspace />);
      const card = page.getByTestId("learn-hands-on-card");
      await expect.element(card.getByRole("button", { name: "Check with tutor" })).toBeVisible();
      expect(card.getByRole("button", { name: "Snap window" }).elements()).toHaveLength(0);
    } finally {
      if (originalBridge === undefined) Reflect.deleteProperty(window, "desktopBridge");
      else Reflect.set(window, "desktopBridge", originalBridge);
    }
  });

  it("never starts Hands-On or runs a check on a locked hands-on module", async () => {
    const [base] = makeTree().nodes;
    const client = await reset(
      makeTree("standard", {
        nodes: [{ ...base!, kind: "hands-on", status: "locked", handsOn: true }],
      }),
      {
        ...NODE,
        kind: "hands-on",
        status: "locked",
        exercisePath: "exercises/bevel.blend",
        checkSpec: { command: "python check_bevel.py" },
      },
    );
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);

    await expect
      .element(
        page
          .getByTestId("learn-course-details")
          .getByRole("heading", { name: "Bevel & Weighted Normals" }),
      )
      .toBeVisible();
    await expect
      .poll(() => useLearnStudioStore.getState().workspaceActions?.canStartHandsOn)
      .toBe(false);
    expect(useLearnStudioStore.getState().workspaceActions?.canRunCheck).toBe(false);

    using startHandsOn = vi.spyOn(desktopLearnOverlay, "startHandsOn");
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...MOD }),
    );
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "C", code: "KeyC", shiftKey: true, ...MOD }),
    );
    useLearnStudioStore.getState().workspaceActions?.startHandsOn();
    useLearnStudioStore.getState().workspaceActions?.runCheck();
    await expect.poll(() => client.readNode.mock.calls.length).toBeGreaterThan(0);
    expect(startHandsOn).not.toHaveBeenCalled();
    expect(client.runCheck).not.toHaveBeenCalled();
    expect(useLearnStudioStore.getState().handsOnPreviewOpen).toBe(false);
  });

  it.each([
    ["hands-on", { kind: "hands-on" }],
    ["capstone", { kind: "hands-on", role: "capstone" }],
    ["kind-less but hands-on", { handsOn: true }],
  ] as const)(
    "offers the Hands-On Practice card and session on a %s module",
    async (_label, patch) => {
      const [base] = makeTree().nodes;
      const node: LearnNodeDocument = {
        ...NODE,
        handsOn: undefined,
        ...patch,
        exercisePath: "exercises/bevel.blend",
        checkSpec: { command: "python check_bevel.py" },
      };
      const client = await reset(
        makeTree("standard", { nodes: [{ ...base!, handsOn: undefined, ...patch }] }),
        node,
      );
      useLearnStudioStore.getState().setLessonOpen(true);
      await using _viewport = await widenViewport();
      await using _screen = await render(<Workspace />);

      const card = page.getByTestId("learn-hands-on-card");
      await expect.element(card.getByRole("heading", { name: "Your turn" })).toBeVisible();
      await expect
        .element(card.getByTestId("learn-hands-on-card-app"))
        .toHaveTextContent("Blender");
      await expect.element(card.getByText("Add a 3-segment Bevel")).toBeVisible();
      await expect
        .element(card.getByTestId("learn-hands-on-card-check").getByText("python check_bevel.py"))
        .toBeVisible();
      await expect.element(card.getByRole("button", { name: /Start Hands-On/ })).toBeVisible();
      await expect
        .element(
          page.getByTestId("learn-course-details").getByRole("button", { name: /Start Hands-On/ }),
        )
        .toBeVisible();
      expect(useLearnStudioStore.getState().workspaceActions?.canStartHandsOn).toBe(true);
      expect(useLearnStudioStore.getState().workspaceActions?.canRunCheck).toBe(true);

      await userEvent.click(card.getByRole("button", { name: /Run Check/ }));
      await expect.poll(() => client.runCheck.mock.calls.length).toBe(1);

      using startHandsOn = vi.spyOn(desktopLearnOverlay, "startHandsOn");
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...MOD }),
      );
      await expect.poll(() => startHandsOn.mock.calls.length).toBe(1);
      useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
    },
  );

  it("stops a running session from a reading module, and marks the card Active on its own module", async () => {
    await reset();
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using screen = await render(<Workspace />);

    const card = page.getByTestId("learn-hands-on-card");
    await expect.element(card).toBeVisible();
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      activeNodeSlug: "bevel",
    });
    await expect
      .element(card.getByTestId("learn-hands-on-card-session"))
      .toHaveTextContent("Active");
    await expect.element(card.getByRole("button", { name: /Stop Hands-On/ })).toBeVisible();

    // A reading module still offers Stop while any session runs.
    const [base] = makeTree().nodes;
    rpc.client = createClient(
      makeTree("standard", { nodes: [{ ...base!, kind: "article", handsOn: false }] }),
      { ...NODE, kind: "article", handsOn: false },
    );
    await screen.unmount();
    await using _again = await render(<Workspace />);
    await expect
      .element(
        page.getByTestId("learn-course-details").getByRole("button", { name: /Stop Hands-On/ }),
      )
      .toBeVisible();
    expect(page.getByTestId("learn-hands-on-card").elements()).toHaveLength(0);
    await desktopLearnOverlay.endHandsOn();
  });

  it("reopens a hidden browser Hands-On preview, and still checks from the page while it is hidden", async () => {
    const [base] = makeTree().nodes;
    const client = await reset(
      makeTree("standard", { nodes: [{ ...base!, kind: "hands-on", handsOn: undefined }] }),
      {
        ...NODE,
        kind: "hands-on",
        handsOn: undefined,
        exercisePath: "exercises/bevel.blend",
        checkSpec: { command: "python check_bevel.py" },
      },
    );
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    using _cleanup = { [Symbol.dispose]: () => void desktopLearnOverlay.endHandsOn() };

    const card = page.getByTestId("learn-hands-on-card");
    const details = page.getByTestId("learn-course-details");
    const preview = page.getByTestId("learn-hands-on-preview");
    await userEvent.click(card.getByRole("button", { name: /Start Hands-On/ }));
    await expect.element(preview).toBeInTheDocument();
    await userEvent.click(preview.getByRole("button", { name: "Open Heurel notch" }));
    await userEvent.click(preview.getByRole("button", { name: "Ask tutor", exact: true }));
    await expect.element(preview.getByTestId("learn-notch-pill")).toBeVisible();
    await expect.element(preview.getByTestId("learn-tutor-card")).toBeVisible();
    await userEvent.click(preview.getByRole("button", { name: "Close tutor" }));
    await expect.element(preview.getByTestId("learn-companion")).not.toBeInTheDocument();

    // Leaving the preview for the lesson keeps the session running behind it.
    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
    await expect.element(preview).not.toBeInTheDocument();
    await expect.element(details.getByRole("button", { name: "Show Hands-On" })).toBeVisible();
    await expect.element(details.getByRole("button", { name: /Stop Hands-On/ })).toBeVisible();
    await userEvent.click(card.getByRole("button", { name: "Show Hands-On" }));
    await expect.element(preview).toBeInTheDocument();

    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
    await expect.element(preview).not.toBeInTheDocument();
    using startHandsOn = vi.spyOn(desktopLearnOverlay, "startHandsOn");
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...MOD }),
    );
    await expect.element(preview).toBeInTheDocument();
    expect(startHandsOn).not.toHaveBeenCalled();

    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
    await expect.element(preview).not.toBeInTheDocument();
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "C", code: "KeyC", shiftKey: true, ...MOD }),
    );
    await expect.poll(() => client.runCheck.mock.calls.length).toBe(1);
  });

  it("never marks this project's same-slug module Active for a session in another project", async () => {
    await reset();
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    using _cleanup = { [Symbol.dispose]: () => void desktopLearnOverlay.endHandsOn() };

    const card = page.getByTestId("learn-hands-on-card");
    await expect.element(card).toBeVisible();
    await desktopLearnOverlay.startHandsOn({
      workspaceRoot: "/workspace/other-project",
      courseId: "hard-surface",
      activeNodeSlug: "bevel",
    });
    await expect.element(card.getByRole("button", { name: /Switch Hands-On here/ })).toBeVisible();
    await expect.element(card.getByRole("button", { name: /Stop Hands-On/ })).toBeVisible();
    expect(card.getByTestId("learn-hands-on-card-session").elements()).toHaveLength(0);
    const details = page.getByTestId("learn-course-details");
    await expect
      .element(details.getByRole("button", { name: /Switch Hands-On here/ }))
      .toBeVisible();
    const stop = details.getByRole("button", { name: /Stop Hands-On/ });
    await expect.element(stop).toBeVisible();
    expect(stop.element().textContent).toBe("Stop Hands-On");
  });

  it("ignores Learn shortcuts and keeps the Hands-On preview open while backgrounded", async () => {
    await reset();
    useLearnStudioStore.getState().setHandsOnPreviewOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace background />);
    const preview = page.getByTestId("learn-hands-on-preview");
    await expect.element(preview).toBeInTheDocument();
    using startHandsOn = vi.spyOn(desktopLearnOverlay, "startHandsOn");
    using endHandsOn = vi.spyOn(desktopLearnOverlay, "endHandsOn");

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "L", code: "KeyL", shiftKey: true, ...MOD }),
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape" }));

    expect(startHandsOn).not.toHaveBeenCalled();
    expect(endHandsOn).not.toHaveBeenCalled();
    expect(useLearnStudioStore.getState().handsOnPreviewOpen).toBe(true);
    await expect.element(preview).toBeInTheDocument();
    useLearnStudioStore.getState().setHandsOnPreviewOpen(false);
  });

  it("re-reads the course when a Hands-On session ends", async () => {
    const client = await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    await expect.element(workspaceHeader().getByRole("button", { name: "Path" })).toBeVisible();
    await desktopLearnOverlay.startHandsOn({ workspaceRoot: "/workspace/blender" });
    await expect.element(page.getByRole("button", { name: /Stop Hands-On/ }).first()).toBeVisible();
    const loadsBefore = client.getTree.mock.calls.length;

    await desktopLearnOverlay.endHandsOn();
    await expect.poll(() => client.getTree.mock.calls.length).toBe(loadsBefore + 1);
  });

  it("keeps the sidebar check unfinished while Rep 2 is pending or failing", async () => {
    await using _viewport = await widenViewport();
    const twinRep = {
      id: "twin-1",
      nodeSlug: "bevel",
      conceptTag: "bevel",
      prompt: "Bevel a second edge",
      status: "pending",
      createdAt: "2026-11-28T00:00:00.000Z",
    } as const;
    const passed = {
      passed: true,
      exitCode: 0,
      output: "",
      truncated: false,
      usedDirenv: false,
      ranAt: "2026-11-28T00:00:00.000Z",
    };
    const status = page.getByTestId("learn-check-status");
    const summary = page.getByTestId("learn-check-list-summary");
    const twin = page.getByTestId("learn-check-status-twin-rep");
    {
      await reset(makeTree(), { ...NODE, lastCheck: passed, twinRep });
      useLearnStudioStore.getState().setLessonOpen(true);
      await using _screen = await render(<Workspace />);
      await expect.element(summary).toHaveTextContent("Solo lap to master");
      await userEvent.click(page.getByTestId("learn-check-list-toggle"));
      await expect.element(twin).toHaveAttribute("data-state", "pending");
      await expect.element(twin).toMatchTextContent(/Solo lap to master/);
    }
    await reset(makeTree(), {
      ...NODE,
      lastCheck: passed,
      twinRep: {
        ...twinRep,
        lastCheck: { ...passed, passed: false, exitCode: 1, output: "FAIL second edge\n" },
      },
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _screen = await render(<Workspace />);
    await expect.element(summary).toHaveTextContent("1/1 failed");
    await userEvent.click(page.getByTestId("learn-check-list-toggle"));
    await expect.element(twin).toHaveAttribute("data-state", "failed");
    await expect.element(status).toMatchTextContent(/second edge/);
  });

  it("marks a started Twin Rep as Rep 2 in progress and names who checked the step", async () => {
    await using _viewport = await widenViewport();
    const tree = makeTree();
    const startedTree = {
      ...tree,
      nodes: tree.nodes.map((node) => ({
        ...node,
        status: "assisted" as const,
        hasPendingTwinRep: true,
        hasStartedTwinRep: true,
      })),
    };
    const startedNode: LearnNodeDocument = {
      ...NODE,
      status: "assisted",
      hintLevel: 3,
      lastCheck: {
        passed: true,
        exitCode: 0,
        output: "",
        truncated: false,
        usedDirenv: false,
        ranAt: "2026-11-28T00:05:00.000Z",
        verifier: "uia",
      },
      twinRep: {
        id: "twin-1",
        nodeSlug: "bevel",
        conceptTag: "bevel",
        prompt: "Bevel a second edge",
        status: "pending",
        createdAt: "2026-11-28T00:00:00.000Z",
        assistedPassAt: "2026-11-28T00:05:00.000Z",
        startedAt: "2026-11-28T00:06:00.000Z",
      },
    };
    {
      const reading = {
        ...tree.nodes[0]!,
        slug: "intro",
        title: "Introduction",
        status: "stub",
        hasCheck: false,
      } as const;
      await reset(
        {
          ...startedTree,
          recommendedGoal: "bevel",
          nodes: [...startedTree.nodes, reading, { ...reading, slug: "extra", role: "side" }],
        },
        startedNode,
      );
      await using _screen = await render(<Workspace />);
      await expect
        .element(page.getByTestId("learn-details-module-toggle"))
        .toHaveTextContent("Node");
      await expect
        .element(page.getByTestId("learn-details-badges"))
        .toMatchTextContent(/Assisted.*Solo lap running/);
      await userEvent.click(page.getByTestId("learn-details-project-toggle"));
      await expect
        .element(page.getByTestId("learn-details-mastery"))
        .toHaveAccessibleName("Course mastery: 0 / 1 Mastered · 1 Assisted · 0%");
    }
    await reset(startedTree, startedNode);
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _screen = await render(<Workspace />);
    await userEvent.click(page.getByTestId("learn-check-list-toggle"));
    await expect
      .element(page.getByTestId("learn-check-verifier"))
      .toHaveTextContent("Checked by: UI");
  });

  it("starts the Twin Rep from the lesson on any kind of module, ending Quick Help", async () => {
    await using _viewport = await widenViewport();
    const assistedNode: LearnNodeDocument = {
      ...NODE,
      status: "assisted",
      hintLevel: 3,
      lastCheck: {
        passed: true,
        exitCode: 0,
        output: "",
        truncated: false,
        usedDirenv: false,
        ranAt: "2026-11-28T00:05:00.000Z",
      },
      twinRep: {
        id: "twin-1",
        nodeSlug: "bevel",
        conceptTag: "bevel",
        prompt: "Bevel a second edge",
        status: "pending",
        createdAt: "2026-11-28T00:00:00.000Z",
        assistedPassAt: "2026-11-28T00:05:00.000Z",
      },
    };
    const quizNode: LearnNodeDocument = {
      ...assistedNode,
      kind: "quiz",
      handsOn: false,
      steps: undefined,
      quiz: {
        passThreshold: 1,
        questions: [
          {
            id: "apply-scale",
            kind: "single-choice",
            prompt: "What do you apply before beveling?",
            options: ["Rotation", "Scale"],
            correctIndices: [1],
            explanation: "Unapplied scale stretches the bevel unevenly.",
          },
        ],
      },
    };
    const assistedTree = (patch: Partial<LearnTreeSnapshot["nodes"][number]>) => {
      const tree = makeTree();
      return {
        ...tree,
        nodes: tree.nodes.map((node) => ({
          ...node,
          status: "assisted" as const,
          hasPendingTwinRep: true,
          ...patch,
        })),
      };
    };

    for (const [tree, node, handsOnCard] of [
      [assistedTree({}), assistedNode, true],
      [assistedTree({ kind: "quiz", hasQuiz: true, handsOn: false }), quizNode, false],
    ] as const) {
      const client = await reset(tree, node);
      const startTwinRep = vi.fn(async () => ({
        ok: true as const,
        data: {
          ...node,
          twinRep: { ...node.twinRep!, startedAt: "2026-11-28T00:06:00.000Z" },
        },
      }));
      Object.assign(client, { startTwinRep });
      setLearnQuickHelp({ courseId: "hard-surface", nodeSlug: "bevel" });
      useLearnStudioStore.getState().setLessonOpen(true);
      await using _screen = await render(<Workspace projectId={PROJECT} />);
      const lesson = page.getByTestId("learn-lesson-reader");

      const prompt = lesson.getByTestId("learn-twin-rep-prompt");
      await expect.element(prompt).toMatchTextContent(/Bevel a second edge/);
      expect(lesson.getByTestId("learn-hands-on-card").elements()).toHaveLength(
        handsOnCard ? 1 : 0,
      );
      await userEvent.click(prompt.getByRole("button", { name: "Start solo lap" }));
      expect(startTwinRep).toHaveBeenCalledWith({
        workspaceRoot: "/workspace/blender",
        courseId: "hard-surface",
        nodeSlug: "bevel",
      });
      expect(readLocalLearnQuickHelp()).toBeNull();
      await expect
        .element(prompt)
        .toMatchTextContent(/Solo lap running · redo it from memory, then Check/);
      expect(prompt.getByRole("button", { name: "Start solo lap" }).elements()).toHaveLength(0);
    }
  });

  it("separates project selector, collapsible project, and module sections in tree view and focuses on module check in lesson view", async () => {
    await reset();
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const details = page.getByTestId("learn-course-details");
    const project = details.getByRole("region", { name: "Project" });
    const module = details.getByRole("region", { name: "Node" });
    const projectToggle = project.getByTestId("learn-details-project-toggle");
    const moduleToggle = module.getByTestId("learn-details-module-toggle");
    const sections = [project, module].map((section) => section.element());
    expect(sections.map((section) => section.parentElement)).toEqual(
      sections.map(() => sections[0]!.parentElement),
    );
    expect(sections.map((section) => getComputedStyle(section).borderTopWidth)).toEqual([
      "0px",
      "1px",
    ]);

    await expect.element(workspaceHeader().getByRole("group", { name: "Library" })).toBeVisible();
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "true");
    await expect
      .element(project.getByRole("heading", { name: "Hard Surface Modeling" }))
      .not.toBeInTheDocument();
    await userEvent.click(projectToggle);
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "true");
    await expect
      .element(project.getByRole("heading", { name: "Hard Surface Modeling" }))
      .toBeVisible();
    await expect
      .element(project.getByRole("button", { name: "Course options" }))
      .not.toBeInTheDocument();

    const mastery = project.getByTestId("learn-details-mastery");
    await expect.element(mastery).toBeVisible();
    await expect
      .element(mastery.getByRole("progressbar", { name: "Course mastery" }))
      .toBeInTheDocument();
    expect(project.element().querySelector("section")).toBeNull();
    expect(getComputedStyle(mastery.element()).borderTopWidth).toBe("0px");

    await expect.element(module.getByRole("button", { name: "Open node" })).toBeVisible();
    await expect
      .element(module.getByRole("button", { name: /Start Hands-On/ }))
      .not.toBeInTheDocument();
    await expect.element(module.getByRole("button", { name: "Ask Tutor" })).not.toBeInTheDocument();
    await expect.element(module.getByTestId("learn-check-list-section")).not.toBeInTheDocument();
    await expect.element(module.getByTestId("learn-check-list-toggle")).not.toBeInTheDocument();
    await expect.element(module.getByTestId("learn-details-mastery")).not.toBeInTheDocument();
    await expect.element(details.getByTestId("learn-open-in")).not.toBeInTheDocument();
    await expect.element(details.getByTestId("learn-open-native-app")).not.toBeInTheDocument();
    await expect
      .element(details.getByRole("button", { name: "Change target app" }))
      .not.toBeInTheDocument();
    await expect
      .element(details.getByRole("button", { name: /^Reveal in / }))
      .not.toBeInTheDocument();

    // Project and Module collapse and expand independently (no accordion mutual exclusion).
    await userEvent.click(projectToggle);
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(module.getByRole("button", { name: "Open node" })).toBeVisible();

    await userEvent.click(moduleToggle);
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(projectToggle);
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(moduleToggle);
    await expect.element(projectToggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(moduleToggle).toHaveAttribute("aria-expanded", "true");

    // Opening a module hides Project + Mastery + the Module toggle and shows Ask Tutor + Check list.
    await userEvent.click(module.getByRole("button", { name: "Open node" }));
    await expect.element(workspaceHeader().getByRole("group", { name: "Library" })).toBeVisible();
    await expect.element(details.getByRole("region", { name: "Project" })).not.toBeInTheDocument();
    await expect
      .element(details.getByTestId("learn-details-project-toggle"))
      .not.toBeInTheDocument();
    await expect
      .element(details.getByTestId("learn-details-module-toggle"))
      .not.toBeInTheDocument();
    await expect.element(details.getByTestId("learn-details-mastery")).not.toBeInTheDocument();
    await expect.element(details.getByRole("button", { name: "Back to map" })).toBeVisible();
    await expect.element(module.getByRole("button", { name: /Start Hands-On/ })).toBeVisible();
    await expect.element(module.getByRole("group", { name: "Zoom level" })).not.toBeInTheDocument();
    await expect.element(module.getByRole("button", { name: "Ask Tutor" })).toBeVisible();
    const checkSection = module.getByTestId("learn-check-list-section");
    await expect.element(checkSection.getByTestId("learn-check-list-toggle")).toBeVisible();
    expect(getComputedStyle(checkSection.element()).borderTopWidth).toBe("0px");

    await userEvent.click(details.getByRole("button", { name: "Back to map" }));
    await expect
      .element(details.getByTestId("learn-details-project-toggle"))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(details.getByTestId("learn-details-module-toggle"))
      .toHaveAttribute("aria-expanded", "true");
    await expect.element(details.getByTestId("learn-details-mastery")).toBeVisible();
    await expect
      .element(module.getByRole("button", { name: /Start Hands-On/ }))
      .not.toBeInTheDocument();
    await expect.element(module.getByRole("button", { name: "Ask Tutor" })).not.toBeInTheDocument();
    await expect.element(module.getByTestId("learn-check-list-toggle")).not.toBeInTheDocument();
  });

  it("collapses the check list to its summary and pages long lists in", async () => {
    const steps = Array.from({ length: 8 }, (_, index) => ({
      id: `step-${index + 1}`,
      title: `Step ${index + 1}`,
      done: false,
    }));
    await reset(makeTree(), { ...NODE, steps });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    const toggle = page.getByTestId("learn-check-list-toggle");
    const list = page.getByTestId("learn-check-status");
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(page.getByTestId("learn-check-list-summary"))
      .toHaveTextContent("Not checked");
    await expect.element(list).not.toBeInTheDocument();

    await userEvent.click(toggle);
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
    await expect.poll(() => list.element().querySelectorAll("li").length).toBe(6);
    await userEvent.click(page.getByRole("button", { name: "Show 2 more" }));
    await expect.poll(() => list.element().querySelectorAll("li").length).toBe(8);
    await expect
      .element(page.getByRole("button", { name: /^Show \d+ more$/ }))
      .not.toBeInTheDocument();
    await expect.element(list).toHaveFocus();

    await userEvent.click(toggle);
    await expect.element(list).not.toBeInTheDocument();
  });

  it("keeps project and view controls available while details follow the map selection", async () => {
    await reset(
      { ...makeRouteTree(), dueReviewSlugs: ["basics"] },
      { ...NODE, slug: "basics", title: "Viewport Basics" },
    );
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Workspace projectId={PROJECT} initialNodeSlug="basics" followSelection />,
    );
    const details = page.getByTestId("learn-course-details");
    await expect.element(details.getByRole("heading", { name: "Viewport Basics" })).toBeVisible();
    await expect
      .element(details.getByTestId("learn-details-module-toggle"))
      .toHaveTextContent("Node");
    await expect
      .element(details.getByTestId("learn-details-badges"))
      .toMatchTextContent(/Mastered.*Review due/);
    await userEvent.click(details.getByTestId("learn-details-project-toggle"));
    await expect
      .element(details.getByTestId("learn-details-mastery"))
      .toHaveAccessibleName("Course mastery: 1 / 3 Mastered · 0 Assisted · 33% · 0/1 Side");
    const project = details.getByRole("region", { name: "Project" });
    await expect
      .element(project.getByRole("button", { name: "Course options" }))
      .not.toBeInTheDocument();

    const path = details.getByRole("region", { name: "Path" });
    await expect
      .element(path.getByTestId("learn-details-path-toggle"))
      .toHaveAttribute("aria-expanded", "true");
    const recommended = path.getByRole("button", { name: /Recommended path/ });
    await expect.element(recommended).toHaveAttribute("aria-current", "true");
    await expect.element(recommended).toMatchTextContent(/1 of 3 done/);
    const progress = recommended.getByTestId("learn-route-progress");
    expect(progress.element().children).toHaveLength(3);
    expect(progress.element().querySelectorAll("[data-done]")).toHaveLength(1);
    const next = project.getByTestId("learn-details-next");
    await expect.element(next).toHaveTextContent("Continue: Bevel & Weighted Normals");
    const pathBox = recommended.element().getBoundingClientRect();
    const nextBox = next.element().getBoundingClientRect();
    expect(Math.abs(nextBox.left - pathBox.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(nextBox.right - pathBox.right)).toBeLessThanOrEqual(1);
    await expect.element(page.getByTestId("learn-route-card")).not.toBeInTheDocument();

    await userEvent.click(recommended);
    await expect.element(next).toHaveTextContent("Up next: Bevel & Weighted Normals");
    await showGraph();
    await expect.element(path).not.toBeInTheDocument();
    await expect
      .element(details.getByTestId("learn-details-module-toggle"))
      .not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: /^Quick Tips, / }));
    await userEvent.click(page.getByRole("button", { name: "Hide course details" }));
    await userEvent.click(workspaceHeader().getByRole("button", { name: "Path" }));
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBe("boolean");
    await expect
      .element(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByText("Filters", { exact: true })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Open details" }));
    await expect.element(details.getByTestId("learn-details-module-toggle")).toBeVisible();
  });

  it("continues the recommended path from the details card", async () => {
    using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-07T00:01:00.000Z"));
    await reset(
      {
        ...makeRouteTree(),
        verificationTier: "tier2-causal-model",
        lastSessionHandoff: {
          nodeSlug: "bevel",
          summary: "Revealed hint 4/4 on Bevel",
          updatedAt: "2026-12-07T00:00:00.000Z",
        },
      },
      { ...NODE, verificationTier: "tier1-executable" },
    );
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const project = page.getByTestId("learn-course-details").getByRole("region", {
      name: "Project",
    });
    await userEvent.click(project.getByTestId("learn-details-project-toggle"));
    await expect
      .element(project.getByTestId("learn-details-next"))
      .toHaveTextContent("Continue: Bevel & Weighted Normals");
    const details = page.getByTestId("learn-course-details");
    expect(details.element().textContent).not.toMatch(
      /Tier 1: Executable|Tier 2: Causal Model|Concept check|Checked by running|Revealed hint/,
    );
    await expect.element(details.getByRole("button", { name: /^Resume/ })).not.toBeInTheDocument();
    await userEvent.click(project.getByTestId("learn-details-next"));
    await expect.poll(() => useLearnStudioStore.getState().activeRouteGoalSlug).toBe("boolean");
    await expect.poll(() => useLearnStudioStore.getState().lessonOpen).toBe(true);
    await expect.element(page.getByTestId("learn-lesson-reader")).toBeVisible();
  });

  it("can resume a different unfinished step below the recommended path", async () => {
    using _now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-07T00:01:00.000Z"));
    await reset(
      {
        ...makeRouteTree(),
        lastSessionHandoff: {
          nodeSlug: "tips",
          summary: "Revealed hint 4/4 on Quick Tips",
          updatedAt: "2026-12-07T00:00:00.000Z",
        },
      },
      { ...NODE, slug: "tips", title: "Quick Tips" },
    );
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} followSelection />);
    const details = page.getByTestId("learn-course-details");
    await userEvent.click(details.getByTestId("learn-details-project-toggle"));
    const next = details.getByTestId("learn-details-next");
    await expect.element(next).toHaveTextContent("Continue: Bevel & Weighted Normals");
    const resume = details.getByRole("button", { name: "Resume Quick Tips" });
    await expect.element(resume).toBeVisible();
    expect(next.element().nextElementSibling).toBe(resume.element());
    expect(details.element().textContent).not.toMatch(/Resume lesson|Revealed hint/);
    await userEvent.click(resume);
    await expect.element(page.getByTestId("learn-lesson-reader")).toBeVisible();
    await expect.element(details.getByRole("heading", { name: "Quick Tips" })).toBeVisible();
  });

  it("congratulates a finished route in the details card and offers what comes next", async () => {
    await reset(makeRouteTree(), { ...NODE, slug: "basics", title: "Viewport Basics" });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} followSelection />);
    const project = page.getByTestId("learn-course-details").getByRole("region", {
      name: "Project",
    });
    await userEvent.click(project.getByTestId("learn-details-project-toggle"));
    await expect.element(project.getByTestId("learn-details-next")).toBeVisible();
    act(() => useLearnStudioStore.getState().setActiveRouteGoalSlug("basics"));
    const path = page.getByTestId("learn-course-details").getByRole("region", { name: "Path" });
    const complete = path.getByTestId("learn-route-complete");
    await expect.element(complete.getByText("You reached Viewport Basics.")).toBeVisible();
    await expect.element(project.getByTestId("learn-details-next")).not.toBeInTheDocument();
    const custom = path.getByRole("button", { name: /Route to Viewport Basics/ });
    await expect.element(custom).toHaveAttribute("aria-current", "true");
    expect(
      custom.getByTestId("learn-route-progress").element().querySelectorAll("[data-done]"),
    ).toHaveLength(1);
    await expect.element(path.getByRole("button", { name: /Recommended path/ })).toBeVisible();
    await userEvent.click(complete.getByRole("button", { name: "Explore side paths (1)" }));
    await expect.element(path).not.toBeInTheDocument();
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBe("basics");
    await expect
      .element(page.getByRole("button", { name: /^Quick Tips, / }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.click(workspaceHeader().getByRole("button", { name: "Path" }));
    await expect.element(custom).toHaveAttribute("aria-current", "true");
    await followRecommended();
    await expect.element(complete).not.toBeInTheDocument();
  });

  it("welcomes the learner back once after a long break, with reviews optional", async () => {
    const greetedKey = "heurel:learn-map-greeted";
    localStorage.removeItem(greetedKey);
    const away: LearnTreeSnapshot = {
      ...makeRouteTree(),
      dueReviewSlugs: ["basics"],
      lastSessionHandoff: {
        nodeSlug: "basics",
        summary: "Framed the viewport.",
        updatedAt: "2020-01-01T00:00:00.000Z",
      },
    };
    await reset(away, { ...NODE, slug: "bevel" });
    await using _viewport = await widenViewport();
    await using screen = await render(<Workspace projectId={PROJECT} />);
    const project = page.getByTestId("learn-course-details").getByRole("region", {
      name: "Project",
    });
    await userEvent.click(project.getByTestId("learn-details-project-toggle"));
    const welcome = project.getByTestId("learn-details-welcome");
    await expect
      .element(welcome)
      .toHaveTextContent("Welcome back · Last time: Viewport Basics (Mastered)");
    expect(project.element().textContent).not.toMatch(/streak|missed/i);
    await expect
      .element(project.getByTestId("learn-details-next"))
      .toHaveTextContent("Continue: Bevel & Weighted Normals");
    await userEvent.click(project.getByRole("button", { name: "1 quick review first · 1 min" }));
    expect(useLearnStudioStore.getState().selectedFilter).toBe("due");
    await expect.element(welcome).not.toBeInTheDocument();

    // Coming back to the same break doesn't greet again.
    await screen.unmount();
    await using _again = await render(<Workspace projectId={PROJECT} />);
    await userEvent.click(page.getByTestId("learn-details-project-toggle"));
    await expect.element(page.getByTestId("learn-details-next")).toBeVisible();
    expect(page.getByTestId("learn-details-welcome").elements()).toHaveLength(0);
    localStorage.removeItem(greetedKey);
  });

  it("opens a lesson on the center stage with steps and Ask Tutor in course details", async () => {
    const tree = makeTree("guided");
    const verificationTier = "tier1-executable";
    await reset(
      { ...tree, nodes: [{ ...tree.nodes[0]!, verificationTier }] },
      {
        ...NODE,
        verificationTier,
        assessmentCapability: {
          verificationTier,
          hasExecutableCheck: true,
          hasFileCheck: false,
          hasTwinCheck: false,
          hasVisualCheck: false,
        },
      },
    );
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const details = page.getByTestId("learn-course-details");
    const pathView = workspaceHeader().getByRole("button", { name: "Path" });
    await expect.element(pathView).toHaveAttribute("aria-pressed", "true");
    await expect.element(details.getByTestId("learn-map-footer")).toBeVisible();
    const openLesson = details.getByRole("button", { name: "Open node" });
    await expect.element(openLesson).toBeVisible();
    await expect
      .element(details.getByRole("button", { name: "Ask Tutor" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("group", { name: "Zoom level" })).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Open Bevel & Weighted Normals" }));
    const reader = page.getByTestId("learn-lesson-reader");
    await expect.element(reader).toBeVisible();
    await expect.element(workspaceHeader().getByLabelText("Course view")).not.toBeInTheDocument();
    await expect.element(page.getByTestId("learn-map-footer")).not.toBeInTheDocument();
    await expect.element(reader.getByRole("button", { name: "Ask Tutor" })).not.toBeInTheDocument();
    await expect.element(openLesson).not.toBeInTheDocument();
    await expect.element(details.getByRole("button", { name: "Ask Tutor" })).toBeVisible();
    await expect
      .element(details.getByRole("region", { name: "Select project" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Hide course details" }));
    await expect.element(details).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Show course details" }));
    await expect.element(details).toBeVisible();

    expect(reader.getByTestId("learn-lesson-toolbar").elements()).toHaveLength(0);
    expect(reader.getByRole("group", { name: "Zoom level" }).elements()).toHaveLength(0);
    // The scroller spans the stage so its scrollbar sits on the right edge, under the card;
    // only the prose inside it keeps clear of the card.
    const readerBox = (reader.element() as HTMLElement).getBoundingClientRect();
    const detailsBox = (details.element() as HTMLElement).getBoundingClientRect();
    expect(readerBox.right).toBeGreaterThan(detailsBox.right);
    expect(
      (reader.element() as HTMLElement).style.getPropertyValue("--learn-lesson-inset-right"),
    ).toBe("");
    const content = reader.getByTestId("learn-lesson-content").element() as HTMLElement;
    expect(content.className).toContain("md:pe-(--learn-lesson-inset-right)");
    expect(content.style.getPropertyValue("--learn-lesson-inset-right")).not.toBe("");
    expect(Number.parseFloat(getComputedStyle(content).paddingRight)).toBeGreaterThanOrEqual(
      readerBox.right - detailsBox.left,
    );

    // The lesson always reads at full material: no zoom tabs on the card.
    expect(details.getByRole("group", { name: "Zoom level" }).elements()).toHaveLength(0);
    await expect
      .element(details.getByTestId("learn-details-cue"))
      .toHaveTextContent("Even chamfers.");
    const step = details.getByTestId("learn-lesson-step");
    await expect.element(step).toBeVisible();
    const checkToggle = details.getByTestId("learn-check-list-toggle");
    await expect.element(checkToggle).toBeVisible();
    const back = details.getByRole("button", { name: "Back to map" });
    await expect.element(back).toBeVisible();
    const title = details.getByRole("heading", { name: "Bevel & Weighted Normals" });
    const handsOn = details.getByRole("button", { name: /Start Hands-On/ });
    await expect.element(handsOn).toBeVisible();
    const handsOnBox = handsOn.element().getBoundingClientRect();
    const tutorBox = details
      .getByRole("button", { name: "Ask Tutor" })
      .element()
      .getBoundingClientRect();
    expect(Math.abs(handsOnBox.left - tutorBox.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(handsOnBox.right - tutorBox.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(handsOnBox.height - tutorBox.height)).toBeLessThanOrEqual(1);
    expect(back.element().getBoundingClientRect().bottom).toBeLessThan(
      title.element().getBoundingClientRect().top,
    );
    expect(title.element().getBoundingClientRect().bottom).toBeLessThan(handsOnBox.top);
    expect(handsOnBox.bottom).toBeLessThan(checkToggle.element().getBoundingClientRect().top);
    expect(checkToggle.element().getBoundingClientRect().bottom).toBeLessThan(
      step.element().getBoundingClientRect().top,
    );

    await userEvent.click(back);
    await expect.element(pathView).toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByTestId("learn-skill-tree")).toBeVisible();
    await expect.element(reader).not.toBeInTheDocument();
    await expect.element(openLesson).toBeVisible();

    await expect
      .element(details.getByRole("group", { name: "Zoom level" }))
      .not.toBeInTheDocument();
    await expect
      .element(details.getByRole("button", { name: "Ask Tutor" }))
      .not.toBeInTheDocument();
  });

  it("renders lesson material as long-form reading with callouts, self-checks, workspace images, and a Quick reference", async () => {
    await reset(makeTree("guided"), {
      ...NODE,
      hasSheet: true,
      zoomContent: {
        material: [
          "# Bevel",
          "",
          "> [!WARNING]",
          "> Apply scale before beveling.",
          "",
          "<details><summary>Predict the chamfer</summary>",
          "",
          "Even on every edge.",
          "",
          "</details>",
          "",
          "![Memory diagram](course/nodes/bevel/diagram.png)",
        ].join("\n"),
        sheet: "- Apply scale first",
        cue: "Even chamfers.",
      },
    });
    const pixel =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
    const hostImageUrl = vi.fn((path: string) => `${pixel}#${path}`);
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <HostImageUrlContext value={hostImageUrl}>
        <Workspace projectId={PROJECT} />
      </HostImageUrlContext>,
    );

    await userEvent.click(page.getByRole("button", { name: "Open Bevel & Weighted Normals" }));
    const reader = page.getByTestId("learn-lesson-reader");
    await expect.element(reader).toBeVisible();
    const lessonMarkdown = () => reader.element().querySelector(".learn-lesson-markdown");
    await expect.element(reader.getByText("Apply scale before beveling.")).toBeVisible();
    expect(lessonMarkdown()?.classList.contains("learn-article-markdown")).toBe(true);
    expect(reader.element().querySelector('[data-markdown-alert="warning"]')).not.toBeNull();
    expect(reader.element().querySelector("[data-markdown-details]")?.textContent).toContain(
      "Predict the chamfer",
    );
    await expect.element(reader.getByAltText("Memory diagram")).toBeInTheDocument();
    expect(hostImageUrl).toHaveBeenCalledWith("/workspace/blender/course/nodes/bevel/diagram.png");

    // Guided depth leads with the material, so the author's Quick reference starts collapsed.
    const quickReference = reader.getByTestId("learn-quick-reference");
    const toggle = quickReference.getByRole("button", { name: "Quick reference" });
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(reader.getByText("Apply scale first")).not.toBeInTheDocument();
    await userEvent.click(toggle);
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
    await expect.element(reader.getByText("Apply scale first")).toBeVisible();
    await userEvent.click(toggle);
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(reader.getByText("Apply scale first")).not.toBeInTheDocument();
  });

  it("switches a simplified part, and takes the switch back when it is not saved", async () => {
    const first = "Utilise the interval preceding replenishment.";
    const second = "Then anticipate the subsequent delivery.";
    const original = `${first}\n\n${second}`;
    const material = `# Bevel\n\n${original}\n\nCount the boxes.\n`;
    const start = material.indexOf(original);
    const record: LearnSimplification = {
      id: "simplified-1",
      courseId: NODE.courseId,
      nodeSlug: NODE.slug,
      scope: "section",
      anchor: { text: original, start, end: start + original.length, prefix: "", suffix: "" },
      simplifiedMarkdown: "Wait for the new boxes.",
      hardTerms: [],
      active: true,
      createdAt: "2026-12-30T00:00:00.000Z",
    };
    const client = await reset(makeTree("guided"), {
      ...NODE,
      zoomContent: { ...NODE.zoomContent, material },
    });
    rpc.canSimplify = true;
    const save = vi.fn<LearnStudioRpcClient["setSimplificationActive"]>();
    rpc.client = {
      ...client,
      listSimplifications: async () => ({ ok: true, data: [record] }),
      setSimplificationActive: save,
    };
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const reader = page.getByTestId("learn-lesson-reader");
    // The controls stand in the same paragraph.
    await expect.element(reader.getByText(/^Wait for the new boxes\./)).toBeVisible();
    await expect.element(reader.getByText(first)).not.toBeInTheDocument();

    save.mockResolvedValue({ ok: true, data: { ...record, active: false } });
    const showOriginal = reader.getByRole("button", { name: "Show original" });
    (showOriginal.element() as HTMLElement).focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(reader.getByText(/^Then anticipate/)).toBeVisible();
    const showSimpler = reader.getByRole("button", { name: "Show simpler" });
    // The original has one paragraph more, so this is another button in another place.
    await expect.element(showSimpler).toHaveFocus();

    save.mockResolvedValue({ ok: false, code: "unavailable", message: "Not saved." });
    await userEvent.click(showSimpler);
    await expect.element(reader.getByRole("alert")).toHaveTextContent("Not saved.");
    await expect.element(reader.getByText(first)).toBeVisible();
    expect(save.mock.calls.map(([{ active }]) => active)).toEqual([false, true]);
  });

  it("reads all notes on one page, copies them, and goes to a passage once", async () => {
    const passage = "Apply scale before beveling.";
    const hidden = "Two loops hold the edge.";
    const material = `# Bevel\n\n${"A long introduction.\n\n".repeat(60)}${passage}\n\n<details>\n<summary>Answer</summary>\n\n${hidden}\n\n</details>\n`;
    const start = material.indexOf(passage);
    const at = "2026-12-30T00:00:00.000Z";
    const common = { courseId: NODE.courseId, createdAt: at, updatedAt: at };
    const beside: LearnLessonNote = {
      ...common,
      id: "note-beside",
      kind: "note",
      nodeSlug: NODE.slug,
      anchor: { text: passage, start, end: start + passage.length, prefix: "", suffix: "" },
      body: "Ctrl + A does this",
      isPrivate: true,
    };
    const hiddenStart = material.indexOf(hidden);
    const inClosedPart: LearnLessonNote = {
      ...beside,
      id: "note-hidden",
      anchor: {
        ...beside.anchor!,
        text: hidden,
        start: hiddenStart,
        end: hiddenStart + hidden.length,
      },
      body: "Ask about loops",
    };
    const journal: LearnNoteRecord = {
      ...common,
      id: "journal-1",
      kind: "journal",
      entryKind: "mission",
      body: "Make a game prop",
      isPrivate: false,
    };
    const [base] = makeTree().nodes;
    const client = await reset(
      makeTree("guided", {
        clusters: [{ id: "edges", title: "Edge Flow", color: "amber" }],
        nodes: [{ ...base!, cluster: "edges" }],
      }),
      { ...NODE, zoomContent: { ...NODE.zoomContent, material } },
    );
    rpc.canUseNotebook = true;
    rpc.client = {
      ...client,
      listNotes: async () => ({ ok: true, data: [beside, inClosedPart] }),
      getNotebook: async () => ({
        ok: true,
        data: {
          courseId: NODE.courseId,
          courseTitle: "Blender",
          items: [journal, beside, inClosedPart],
        },
      }),
    };
    const copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} initialView="map" />);

    await userEvent.click(page.getByRole("button", { name: "Notebook 3" }));
    const notebook = page.getByTestId("learn-notebook");
    await expect.element(notebook.getByText("Make a game prop")).toBeVisible();
    await userEvent.click(notebook.getByRole("button", { name: "Copy as Markdown" }));
    await userEvent.click(notebook.getByRole("button", { name: "Copy shared only" }));
    await expect.poll(() => copied.mock.calls.at(-1)?.[0]).toContain("Make a game prop");
    expect(copied.mock.calls.at(-1)?.[0]).not.toContain("Ctrl + A");

    await userEvent.click(notebook.getByRole("button", { name: "Edge Flow 2 notes" }));
    await expect.element(notebook.getByText("Ctrl + A does this")).not.toBeInTheDocument();
    await userEvent.fill(notebook.getByRole("searchbox"), "ctrl scale");
    await expect.element(notebook.getByText("Ctrl + A does this")).toBeVisible();
    await expect.element(notebook.getByText("Make a game prop")).not.toBeInTheDocument();

    await userEvent.click(notebook.getByRole("button", { name: /Ctrl \+ A does this/ }));
    const reader = page.getByTestId("learn-lesson-reader");
    await expect.element(reader.getByText(passage)).toBeInViewport();
    await expect.element(reader.getByRole("button", { name: "Close card" })).toBeVisible();

    // The learner scrolls on, and later changes of the page do not take them back.
    const viewport = reader.element().querySelector('[data-slot="scroll-area-viewport"]')!;
    const close = reader.getByRole("button", { name: "Close card" }).element() as HTMLElement;
    viewport.scrollTop = 0;
    // A real click would scroll to the button first.
    close.click();
    await expect
      .element(reader.getByRole("button", { name: "Close card" }))
      .not.toBeInTheDocument();
    expect(viewport.scrollTop).toBeLessThan(200);

    // A closed part of the lesson has no passage to scroll to, but the card still opens.
    await userEvent.click(page.getByRole("button", { name: "Back to map" }).first());
    await userEvent.click(page.getByRole("button", { name: "Notebook 3" }));
    await userEvent.fill(notebook.getByRole("searchbox"), "loops");
    await userEvent.click(notebook.getByRole("button", { name: /Ask about loops/ }));
    await expect.element(reader.getByRole("button", { name: "Close card" })).toBeVisible();
  });

  it("opens the place that a tutor's link names, or says that it is gone", async () => {
    const passage = "Apply scale before beveling.";
    const material = `# Bevel\n\n${"A long introduction.\n\n".repeat(60)}${passage}\n`;
    const journal: LearnNoteRecord = {
      id: "journal-1",
      courseId: NODE.courseId,
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:00.000Z",
      kind: "journal",
      entryKind: "mission",
      body: "Make a game prop",
      isPrivate: false,
    };
    const client = await reset(makeTree(), {
      ...NODE,
      zoomContent: { ...NODE.zoomContent, material },
    });
    const notebookData = Promise.withResolvers<void>();
    rpc.canUseNotebook = true;
    rpc.client = {
      ...client,
      listNotes: async () => ({ ok: true, data: [] }),
      getNotebook: async () => {
        await notebookData.promise;
        return {
          ok: true,
          data: { courseId: NODE.courseId, courseTitle: "Blender", items: [journal] },
        };
      },
    };
    tutor.canUseTutor = true;
    const reply = [
      `[The rule](heurel-learn://lesson/${NODE.slug}?p=61)`,
      "[Your goal](heurel-learn://note/journal-1)",
      "[Old lesson](heurel-learn://lesson/no-such-lesson)",
    ].join("\n\n");
    tutor.reply = <ChatMarkdown text={reply} cwd={undefined} />;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} initialView="map" />);

    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    const chat = page.getByTestId("learn-chat-room");
    const reader = page.getByTestId("learn-lesson-reader");
    // The answer for the note comes after the learner chose something else.
    await userEvent.click(chat.getByRole("button", { name: "Your goal" }));
    await userEvent.click(chat.getByRole("button", { name: "The rule" }));
    await expect.element(reader.getByText(passage)).toBeInViewport();
    notebookData.resolve();
    await notebookData.promise;
    await expect.element(reader.getByText(passage)).toBeInViewport();

    await userEvent.click(chat.getByRole("button", { name: "Your goal" }));
    const notebook = page.getByTestId("learn-notebook");
    await expect.element(notebook.getByText("Make a game prop")).toBeInViewport();
    await expect.poll(() => document.activeElement?.textContent).toContain("Make a game prop");

    await userEvent.click(chat.getByRole("button", { name: "Old lesson" }));
    await expect
      .element(chat.getByRole("status"))
      .toHaveTextContent("That place isn't in this course anymore.");
    await expect.element(notebook).toBeVisible();

    // A tutor that covers the lesson makes room for it, first as large as it gets.
    await userEvent.click(page.getByRole("button", { name: "Maximize panel" }));
    await userEvent.click(chat.getByRole("button", { name: "The rule" }));
    await expect.element(reader.getByText(passage)).toBeInViewport();
    await expect.element(page.getByRole("button", { name: "Maximize panel" })).toBeVisible();
    await page.viewport(800, 900);
    await userEvent.click(chat.getByRole("button", { name: "The rule" }));
    await expect.element(chat).not.toBeInTheDocument();
    await expect.element(reader.getByText(passage)).toBeInViewport();
  });

  it("starts a course from chosen notes, and uses a private one only after a yes", async () => {
    const at = "2026-12-30T00:00:00.000Z";
    const noteOf = (id: string, body: string, isPrivate: boolean): LearnNoteRecord => ({
      id,
      kind: "note",
      courseId: NODE.courseId,
      nodeSlug: NODE.slug,
      body,
      isPrivate,
      createdAt: at,
      updatedAt: at,
    });
    const client = await reset(makeTree(), NODE);
    const createDraftFromNotes = vi.fn<LearnStudioRpcClient["createDraftFromNotes"]>(async () => ({
      ok: true,
      data: {
        id: "draft-1",
        revision: 2,
        phase: "drafting",
        sources: [],
        linkedCourses: [],
        createdAt: at,
        updatedAt: at,
      },
    }));
    createDraftFromNotes.mockResolvedValueOnce({
      ok: false,
      code: "unavailable",
      message: "Try again later",
    });
    rpc.canUseNotebook = true;
    rpc.client = {
      ...client,
      createDraftFromNotes,
      listNotes: async () => ({ ok: true, data: [] }),
      getNotebook: async () => ({
        ok: true,
        data: {
          courseId: NODE.courseId,
          courseTitle: "Blender",
          items: [
            noteOf("note-shared", "Scale first", false),
            noteOf("note-own", "I forget this", true),
            noteOf("note-other", "Try two loops", false),
          ],
        },
      }),
    };
    await using _viewport = await widenViewport();
    await using screen = await render(<Workspace projectId={PROJECT} initialView="map" />, {
      router: "/learn",
    });

    await userEvent.click(page.getByRole("button", { name: "Notebook 3" }));
    const notebook = page.getByTestId("learn-notebook");
    await userEvent.click(notebook.getByRole("button", { name: "Select notes" }));
    await userEvent.click(notebook.getByRole("checkbox", { name: /Scale first/ }));
    await userEvent.click(notebook.getByRole("checkbox", { name: /I forget this/ }));
    await expect.element(notebook.getByText("2 selected")).toBeVisible();
    await userEvent.click(notebook.getByRole("button", { name: "New course from notes" }));
    expect(createDraftFromNotes).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Include private notes" }));
    await expect.element(notebook.getByRole("alert")).toHaveTextContent("Try again later");
    expect(createDraftFromNotes).toHaveBeenLastCalledWith(
      expect.objectContaining({
        noteIds: ["note-shared", "note-own"],
        privateNoteIds: ["note-own"],
      }),
    );

    await userEvent.click(notebook.getByRole("button", { name: "New course from notes" }));
    await userEvent.click(page.getByRole("button", { name: "Create without private notes" }));
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/learn/new"));
    expect(createDraftFromNotes).toHaveBeenCalledTimes(2);
    expect(createDraftFromNotes).toHaveBeenLastCalledWith(
      expect.objectContaining({ noteIds: ["note-shared"], privateNoteIds: [] }),
    );
  });

  it("keeps the Quick reference collapsed after the article body at Standard depth", async () => {
    await reset(makeTree("standard"), {
      ...NODE,
      hasSheet: true,
      zoomContent: { ...NODE.zoomContent, sheet: "- Scale first, then bevel" },
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const reader = page.getByTestId("learn-lesson-reader");
    await expect
      .element(reader.getByRole("button", { name: "Quick reference" }))
      .toHaveAttribute("aria-expanded", "false");
    const body = reader.element().querySelector(".learn-lesson-markdown")!;
    const card = reader.getByTestId("learn-quick-reference").element();
    expect(body.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("leaves out the Quick reference when the sheet is only derived from the material", async () => {
    await reset(makeTree("standard"), NODE);
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const reader = page.getByTestId("learn-lesson-reader");
    await expect
      .element(reader.getByRole("heading", { level: 1, name: "Bevel & Weighted Normals" }))
      .toBeVisible();
    expect(reader.getByTestId("learn-quick-reference").elements()).toHaveLength(0);
  });

  it("heads an article with its cluster and reading time, then offers its practice and the next step", async () => {
    const [base] = makeTree().nodes;
    const article = {
      ...base!,
      kind: "article" as const,
      handsOn: false,
      hasCheck: false,
      cluster: "edges",
    };
    const tree = makeTree("standard", {
      clusters: [{ id: "edges", title: "Edge Flow", color: "amber" }],
      nodes: [
        article,
        {
          ...base!,
          slug: "bevel-lab",
          title: "Bevel Lab",
          kind: "hands-on",
          companionOf: "bevel",
          prerequisites: ["bevel"],
        },
        { ...article, slug: "boolean", title: "Clean Boolean Cutouts", prerequisites: ["bevel"] },
      ],
    });
    const client = await reset(tree, {
      ...NODE,
      kind: "article",
      handsOn: false,
      hasCheck: false,
      steps: undefined,
      cluster: "edges",
      summary: "Even chamfers come from applied scale.",
      zoomContent: {
        ...NODE.zoomContent,
        material: ["# Bevel", "", "word ".repeat(440).trim()].join("\n"),
      },
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} followSelection />);

    const reader = page.getByTestId("learn-lesson-reader");
    const header = reader.getByTestId("learn-article-header");
    await expect
      .element(header.getByTestId("learn-article-eyebrow"))
      .toHaveTextContent("Edge Flow · Article · 2 min read");
    await expect
      .element(header.getByRole("heading", { level: 1, name: "Bevel & Weighted Normals" }))
      .toBeVisible();
    await expect.element(header.getByText("Even chamfers come from applied scale.")).toBeVisible();
    // The material's own title gives way to the header's.
    await expect
      .element(reader.getByRole("heading", { name: "Bevel", exact: true }))
      .not.toBeInTheDocument();

    const pager = reader.getByTestId("learn-lesson-pager");
    await expect
      .element(pager.getByRole("button", { name: "Your turn Bevel Lab" }))
      .toHaveAttribute("data-primary", "true");
    await expect
      .element(reader.getByTestId("learn-article-keep"))
      .toHaveTextContent("Keep this · Even chamfers.");

    const viewport = () =>
      reader.element().querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    viewport().scrollTop = viewport().scrollHeight;
    await expect.poll(() => viewport().scrollTop).toBeGreaterThan(0);
    await userEvent.click(pager.getByRole("button", { name: "Up next Clean Boolean Cutouts" }));
    await expect.poll(() => readNodeSlugs(client).at(-1)).toBe("boolean");
    expect(client.markRead).toHaveBeenCalledWith(expect.objectContaining({ nodeSlug: "bevel" }));
    // The next article opens at its top, not where the last one was left.
    await expect.poll(() => viewport().scrollTop).toBe(0);
  });

  it("goes back to the map from a lesson with Esc", async () => {
    await reset();
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const reader = page.getByTestId("learn-lesson-reader");
    await expect.element(reader).toBeVisible();
    await expect.element(reader.getByRole("button", { name: "Back to map" })).toBeVisible();

    (document.activeElement as HTMLElement | null)?.blur();
    await userEvent.keyboard("{Escape}");
    await expect.element(reader).not.toBeInTheDocument();
    expect(useLearnStudioStore.getState().lessonOpen).toBe(false);
  });

  it("pages a hands-on node back to its article and on to the next step", async () => {
    const [base] = makeTree().nodes;
    const tree = makeTree("standard", {
      nodes: [
        {
          ...base!,
          slug: "intro",
          title: "Why Bevels",
          kind: "article",
          hasCheck: false,
          handsOn: false,
        },
        { ...base!, kind: "hands-on", companionOf: "intro", prerequisites: ["intro"] },
        {
          ...base!,
          slug: "boolean",
          title: "Clean Boolean Cutouts",
          kind: "article",
          hasCheck: false,
          handsOn: false,
          prerequisites: ["bevel"],
        },
      ],
    });
    await reset(tree, { ...NODE, kind: "hands-on", companionOf: "intro" });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const pager = page.getByTestId("learn-lesson-reader").getByTestId("learn-lesson-pager");
    await expect.element(pager.getByRole("button", { name: "Reread Why Bevels" })).toBeVisible();
    await expect
      .element(pager.getByRole("button", { name: "Up next Clean Boolean Cutouts" }))
      .not.toHaveAttribute("data-primary");
    await expect.element(pager.getByTestId("learn-back-to-map")).toBeVisible();
  });

  it("shows the module's cue, kind, and cluster on the details card", async () => {
    await reset(
      makeTree("standard", {
        clusters: [{ id: "edges", title: "Edge Flow", color: "amber" }],
        nodes: makeTree().nodes.map((node) => ({ ...node, kind: "hands-on", cluster: "edges" })),
      }),
    );
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const details = page.getByTestId("learn-course-details");
    await expect
      .element(details.getByTestId("learn-details-cue"))
      .toHaveTextContent("Even chamfers.");
    await expect.element(details.getByTestId("learn-details-kind")).toHaveTextContent("Practice");
    await expect
      .element(details.getByTestId("learn-details-cluster"))
      .toHaveTextContent("Edge Flow");
    expect(details.getByRole("group", { name: "Zoom level" }).elements()).toHaveLength(0);
  });

  it("explains the cognitiveType mastery rule and why a passed widget check kept a node active", async () => {
    const conceptNode: LearnNodeDocument = {
      ...NODE,
      cognitiveType: "concept",
      lastCheck: {
        passed: true,
        exitCode: 0,
        output: "Every row balances.",
        truncated: false,
        usedDirenv: false,
        ranAt: "2026-12-07T00:00:00.000Z",
        verifier: "widget",
      },
    };
    await reset(
      makeTree("standard", {
        nodes: makeTree().nodes.map((node) =>
          node.slug === "bevel" ? { ...node, cognitiveType: "concept" as const } : node,
        ),
      }),
      conceptNode,
    );
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const details = page.getByTestId("learn-course-details");
    await expect
      .element(details.getByTestId("learn-mastery-rule"))
      .toHaveTextContent("Tutor feedback is provisional. Only verified work earns Mastery.");
    await expect
      .element(details.getByTestId("learn-mastery-mismatch"))
      .toHaveTextContent("Passed. Mastery still needs independent evidence.");
    // The lesson leaves the rule to the details card beside it.
    expect(document.querySelectorAll("[data-testid=learn-mastery-rule]")).toHaveLength(1);
  });

  it("grades a quiz node in the lesson and records a passing attempt as its check", async () => {
    const quizNode: LearnNodeDocument = {
      ...NODE,
      kind: "quiz",
      quiz: {
        passThreshold: 0.8,
        questions: [
          {
            id: "apply-scale",
            kind: "single-choice",
            prompt: "What do you apply before beveling?",
            options: ["Rotation", "Scale", "Location"],
            correctIndices: [1],
            explanation: "Unapplied scale stretches the bevel unevenly.",
            misconceptionTag: "scale-ignored",
          },
          {
            id: "clean-tools",
            kind: "multi-choice",
            prompt: "Which keep chamfers even?",
            options: ["Weighted normals", "Subdivide all", "Applied scale"],
            correctIndices: [0, 2],
            explanation: "Both keep shading and widths consistent.",
          },
          {
            id: "why-segments",
            kind: "short-answer",
            prompt: "Why use more than one bevel segment?",
            sampleAnswer: "Extra segments round the edge so it catches light.",
            explanation: "One segment reads as a flat chamfer.",
          },
        ],
      },
    };
    const client = await reset(
      makeTree("standard", {
        nodes: makeTree().nodes.map((node) => ({ ...node, kind: "quiz", hasQuiz: true })),
      }),
      quizNode,
    );
    const recordExternalCheck = vi.fn(async () => ({
      ok: true as const,
      data: {
        ...quizNode,
        status: "owned" as const,
        lastCheck: {
          passed: true,
          exitCode: 0,
          output: "Quiz: 3/3 correct (100%), pass mark 80%.",
          truncated: false,
          usedDirenv: false,
          ranAt: "2026-12-15T10:00:00.000Z",
          verifier: "quiz" as const,
          score: 1,
        },
        quizAttempts: [
          {
            ranAt: "2026-12-15T10:00:00.000Z",
            passed: true,
            answers: [
              { questionId: "apply-scale", passed: true, answer: "Scale" },
              {
                questionId: "clean-tools",
                passed: true,
                answer: "Weighted normals; Applied scale",
              },
              { questionId: "why-segments", passed: true, answer: "It rounds the edge." },
            ],
          },
        ],
      },
    }));
    Object.assign(client, { recordExternalCheck });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const quiz = page.getByTestId("learn-quiz");
    await expect.element(quiz).toBeVisible();
    await expect
      .element(quiz.getByTestId("learn-quiz-progress"))
      .toHaveTextContent("Question 1 of 3");
    const check = quiz.getByRole("button", { name: "Check answer" });
    await expect.element(check).toBeDisabled();

    await userEvent.click(quiz.getByRole("radio", { name: "Scale" }));
    await userEvent.click(check);
    await expect
      .element(quiz.getByText("Unapplied scale stretches the bevel unevenly."))
      .toBeVisible();
    await userEvent.click(quiz.getByRole("button", { name: "Continue" }));
    await userEvent.click(quiz.getByRole("checkbox", { name: "Weighted normals" }));
    await userEvent.click(quiz.getByRole("checkbox", { name: "Applied scale" }));
    await userEvent.click(check);
    await userEvent.click(quiz.getByRole("button", { name: "Continue" }));
    await userEvent.fill(quiz.getByRole("textbox"), "It rounds the edge.");
    await userEvent.click(quiz.getByRole("button", { name: "Compare" }));
    await expect
      .element(quiz.getByText("Extra segments round the edge so it catches light."))
      .toBeVisible();
    await userEvent.click(quiz.getByRole("button", { name: "Got it" }));
    expect(recordExternalCheck).not.toHaveBeenCalled();

    await userEvent.click(quiz.getByRole("button", { name: "See results" }));
    await expect
      .element(quiz.getByTestId("learn-quiz-score"))
      .toHaveTextContent("Mastered · first try");
    await expect.poll(() => recordExternalCheck.mock.calls.length).toBe(1);
    expect(recordExternalCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceRoot: "/workspace/blender",
        courseId: "hard-surface",
        nodeSlug: "bevel",
        passed: true,
        summary: "Quiz: 3/3 correct (100%), pass mark 80%.",
        criteria: [
          { label: "What do you apply before beveling?", passed: true },
          { label: "Which keep chamfers even?", passed: true },
          { label: "Why use more than one bevel segment?", passed: true },
        ],
        verifier: "quiz",
        quizAnswers: [
          { questionId: "apply-scale", passed: true, answer: "Scale" },
          { questionId: "clean-tools", passed: true, answer: "Weighted normals; Applied scale" },
          { questionId: "why-segments", passed: true, answer: "It rounds the edge." },
        ],
      }),
    );
    await expect.poll(() => client.getTree.mock.calls.length).toBeGreaterThan(1);
    // The quiz card keeps its own result; no verdict dialog opens over it.
    expect(useLearnStudioStore.getState().studioMode).not.toBe("reflect");
    await expect.element(page.getByRole("region", { name: "Reflect" })).not.toBeInTheDocument();
    await userEvent.click(quiz.getByTestId("learn-quiz-tab-attempts"));
    await expect.element(quiz.getByTestId("learn-quiz-attempt-row")).toMatchTextContent(/3\/3/);
    await userEvent.click(quiz.getByTestId("learn-quiz-tab-quiz"));

    await userEvent.click(quiz.getByRole("button", { name: "Start over" }));
    await expect
      .element(quiz.getByTestId("learn-quiz-progress"))
      .toHaveTextContent("Question 1 of 3");
    await expect.element(quiz.getByRole("button", { name: "Check answer" })).toBeDisabled();
  });

  it("opens a quiz node focused, then names what it unlocked and continues to it", async () => {
    const [base] = makeTree().nodes;
    const quizNode: LearnNodeDocument = {
      ...NODE,
      kind: "quiz",
      handsOn: false,
      steps: undefined,
      quiz: {
        questions: [
          {
            id: "apply-scale",
            kind: "single-choice",
            prompt: "What do you apply before beveling?",
            options: ["Scale", "Rotation"],
            correctIndices: [0],
            explanation: "Unapplied scale stretches the bevel unevenly.",
          },
        ],
      },
    };
    const before = makeTree("standard", {
      nodes: [
        { ...base!, kind: "quiz", hasQuiz: true, handsOn: false },
        {
          ...base!,
          slug: "boolean",
          title: "Clean Boolean Cutouts",
          kind: "article",
          hasCheck: false,
          handsOn: false,
          status: "locked",
          prerequisites: ["bevel"],
        },
      ],
    });
    const after = {
      ...before,
      nodes: before.nodes.map((node) =>
        node.slug === "bevel"
          ? { ...node, status: "owned" as const }
          : { ...node, status: "active" as const },
      ),
    };
    const client = await reset(before, quizNode);
    client.recordExternalCheck.mockImplementation(async () => {
      client.getTree.mockResolvedValue({ ok: true, data: after });
      return { ok: true, data: { ...quizNode, status: "owned" } };
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} followSelection />);

    const quiz = page.getByTestId("learn-quiz");
    await expect.element(quiz).toBeVisible();
    // The quiz takes keys as soon as it opens.
    await userEvent.keyboard("1");
    await expect.element(quiz.getByRole("radio", { name: "Scale" })).toBeChecked();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Enter}");

    const unlocked = quiz.getByTestId("learn-unlocked");
    await expect.element(unlocked.getByText("Unlocked:")).toBeVisible();
    await expect
      .element(unlocked.getByRole("button", { name: "Clean Boolean Cutouts" }))
      .toBeVisible();
    await userEvent.click(quiz.getByRole("button", { name: "Continue: Clean Boolean Cutouts" }));
    await expect.poll(() => readNodeSlugs(client).at(-1)).toBe("boolean");
  });

  it("records an 80% concept quiz as a failure with the missed question's misconception", async () => {
    const quizNode: LearnNodeDocument = {
      ...NODE,
      kind: "quiz",
      cognitiveType: "concept",
      quiz: {
        passThreshold: 0.8,
        questions: [
          {
            id: "apply-scale",
            kind: "single-choice",
            prompt: "What do you apply before beveling?",
            options: ["Rotation", "Scale"],
            correctIndices: [1],
            explanation: "Unapplied scale stretches the bevel unevenly.",
            misconceptionTag: "scale-ignored",
          },
          ...[1, 2, 3, 4].map((index) => ({
            id: `review-${index}`,
            kind: "single-choice" as const,
            prompt: `Review question ${index}`,
            options: ["Correct choice", "Wrong choice"],
            correctIndices: [0],
            explanation: "The first choice is correct.",
          })),
        ],
      },
    };
    const client = await reset(makeTree(), quizNode);
    const recordExternalCheck = vi.fn(async () => ({ ok: true as const, data: quizNode }));
    Object.assign(client, { recordExternalCheck });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const quiz = page.getByTestId("learn-quiz");
    await userEvent.click(quiz.getByRole("radio", { name: "Rotation" }));
    await userEvent.click(quiz.getByRole("button", { name: "Check answer" }));
    await expect.element(quiz.getByText("Misconception: scale-ignored")).toBeVisible();
    for (const index of [1, 2, 3, 4]) {
      await userEvent.click(quiz.getByRole("button", { name: "Continue", exact: true }));
      await expect
        .element(quiz.getByText(`Review question ${index}`, { exact: true }))
        .toBeVisible();
      await userEvent.click(quiz.getByRole("radio", { name: "Correct choice" }));
      await userEvent.click(quiz.getByRole("button", { name: "Check answer" }));
    }
    await userEvent.click(quiz.getByRole("button", { name: "See results" }));
    await expect
      .element(quiz.getByTestId("learn-quiz-score"))
      .toHaveTextContent("One idea to revisit");
    await expect.poll(() => recordExternalCheck.mock.calls.length).toBe(1);
    expect(recordExternalCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        passed: false,
        score: 0.8,
        misconceptionTag: "scale-ignored",
        criteria: expect.arrayContaining([
          {
            label: "What do you apply before beveling?",
            passed: false,
            detail: "Unapplied scale stretches the bevel unevenly.",
          },
        ]),
      }),
    );
  });

  it("opens a persisted quiz attempt from the evidence ledger, backs out, reopens it, and routes across nodes", async () => {
    const [base] = makeTree().nodes;
    const evidence = (
      id: string,
      nodeSlug: string,
      observedAt: string,
      summary: string,
      patch: Partial<NonNullable<LearnNodeDocument["evidence"]>[number]> = {},
    ): NonNullable<LearnNodeDocument["evidence"]>[number] => ({
      id,
      kind: "check_result",
      nodeSlug,
      observedAt,
      verdict: "supports",
      assessor: "deterministic",
      assistance: "none",
      environmentValid: true,
      summary,
      ...patch,
    });
    const quizSummary = (slug: string, title: string, prerequisites?: ReadonlyArray<string>) => ({
      ...base!,
      slug,
      title,
      status: "owned" as const,
      kind: "quiz" as const,
      hasQuiz: true,
      handsOn: false,
      ...(prerequisites ? { prerequisites } : {}),
    });
    const tree = makeTree("standard", {
      nodes: [
        quizSummary("bevel-quiz", "Bevel Check-in"),
        quizSummary("normals-quiz", "Normals Check-in", ["bevel-quiz"]),
      ],
    });
    const attempt1At = "2026-12-10T09:00:00.000Z";
    const attempt2At = "2026-12-11T14:30:00.000Z";
    const normalsAt = "2026-12-12T16:15:00.000Z";
    const bevelQuizDoc: LearnNodeDocument = {
      ...NODE,
      slug: "bevel-quiz",
      title: "Bevel Check-in",
      status: "owned",
      kind: "quiz",
      handsOn: false,
      steps: undefined,
      quiz: {
        passThreshold: 0.8,
        questions: [
          {
            id: "apply-scale",
            kind: "single-choice",
            prompt: "What do you apply before beveling?",
            options: ["Rotation", "Scale"],
            correctIndices: [1],
            explanation: "Unapplied scale stretches the bevel unevenly.",
          },
          {
            id: "smooth-shading",
            kind: "single-choice",
            prompt: "Which keeps bevel shading smooth?",
            options: ["Weighted normals", "Flat shading"],
            correctIndices: [0],
            explanation: "Weighted normals keep face shading clean.",
          },
        ],
      },
      quizAttempts: [
        {
          ranAt: attempt1At,
          passed: false,
          answers: [
            { questionId: "apply-scale", passed: false, answer: "Rotation" },
            { questionId: "smooth-shading", passed: true, answer: "Weighted normals" },
          ],
        },
        {
          ranAt: attempt2At,
          passed: true,
          assisted: true,
          answers: [
            { questionId: "apply-scale", passed: true, answer: "Scale" },
            { questionId: "smooth-shading", passed: true, answer: "Weighted normals" },
          ],
        },
      ],
      evidence: [
        evidence("ev-unmatched", "bevel-quiz", "2026-12-09T08:00:00.000Z", "Unmatched check.", {
          verdict: "contradicts",
        }),
        evidence("ev-quiz-1", "bevel-quiz", attempt1At, "Quiz: 1/2 correct (50%).", {
          verdict: "contradicts",
        }),
        evidence("ev-wager", "bevel-quiz", "2026-12-10T12:00:00.000Z", "Predicted scale impact.", {
          kind: "prediction_wager",
        }),
        evidence("ev-quiz-2", "bevel-quiz", attempt2At, "Quiz: 2/2 correct (100%).", {
          assistance: "reveal",
        }),
      ],
    };
    const normalsQuizDoc: LearnNodeDocument = {
      ...bevelQuizDoc,
      slug: "normals-quiz",
      title: "Normals Check-in",
      quiz: {
        passThreshold: 0.8,
        questions: [
          {
            id: "fix-shading",
            kind: "single-choice",
            prompt: "What fixes dark bevel shading?",
            options: ["Weighted normals", "Flip faces"],
            correctIndices: [0],
            explanation: "Weighted normals align face normals.",
          },
        ],
      },
      quizAttempts: [
        {
          ranAt: normalsAt,
          passed: true,
          answers: [{ questionId: "fix-shading", passed: true, answer: "Weighted normals" }],
        },
      ],
      evidence: [evidence("ev-normals", "normals-quiz", normalsAt, "Quiz: 1/1 correct (100%).")],
    };

    const client = await reset(tree, bevelQuizDoc);
    client.readNode.mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => ({
      ok: true as const,
      data: nodeSlug === "normals-quiz" ? normalsQuizDoc : bevelQuizDoc,
    }));

    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Workspace projectId={PROJECT} initialNodeSlug="bevel-quiz" followSelection />,
    );

    const details = page.getByTestId("learn-course-details");
    await showGraph();
    await userEvent.click(document.querySelector<HTMLElement>('[data-slug="bevel-quiz"]')!);
    const ledger = details.getByRole("region", { name: "Evidence ledger" });
    const reader = page.getByTestId("learn-lesson-reader");
    const attempt = reader.getByTestId("learn-quiz-attempt");
    const openLedgerAttempt = async (summary: RegExp) => {
      await userEvent.click(ledger.getByRole("button", { name: /Evidence ledger/ }));
      await userEvent.click(ledger.getByRole("button", { name: summary }));
    };

    await userEvent.click(ledger.getByRole("button", { name: /Evidence ledger/ }));
    const list = ledger.getByRole("list");
    // Only check_result entries matching a persisted quizAttempt are clickable.
    await expect.poll(() => list.getByRole("button").elements()).toHaveLength(2);
    expect(list.getByText("Predicted scale impact.").element().closest("button")).toBeNull();
    expect(list.getByText("Unmatched check.").element().closest("button")).toBeNull();

    await userEvent.click(list.getByRole("button", { name: /Quiz: 1\/2 correct \(50%\)\./ }));
    await expect.element(attempt).toBeVisible();
    await expect
      .element(attempt.getByTestId("learn-quiz-score"))
      .toHaveTextContent("One idea to revisit");
    await expect.element(attempt.getByText("Your answer: Rotation")).toBeVisible();

    await userEvent.click(attempt.getByRole("button", { name: "All attempts" }));
    await expect.element(attempt).not.toBeInTheDocument();
    await expect
      .poll(() => reader.getByTestId("learn-quiz-attempt-row").elements())
      .toHaveLength(2);

    // Returning to the map and reopening the same attempt still targets that exact attempt.
    await userEvent.click(details.getByRole("button", { name: "Back to map" }));
    await openLedgerAttempt(/Quiz: 1\/2 correct \(50%\)\./);
    await expect.element(attempt.getByText("Your answer: Rotation")).toBeVisible();

    // Opening the other persisted attempt switches to its detail, and another node routes cleanly.
    await userEvent.click(details.getByRole("button", { name: "Back to map" }));
    await openLedgerAttempt(/Quiz: 2\/2 correct \(100%\)\./);
    await expect
      .element(attempt.getByTestId("learn-quiz-score"))
      .toHaveTextContent("Assisted · with a retry");
    await expect.element(attempt.getByText("Your answer: Scale")).toBeVisible();

    await userEvent.click(details.getByRole("button", { name: "Back to map" }));
    await userEvent.click(page.getByRole("button", { name: /^Normals Check-in, / }));
    await expect.element(details.getByRole("heading", { name: "Normals Check-in" })).toBeVisible();
    await openLedgerAttempt(/Quiz: 1\/1 correct \(100%\)\./);
    await expect.element(reader).toHaveAccessibleName("Normals Check-in");
    await expect.element(attempt.getByText("What fixes dark bevel shading?")).toBeVisible();
  });

  it("records a lesson widget's result only after the learner confirms it", async () => {
    const material = ["# Bevel", "", "```html-interactive", "<p>Bevel widget</p>", "```"].join(
      "\n",
    );
    const widgetNode: LearnNodeDocument = {
      ...NODE,
      zoomContent: { ...NODE.zoomContent, material },
      baseMaterial: material,
    };
    const client = await reset(makeTree(), widgetNode);
    const recordExternalCheck = vi.fn(async () => ({ ok: true as const, data: widgetNode }));
    Object.assign(client, { recordExternalCheck });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const frame = page.getByTestId("learn-interactive-html-frame");
    await expect.element(frame).toBeInTheDocument();
    const frameElement = frame.element() as HTMLIFrameElement;
    await userEvent.click(frameElement);
    await act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frameElement.contentWindow,
          data: { type: "heurel-learn:result", passed: true, summary: "Chamfer is even." },
        }),
      );
    });
    await expect.element(page.getByTestId("learn-widget-result")).toBeVisible();
    expect(recordExternalCheck).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Record result" }));
    await expect.poll(() => recordExternalCheck.mock.calls.length).toBe(1);
    expect(recordExternalCheck).toHaveBeenCalledWith({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      nodeSlug: "bevel",
      passed: true,
      summary: "Chamfer is even.",
      verifier: "widget",
    });
  });

  it("steps through the course, or the active route, from the details card", async () => {
    await reset(makeRouteTree());
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="basics" followSelection />);
    const steps = page
      .getByTestId("learn-course-details")
      .getByRole("navigation", { name: "Steps" });
    const step = steps.getByTestId("learn-lesson-step");
    const previous = steps.getByRole("button", { name: "Previous step" });
    const next = steps.getByRole("button", { name: "Next step" });
    await expect.element(step).toHaveTextContent("1 of 4");
    await expect.element(previous).toBeDisabled();
    await userEvent.click(next);
    await expect.element(step).toHaveTextContent("2 of 4");
    await expect.element(previous).toBeEnabled();
    await userEvent.click(previous);
    await expect.element(step).toHaveTextContent("1 of 4");

    await act(() => useLearnStudioStore.getState().setActiveRouteGoalSlug("boolean"));
    await expect.element(step).toHaveTextContent("1 of 3");
    await userEvent.click(next);
    await userEvent.click(next);
    await expect.element(step).toHaveTextContent("3 of 3");
    await expect.element(next).toBeDisabled();
  });

  it("shows session setup once, in the details card, and hides an empty practice queue", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);
    const details = page.getByTestId("learn-course-details");
    await expect.element(details).toBeVisible();
    expect(page.getByRole("button", { name: "Course options" }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    await expect.element(page.getByText("Regenerate")).not.toBeInTheDocument();
    await expect.element(page.getByText(/Practice Queue/)).not.toBeInTheDocument();
    await expect.element(page.getByText(/FSRS|Retrievability/)).not.toBeInTheDocument();

    // Only the header toggle hides the card, as with the thread details panel.
    expect(details.getByRole("button", { name: "Hide course details" }).elements()).toHaveLength(0);
    await userEvent.click(page.getByRole("button", { name: "Hide course details" }));
    await expect.element(details).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Show course details" }));
    await expect.element(details).toBeVisible();
  });

  it("merges due reviews and open mistakes into one practice queue", async () => {
    const routeTree = makeRouteTree();
    const basicsQuizNode = {
      ...routeTree.nodes[0]!,
      slug: "basics-quiz",
      title: "Basics check-in",
      status: "owned" as const,
      kind: "quiz" as const,
      hasQuiz: true,
      handsOn: false,
      cue: "Orbit around the active pivot.",
      prerequisites: ["basics"],
    };
    const mistake = {
      id: "mistake-1",
      nodeSlug: "bevel",
      category: "application" as const,
      summary: "Beveled before applying scale",
      status: "active" as const,
      cleanReps: 0,
      requiredCleanReps: 2,
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
    };
    const dismissedMistake = {
      ...mistake,
      id: "mistake-2",
      nodeSlug: "tips",
      summary: "Skipped viewport framing",
      status: "dismissed" as const,
    };
    const tree = {
      ...routeTree,
      nodes: [
        ...routeTree.nodes.map((node) =>
          node.slug === "bevel"
            ? {
                ...node,
                kind: "hands-on" as const,
                hasQuiz: true,
                cognitiveType: "procedure" as const,
              }
            : node,
        ),
        basicsQuizNode,
      ],
      dueReviewSlugs: ["basics", "basics-quiz"],
      mistakes: [mistake, dismissedMistake],
      resultsKey: "key-1",
    };
    const basicsQuizDoc: LearnNodeDocument = {
      ...NODE,
      slug: "basics-quiz",
      title: "Basics check-in",
      status: "owned",
      kind: "quiz",
      handsOn: false,
      steps: undefined,
      zoomContent: { ...NODE.zoomContent, cue: "Orbit around the active pivot." },
      quiz: {
        passThreshold: 0.8,
        questions: [
          {
            id: "orbit-shortcut",
            kind: "single-choice",
            prompt: "Which shortcut orbits the viewport?",
            options: ["Middle drag", "Right click"],
            correctIndices: [0],
            explanation: "Middle-mouse drag orbits around the active pivot.",
          },
        ],
      },
      quizAttempts: [
        {
          ranAt: "2026-12-10T09:00:00.000Z",
          passed: true,
          answers: [{ questionId: "orbit-shortcut", passed: true, answer: "Middle drag" }],
        },
      ],
    };
    const client = await reset(tree);
    client.readNode.mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => ({
      ok: true as const,
      data:
        nodeSlug === "basics"
          ? {
              ...NODE,
              slug: "basics",
              title: "Viewport Basics",
              zoomContent: { ...NODE.zoomContent, cue: "Orbit around the active pivot." },
            }
          : nodeSlug === "basics-quiz"
            ? basicsQuizDoc
            : { ...NODE, quiz: basicsQuizDoc.quiz, cognitiveType: "procedure" },
    }));
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="bevel" followSelection />);
    const details = page.getByTestId("learn-course-details");
    const region = details.getByRole("region", { name: "Practice Queue" });
    const queue = region.getByRole("button", { name: /^Practice Queue/ });
    await expect.element(queue).toHaveTextContent("Practice Queue3");
    await expect
      .element(details.getByTestId("learn-details-project-toggle"))
      .toHaveAttribute("aria-expanded", "false");
    await expect
      .element(details.getByTestId("learn-details-module-toggle"))
      .toHaveAttribute("aria-expanded", "true");
    await expect.element(queue).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(queue);

    // Non-quiz due review expands to cue + self-rating and records a spaced-review rating.
    await userEvent.click(
      region.getByRole("button", { name: /Viewport Basics.*Review from memory/ }),
    );
    await expect.element(region.getByText("Orbit around the active pivot.")).toBeVisible();
    await userEvent.click(region.getByRole("button", { name: "Good", exact: true }));
    expect(client.recordReview).toHaveBeenCalledWith({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      nodeSlug: "basics",
      resultsKey: "key-1",
      rating: 3,
    });

    // The procedural step's mistake opens its practice even when a quiz is available.
    const mistakeRow = region.getByRole("button", {
      name: /Bevel & Weighted Normals.*Open practice/,
    });
    await expect.element(mistakeRow).toBeVisible();
    await expect.element(region.getByText("Beveled before applying scale")).toBeVisible();
    await userEvent.click(region.getByRole("button", { name: "Dismiss reminder", exact: true }));
    expect(client.resolveMistake).toHaveBeenCalledWith({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      resultsKey: "key-1",
      mistakeId: "mistake-1",
      action: "dismiss",
    });
    await userEvent.click(region.getByRole("button", { name: "Reopen", exact: true }));
    expect(client.resolveMistake).toHaveBeenCalledWith({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      resultsKey: "key-1",
      mistakeId: "mistake-2",
      action: "reopen",
    });

    await userEvent.click(mistakeRow);
    const reader = page.getByTestId("learn-lesson-reader");
    await expect.element(reader).toBeVisible();
    await expect.element(reader).toHaveAccessibleName("Bevel & Weighted Normals");

    // Due quiz row opens the fresh quiz directly without cue/self-rating UI or recordReview RPC.
    await userEvent.click(details.getByRole("button", { name: "Back to map" }));
    await userEvent.click(region.getByRole("button", { name: /^Practice Queue/ }));
    const quizRow = region.getByRole("button", { name: /Basics check-in.*Retake quiz/ });
    await expect.element(quizRow).toBeVisible();
    expect(quizRow.element()).not.toHaveAttribute("aria-expanded");
    client.recordReview.mockClear();
    await userEvent.click(quizRow);
    await expect.element(reader).toBeVisible();
    await expect.element(reader).toHaveAccessibleName("Basics check-in");
    const quiz = reader.getByTestId("learn-quiz");
    await expect.element(quiz).toBeVisible();
    await expect.element(quiz.getByText("Which shortcut orbits the viewport?")).toBeVisible();
    await expect.element(reader.getByTestId("learn-quiz-attempt")).not.toBeInTheDocument();
    expect(client.recordReview).not.toHaveBeenCalled();
  });

  it("keeps answers that wait, sends them oldest first, and asks after another choice of results", async () => {
    const due = "2026-01-01T00:00:00.000Z";
    const base = makeTree().nodes[0]!;
    const nodes = ["first", "second"].map((slug) => ({
      ...base,
      slug,
      title: `Lesson ${slug}`,
      status: "owned" as const,
      fsrs: { dueAt: due, isDue: true, stability: 1, difficulty: 1, retrievability: 0.5, reps: 1 },
    }));
    const client = await reset(
      makeTree("standard", {
        nodes: [base, ...nodes],
        dueReviewSlugs: ["first", "second"],
        resultsKey: "key-1",
      } as Partial<LearnTreeSnapshot>),
    );
    const sent: Array<string> = [];
    let problem: string | undefined = "disk-full";
    client.recordReview.mockImplementation(
      async ({ nodeSlug, resultsKey }: { nodeSlug: string; resultsKey?: string }) => {
        sent.push(`${nodeSlug} ${resultsKey}`);
        return problem === undefined
          ? { ok: true, data: { ...NODE, slug: nodeSlug } }
          : { ok: false, code: "unavailable", message: problem, saveProblem: problem };
      },
    );
    await using _viewport = await widenViewport();
    const review = async (slug: string) => {
      const region = page
        .getByTestId("learn-course-details")
        .getByRole("region", { name: "Practice Queue" });
      const queue = region.getByRole("button", { name: /^Practice Queue/ });
      if (queue.element().getAttribute("aria-expanded") === "false") await userEvent.click(queue);
      await userEvent.click(region.getByRole("button", { name: new RegExp(`Lesson ${slug}`) }));
      await userEvent.click(region.getByRole("button", { name: "Good", exact: true }));
    };
    const notice = page.getByText("Your answer is not saved yet.");
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };

    const screen = await render(<Workspace />);
    expect(leave()).toBe(false);
    await review("first");
    await expect.element(notice).toBeVisible();
    expect(leave()).toBe(true);

    // The learner goes to the Library and comes back.
    await screen.unmount();
    await screen[Symbol.asyncDispose]();
    await using _again = await render(<Workspace />);
    await expect.element(notice).toBeVisible();
    problem = undefined;
    sent.length = 0;
    await review("second");
    await expect.poll(() => sent).toEqual(["first key-1", "second key-1"]);
    await expect.element(notice).not.toBeInTheDocument();
    expect(leave()).toBe(false);

    problem = "results-changed";
    await review("first");
    await expect.element(notice).toBeVisible();
    sent.length = 0;
    client.getTree.mockImplementation(async () => ({
      ok: true,
      data: makeTree("standard", {
        nodes: [base, ...nodes],
        resultsKey: "key-2",
      } as Partial<LearnTreeSnapshot>),
    }));
    await act(() => useLearnStudioStore.getState().reloadResults());
    await expect.poll(() => client.getTree.mock.calls.length).toBeGreaterThan(1);
    expect(sent).toEqual([]);
    problem = undefined;
    await userEvent.click(page.getByRole("button", { name: "Save it here" }));
    await expect.poll(() => sent).toEqual(["first key-2"]);
    await expect.element(notice).not.toBeInTheDocument();

    problem = "failed";
    await review("second");
    await userEvent.click(page.getByRole("button", { name: "Discard" }));
    await expect.element(notice).not.toBeInTheDocument();
    expect(leave()).toBe(false);

    // Deleting a missing course leaves the answers of the course that is in its folder now.
    await review("second");
    await expect.element(notice).toBeVisible();
    const missing = { courseUid: "missing", workspaceRoot: "/workspace/blender" };
    const live = { ...missing, courseUid: "live" };
    forgetLearnUnsavedAnswers(ENVIRONMENT, missing, [missing, live]);
    expect(leave()).toBe(true);
    forgetLearnUnsavedAnswers(ENVIRONMENT, live, [live]);
    await expect.element(notice).not.toBeInTheDocument();
    expect(leave()).toBe(false);
  });

  it("lists the project's threads in the thread list and opens them as a chat room in place", async () => {
    await reset();
    tutor.canUseTutor = true;
    const startNewTutorThread = vi.fn(async () => {
      tutor.activeTutorThreadId = ThreadId.make("started");
      return tutor.activeTutorThreadId;
    });
    tutor.startNewTutorThread = startNewTutorThread;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const list = page.getByTestId("embedded-thread-list");
    await expect
      .element(list)
      .toHaveAttribute("data-project", scopedProjectKey(scopeProjectRef(ENVIRONMENT, PROJECT)));
    expect(list.element().closest("[data-app-sidebar]")).not.toBeNull();
    expect(tabBarNewThread()).not.toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(page.getByTestId("learn-chat-room")).toHaveTextContent("picked");
    await expect.element(list).not.toBeInTheDocument();
    await expect.poll(tabBarNewThread).not.toBeNull();

    await userEvent.click(threadsCrumb());
    await expect.element(list).toHaveAttribute("data-active", "picked");
    expect(tabBarNewThread()).not.toBeNull();
    await userEvent.click(page.getByRole("button", { name: "Embedded new thread" }));
    await expect
      .poll(() => page.getByTestId("learn-chat-room").query()?.getAttribute("data-draft"))
      .toMatch(/.+/);
    expect(startNewTutorThread).not.toHaveBeenCalled();
  });

  it("offers Show me where on pointers in the Studio threads panel on Windows, without firing it", async () => {
    await reset();
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    const showBeacon = vi.fn(async () => ({ shown: true }));
    using _bridge = installLearnOverlayBridge("win32", { showBeacon });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    const room = page.getByTestId("learn-chat-room");
    await expect.element(room.getByRole("button", { name: "Show me where" })).toBeVisible();
    expect(showBeacon).not.toHaveBeenCalled();
  });

  it("starts a new thread from the tab bar on the thread list and while a chat is open", async () => {
    await reset();
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const room = page.getByTestId("learn-chat-room");
    const draftId = () => room.query()?.getAttribute("data-draft") ?? "";
    const fromList = tabBarNewThread()!;
    expect(fromList).not.toBeNull();
    expect(fromList.querySelector("svg.lucide-plus")).not.toBeNull();
    expect(fromList.querySelector("svg.lucide-square-pen")).toBeNull();
    expect(fromList.hasAttribute("disabled")).toBe(false);

    await userEvent.click(fromList);
    await expect.poll(draftId).not.toBe("");
    const firstDraftId = draftId() as DraftId;
    await expect.element(page.getByTestId("embedded-thread-list")).not.toBeInTheDocument();
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(true);

    // Typing turns the untouched new-thread page into a draft, re-enabling the button.
    await act(() => useComposerDraftStore.getState().setPrompt(firstDraftId, "Explain ownership"));
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(false);

    await userEvent.click(tabBarNewThread()!);
    await expect.poll(() => draftId() !== "" && draftId() !== firstDraftId).toBe(true);
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(true);

    await userEvent.click(threadsCrumb());
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(false);
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(room).toHaveTextContent("picked");
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(false);

    await userEvent.click(tabBarNewThread()!);
    await expect.poll(draftId).not.toBe("");
    await expect.poll(() => tabBarNewThread()?.hasAttribute("disabled")).toBe(true);
    await expect.element(page.getByTestId("embedded-thread-list")).not.toBeInTheDocument();
  });

  it("disables the tab bar's New conversation while the tutor is busy", async () => {
    await reset();
    tutor.canUseTutor = true;
    tutor.busy = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(page.getByTestId("learn-chat-room")).toHaveTextContent("picked");
    await expect.poll(tabBarNewThread).not.toBeNull();
    expect(tabBarNewThread()!.hasAttribute("disabled")).toBe(true);
  });

  it("clears the window controls, not a sidebar toggle, while the threads panel is maximized", async () => {
    await reset();
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using screen = await render(
      <div data-sidebar-state="collapsed">
        <Workspace projectId={PROJECT} />
      </div>,
    );
    await userEvent.click(page.getByRole("button", { name: "Maximize panel" }));
    await expect
      .element(page.getByRole("button", { name: "Restore panel size" }))
      .toHaveAttribute("aria-pressed", "true");
    const tabBar = document.querySelector<HTMLElement>(
      "[data-testid='learn-threads-sidebar'] [data-right-panel-tabbar]",
    )!;
    expect(tabBar.className).toContain("pl-(--workspace-controls-left)");
    const controlsLeft = () => {
      const probe = document.createElement("div");
      probe.style.paddingLeft = "var(--workspace-controls-left)";
      tabBar.append(probe);
      const value = getComputedStyle(probe).paddingLeft;
      probe.remove();
      return value;
    };
    const wrapper = screen.container.querySelector<HTMLElement>("[data-sidebar-state]")!;
    for (const state of ["collapsed", "expanded"]) {
      wrapper.dataset.sidebarState = state;
      expect(getComputedStyle(tabBar).paddingLeft).toBe(controlsLeft());
    }
  });

  it("starts each module's check list collapsed at its first page", async () => {
    const steps = Array.from({ length: 8 }, (_, index) => ({
      id: `step-${index + 1}`,
      title: `Step ${index + 1}`,
      done: false,
    }));
    const client = await reset(makeRouteTree());
    client.readNode.mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => ({
      ok: true,
      data: { ...NODE, slug: nodeSlug, title: nodeSlug, steps },
    }));
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="basics" followSelection />);
    const toggle = page.getByTestId("learn-check-list-toggle");
    const list = page.getByTestId("learn-check-status");
    await userEvent.click(toggle);
    await userEvent.click(page.getByRole("button", { name: "Show 2 more" }));
    await expect.poll(() => list.element().querySelectorAll("li").length).toBe(8);

    await userEvent.click(page.getByRole("button", { name: "Next step" }));
    await expect.element(page.getByTestId("learn-lesson-step")).toHaveTextContent("2 of 4");
    await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
    await expect.element(list).not.toBeInTheDocument();
    await userEvent.click(toggle);
    await expect.poll(() => list.element().querySelectorAll("li").length).toBe(6);
  });

  it("keeps the module and check list steady while a node loads, and shows a visited node from cache", async () => {
    const routeTree = makeRouteTree();
    const tree: LearnTreeSnapshot = {
      ...routeTree,
      nodes: routeTree.nodes.map((node) =>
        node.slug === "tips" ? { ...node, cue: "Small habits, big wins." } : node,
      ),
    };
    const client = await reset(tree);
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setLessonOpen(true);
    const tipsRead = Promise.withResolvers<{ ok: true; data: LearnNodeDocument }>();
    let pendingRead: Promise<unknown> = tipsRead.promise;
    let bevelServed = false;
    client.readNode.mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => {
      if (nodeSlug !== "bevel" || bevelServed) return pendingRead;
      bevelServed = true;
      return { ok: true, data: NODE };
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} followSelection />);
    const details = page.getByTestId("learn-course-details");
    const module = details.getByRole("region", { name: "Node" });
    const check = module.getByTestId("learn-check-list-section");
    await expect.element(module.getByText("Even chamfers.")).toBeVisible();

    await userEvent.click(details.getByRole("button", { name: "Previous step" }));
    await expect.element(module.getByRole("heading", { name: "Quick Tips" })).toBeVisible();
    await expect.element(module.getByText("Small habits, big wins.")).toBeVisible();
    await expect.element(module.getByRole("button", { name: "Ask Tutor" })).toBeVisible();
    await expect.element(check.getByTestId("learn-check-list-toggle")).toBeVisible();
    expect(check.getByTestId("learn-check-list-summary").element().textContent).toBe("");
    const loadingCheck = check.element();
    await userEvent.click(check.getByTestId("learn-check-list-toggle"));
    await expect.element(check.getByRole("status", { name: "Loading" })).toBeVisible();
    expect(check.getByText("Not checked yet").elements()).toHaveLength(0);

    await act(async () => {
      tipsRead.resolve({
        ok: true,
        data: {
          ...NODE,
          slug: "tips",
          title: "Quick Tips",
          zoomContent: { ...NODE.zoomContent, cue: "Small habits, big wins." },
          steps: [{ id: "snap", title: "Toggle snapping", done: false }],
        },
      });
    });
    await expect.element(check.getByText("Toggle snapping")).toBeVisible();
    expect(check.element()).toBe(loadingCheck);

    pendingRead = new Promise(() => {});
    await userEvent.click(details.getByRole("button", { name: "Next step" }));
    await expect
      .element(module.getByRole("heading", { name: "Bevel & Weighted Normals" }))
      .toBeVisible();
    await expect.element(module.getByText("Even chamfers.")).toBeVisible();
    await expect
      .element(check.getByTestId("learn-check-list-summary"))
      .toHaveTextContent("Not checked");
    await userEvent.click(check.getByTestId("learn-check-list-toggle"));
    await expect.element(check.getByText("Add a 3-segment Bevel")).toBeVisible();
    expect(client.readNode).toHaveBeenLastCalledWith(
      expect.objectContaining({ nodeSlug: "bevel" }),
    );
  });

  it("drops a module's re-anchoring when the lesson steps to another module", async () => {
    const orphaned: LearnPatchRecord = {
      id: "orphan-1",
      courseId: "hard-surface",
      nodeSlug: "basics",
      op: { op: "answer", explanation: "Frame the selection first." },
      status: "orphaned",
      summary: "Frame selection tip",
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
    };
    const client = await reset(makeRouteTree());
    client.readNode.mockImplementation(async ({ nodeSlug }: { readonly nodeSlug: string }) => ({
      ok: true,
      data: {
        ...NODE,
        slug: nodeSlug,
        title: nodeSlug,
        orphanedPatches: nodeSlug === "basics" ? [orphaned] : [],
      },
    }));
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="basics" followSelection />);
    await userEvent.click(page.getByRole("button", { name: /Orphaned overlay patches/ }));
    const reanchor = page.getByRole("button", { name: "Re-anchor" });
    await expect.element(reanchor).toBeVisible();
    // The orphaned list animates open, so a pointer click can land on the alert mid-transition.
    await act(() => (reanchor.element() as HTMLElement).click());
    const reanchoring = page.getByText(/Re-anchoring:/);
    await expect.element(reanchoring).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Next step" }));
    await expect.element(page.getByTestId("learn-lesson-step")).toHaveTextContent("2 of 4");
    await expect.element(page.getByTestId("learn-lesson-reader")).toHaveAccessibleName("tips");
    expect(reanchoring.elements()).toHaveLength(0);
  });

  it("puts the Learn mark and course breadcrumb first in the header, the details toggle at the right, and Hands-On and Open in course details", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using screen = await render(<Workspace projectId={PROJECT} />);
    const header = screen.getByTestId("learn-workspace-header");
    const details = page.getByTestId("learn-course-details");
    expect(header.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    expect(details.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    await expect.element(header.getByRole("button", { name: "Path" })).toBeVisible();
    const brand = header.element().querySelector("[data-learn-header-brand]")!;
    expect(brand).not.toBeNull();
    expect(brand.querySelector("button[aria-label='Library']")).not.toBeNull();
    expect(header.getByRole("navigation", { name: "Breadcrumb" }).elements()).toHaveLength(0);
    const newCourse = header.getByRole("button", { name: "New course" }).element();
    const path = header.getByRole("button", { name: "Path" }).element();
    const graph = header.getByRole("button", { name: "Graph" }).element();
    const follows = (first: Element, second: Element) =>
      (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    const library = header
      .getByRole("group", { name: "Library" })
      .getByRole("button", { name: "Library" });
    expect(follows(brand, library.element())).toBe(true);
    expect(follows(library.element(), newCourse)).toBe(true);
    expect(follows(newCourse, path)).toBe(true);
    expect(follows(path, graph)).toBe(true);
    expect(path.getBoundingClientRect().width).toBe(graph.getBoundingClientRect().width);
    const breadcrumb = header.getByRole("navigation", { name: "Library breadcrumb" });
    const courseCrumb = breadcrumb.element().querySelector("[aria-current=page]")!;
    expect(courseCrumb.textContent).toBe("Hard Surface Modeling");
    expect(follows(newCourse, courseCrumb)).toBe(true);
    const detailsToggle = header.getByRole("button", { name: "Hide course details" }).element();
    expect(follows(graph, detailsToggle)).toBe(true);
    // Settings, Usage, and updates live in the Learn sidebar footer, not the course header.
    expect(header.getByRole("button", { name: "Settings" }).elements()).toHaveLength(0);
    expect(header.getByRole("button", { name: "Usage" }).elements()).toHaveLength(0);
    expect(header.getByRole("button", { name: "Pull requests" }).elements()).toHaveLength(0);
    expect(header.getByRole("button", { name: /^Issues/ }).elements()).toHaveLength(0);

    expect(details.getByRole("group", { name: "Open in editor" }).elements()).toHaveLength(0);

    await userEvent.click(details.getByRole("button", { name: "Open node" }));
    await expect.element(details.getByRole("button", { name: /Start Hands-On/ })).toBeVisible();
    expect(header.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);

    // An open lesson extends the breadcrumb, and the course crumb leads back to the map.
    await vi.waitFor(() =>
      expect(breadcrumb.element().querySelector("[aria-current=page]")?.textContent).toBe(
        "Bevel & Weighted Normals",
      ),
    );
    await expect
      .element(breadcrumb.getByRole("button", { name: "Hard Surface Modeling" }))
      .toBeVisible();
    await userEvent.click(library);
    await expect.poll(() => screen.router?.state.location.search).toEqual({ env: ENVIRONMENT });
    expect(screen.router?.state.location.pathname).toBe("/learn");
  });

  it("keeps Hands-On in course details, the details toggle in the header, and the panel controls at the top right", async () => {
    await reset();
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const header = page.elementLocator(document.querySelector("header")!);
    const detailsCard = page.getByTestId("learn-course-details");
    expect(detailsCard.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    expect(header.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    const details = header.getByRole("button", { name: "Hide course details" });
    await expect.element(details).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(details);
    await expect
      .element(header.getByRole("button", { name: "Show course details" }))
      .toHaveAttribute("aria-pressed", "false");

    const toggle = page.getByRole("button", { name: "Show conversations" });
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    expect(toggle.element().closest("[data-workspace-titlebar-controls]")).not.toBeNull();
    // As in the chat's header: details, then the terminal drawer, then threads.
    const terminalToggle = header.getByRole("button", { name: "Toggle terminal drawer" }).element();
    const detailsBox = header
      .getByRole("button", { name: "Show course details" })
      .element()
      .getBoundingClientRect();
    const terminalBox = terminalToggle.getBoundingClientRect();
    expect(detailsBox.right).toBeLessThanOrEqual(terminalBox.left);
    expect(terminalBox.right).toBeLessThanOrEqual(toggle.element().getBoundingClientRect().left);
    expect(Math.abs(terminalBox.top - detailsBox.top)).toBeLessThan(2);

    await userEvent.click(toggle);
    const sidebar = page.getByTestId("learn-threads-sidebar");
    await expect.element(sidebar).toBeVisible();
    const hide = page.getByRole("button", { name: "Hide conversations" });
    await expect.element(hide).toHaveAttribute("aria-pressed", "true");
    expect(hide.element().closest("[data-workspace-titlebar-controls]")).not.toBeNull();
    // One way to close the panel: the toggle beside the window controls.
    expect(page.getByRole("button", { name: "Close threads" }).elements()).toHaveLength(0);

    await userEvent.click(page.getByRole("button", { name: "Maximize panel" }));
    await expect
      .element(page.getByRole("button", { name: "Restore panel size" }))
      .toHaveAttribute("aria-pressed", "true");
    const panel = document.querySelector<HTMLElement>("[data-preview-panel-mode='inline']")!;
    expect(panel.dataset.previewPanelMaximized).toBe("true");
    await userEvent.click(page.getByRole("button", { name: "Restore panel size" }));
    await expect.poll(() => panel.dataset.previewPanelMaximized).toBe("false");

    await userEvent.click(hide);
    await expect.element(sidebar).not.toBeInTheDocument();
  });

  it("opens and closes the tutor thread's terminal drawer under the map", async () => {
    await reset();
    tutor.canUseTutor = true;
    tutor.activeTutorThreadId = ThreadId.make("tutor-thread");
    terminalScopes.operate = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const threadRef = scopeThreadRef(ENVIRONMENT, ThreadId.make("tutor-thread"));

    const header = page.elementLocator(document.querySelector("header")!);
    const toggle = header.getByRole("button", { name: "Toggle terminal drawer" });
    await expect.element(toggle).toBeEnabled();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
    const drawer = page.getByTestId("learn-terminal-drawer");
    expect(drawer.elements()).toHaveLength(0);

    await userEvent.click(toggle);
    await expect.element(drawer).toBeInTheDocument();
    expect(drawer.element().getAttribute("data-thread")).toBe(scopedThreadKey(threadRef));
    expect(header.element().parentElement!.contains(drawer.element())).toBe(true);
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    const terminalState = () =>
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        threadRef,
      );
    expect(terminalState().terminalIds).toEqual(["terminal-1"]);

    await userEvent.click(toggle);
    await expect.element(drawer).not.toBeInTheDocument();
    await expect.element(toggle).toHaveAttribute("aria-pressed", "false");

    // The chat's terminal shortcut toggles it too, keeping the shell it opened.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", ...MOD }));
    await expect.element(drawer).toBeInTheDocument();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", ...MOD }));
    await expect.element(drawer).not.toBeInTheDocument();
    expect(terminalState().terminalIds).toEqual(["terminal-1"]);
  });

  it("starts a tutor thread to own the terminal when the course has none", async () => {
    await reset();
    tutor.canUseTutor = true;
    terminalScopes.operate = true;
    const startNewTutorThread = vi.fn(async () => ThreadId.make("new-tutor"));
    tutor.startNewTutorThread = startNewTutorThread;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    await userEvent.click(page.getByRole("button", { name: "Toggle terminal drawer" }));
    await expect.poll(() => startNewTutorThread.mock.calls.length).toBe(1);
    await expect
      .poll(
        () =>
          selectThreadTerminalUiState(
            useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
            scopeThreadRef(ENVIRONMENT, ThreadId.make("new-tutor")),
          ).terminalOpen,
      )
      .toBe(true);
  });

  it("disables the terminal toggle and its shortcut without terminal permission", async () => {
    await reset();
    tutor.canUseTutor = true;
    tutor.activeTutorThreadId = ThreadId.make("tutor-thread");
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);

    const toggle = page.getByRole("button", { name: "Toggle terminal drawer" });
    await expect.element(toggle).toBeDisabled();
    await userEvent.hover(toggle.element().parentElement!);
    await expect.element(page.getByText("Terminal drawer is unavailable")).toBeVisible();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "j", code: "KeyJ", ...MOD }));
    expect(page.getByTestId("learn-terminal-drawer").elements()).toHaveLength(0);
    expect(
      selectThreadTerminalUiState(
        useTerminalUiStateStore.getState().terminalUiStateByThreadKey,
        scopeThreadRef(ENVIRONMENT, ThreadId.make("tutor-thread")),
      ).terminalOpen,
    ).toBe(false);
  });

  it("clamps an oversized saved threads panel and remembers a drag from its visible edge", async () => {
    await reset();
    tutor.canUseTutor = true;
    const storageKey = "heurel:learn-threads-panel-width";
    localStorage.setItem(storageKey, "920");
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    await expect.element(page.getByTestId("learn-threads-sidebar")).toBeVisible();

    const panel = document.querySelector<HTMLElement>("[data-preview-panel-mode='inline']")!;
    expect(panel.offsetWidth).toBe(600);
    const handle = panel.querySelector<HTMLElement>('[role="separator"]')!;
    expect(handle.getAttribute("aria-orientation")).toBe("vertical");
    // Synthetic drag events have no active browser pointer to capture.
    using _capture = vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
    const pointer = { bubbles: true, pointerId: 1, button: 0 };
    await act(() => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientX: 900 }));
      handle.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: 1000 }));
    });
    expect(panel.offsetWidth).toBe(500);
    expect(localStorage.getItem(storageKey)).toBe("500");
    localStorage.removeItem(storageKey);
  });

  it("opens threads as tabs, switches and closes them, and walks back through the breadcrumb", async () => {
    await reset();
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    const tab = (threadId: string) =>
      document.querySelector<HTMLElement>(`[data-learn-thread-tab="${threadId}"]`);
    const room = page.getByTestId("learn-chat-room");
    expect(tabBarNewThread()).not.toBeNull();

    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(room).toHaveTextContent("picked");
    await expect.poll(() => tab("picked")?.dataset.activeTab).toBe("true");
    await expect.poll(tabBarNewThread).not.toBeNull();

    const breadcrumb = page.getByRole("navigation", { name: "Conversation breadcrumb" });
    await expect.element(breadcrumb).toHaveTextContent("ConversationsNew conversation");
    expect(breadcrumb.element().querySelector("[aria-current='page']")?.textContent).toBe(
      "New conversation",
    );
    await userEvent.click(breadcrumb.getByRole("button", { name: "Conversations" }));
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    await expect.element(breadcrumb).not.toBeInTheDocument();
    expect(tabBarNewThread()).not.toBeNull();
    expect(tab("picked")?.dataset.activeTab).toBe("false");

    sidebarPicks.threadId = "second";
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(room).toHaveTextContent("second");
    await expect.poll(() => tab("second")?.dataset.activeTab).toBe("true");

    await userEvent.click(threadsCrumb());
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    expect(tabBarNewThread()).not.toBeNull();
    expect(tab("picked")).not.toBeNull();
    expect(tab("second")?.dataset.activeTab).toBe("false");

    await userEvent.click(tab("picked")!.querySelector<HTMLElement>("button[aria-pressed]")!);
    await expect.element(room).toHaveTextContent("picked");

    await act(() => {
      tab("picked")!.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    });
    await expect.element(room).toHaveTextContent("second");
    expect(tab("picked")).toBeNull();

    await userEvent.click(
      tab("second")!.querySelector<HTMLElement>("button[aria-label='Close New conversation']")!,
    );
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    expect(tab("second")).toBeNull();
  });

  it("scrolls overflowing thread tabs with arrows and keeps the active tab in view", async () => {
    await reset();
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    await expect.element(page.getByTestId("embedded-thread-list")).toBeVisible();
    const threadIds = Array.from({ length: 12 }, (_, index) => `overflow-${index}`);
    await act(() => {
      useLearnStudioStore
        .getState()
        .setThreadTabs(
          threadIds.map((threadId) => ({ kind: "thread", threadId: ThreadId.make(threadId) })),
        );
    });
    sidebarPicks.threadId = threadIds.at(-1)!;
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    await expect.element(page.getByTestId("learn-chat-room")).toHaveTextContent("overflow-11");

    const scrollLeft = page.getByRole("button", { name: "Scroll tabs left" });
    const scrollRight = page.getByRole("button", { name: "Scroll tabs right" });
    await expect.element(scrollLeft).toBeVisible();
    await expect.element(scrollRight).toBeVisible();
    const viewport = document.querySelector<HTMLElement>(
      "[data-testid='learn-threads-sidebar'] [data-right-panel-tab-list] [data-slot='scroll-area-viewport']",
    )!;
    await expect.poll(() => viewport.scrollLeft).toBeGreaterThan(0);
    const activeTab = document.querySelector<HTMLElement>('[data-learn-thread-tab="overflow-11"]')!;
    expect(activeTab.dataset.activeTab).toBe("true");
    expect(activeTab.getBoundingClientRect().right).toBeLessThanOrEqual(
      viewport.getBoundingClientRect().right + 1,
    );
    await expect.element(scrollLeft).toBeEnabled();

    const scrolledTo = viewport.scrollLeft;
    await userEvent.click(scrollLeft);
    await expect.poll(() => viewport.scrollLeft).toBeLessThan(scrolledTo);
  });

  it("opens a saved web page as text without requesting its images, even with a .zip title", async () => {
    await reset(makeTree("standard", { courseUid: "modeling" }));
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    const session = cdp();
    const requests: string[] = [];
    const onRequest = ({ request }: { request: { url: string } }) => {
      if (request.url === "http://192.168.1.1/x") requests.push(request.url);
    };
    await session.send("Network.enable");
    await session.send("Network.setBlockedURLs", { urls: ["http://192.168.1.1/*"] });
    session.on("Network.requestWillBeSent", onRequest);
    try {
      await using screen = await render(<Workspace projectId={PROJECT} />, { router: "/learn" });
      const file = learnMaterialFile(
        ENVIRONMENT,
        { _tag: "Course", courseUid: "modeling" },
        {
          kind: "file",
          sourceId: "web-page",
          number: 3,
          name: "Exposure.zip",
          page: {
            site: "photos.test",
            type: "html",
            readAt: "2026-12-27T12:00:00Z",
            url: "https://photos.test/light",
          },
        },
      );
      await act(() => useLearnStudioStore.getState().openFile(file));
      await expect.element(screen.getByText("![](http://192.168.1.1/x)")).toBeVisible();
      await expect.element(screen.getByText("photos.test")).toBeVisible();
      const link = screen.getByRole("link", { name: "Open website" });
      await expect.element(link).toHaveAttribute("href", "https://photos.test/light");
      await expect.element(link).toHaveAttribute("target", "_blank");
      await expect.element(link).toHaveAttribute("rel", "noopener noreferrer");
      expect(screen.container.querySelector('img[src="http://192.168.1.1/x"]')).toBeNull();
      expect(requests).toEqual([]);
    } finally {
      session.off("Network.requestWillBeSent", onRequest);
      await session.send("Network.setBlockedURLs", { urls: [] });
      await session.send("Network.disable");
    }
  });

  it("opens files as tabs over the conversation, which returns when they close", async () => {
    await reset(makeTree("standard", { courseUid: "modeling" }));
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />, { router: "/learn" });
    sidebarPicks.threadId = "thread-1";
    await userEvent.click(page.getByRole("button", { name: "Pick thread" }));
    const room = page.getByTestId("learn-chat-room");
    await expect.element(room).toHaveTextContent("thread-1");

    const attachment = learnChatFile(ENVIRONMENT, {
      id: "one",
      name: "one.pdf",
      mimeType: "application/pdf",
      sizeBytes: 9,
    });
    const material = learnMaterialFile(
      ENVIRONMENT,
      { _tag: "Course", courseUid: "modeling" },
      {
        kind: "file",
        sourceId: "two",
        number: 1,
        name: "two.pdf",
      },
    );
    const tab = (name: string) => page.getByRole("button", { name, exact: true });
    const { openFile } = useLearnStudioStore.getState();
    await act(() => openFile(attachment));
    await act(() => openFile(material));
    await act(() => openFile(attachment));
    await expect.element(tab("one.pdf")).toHaveAttribute("aria-pressed", "true");
    await expect.element(tab("two.pdf")).toHaveAttribute("aria-pressed", "false");
    await expect.element(room).not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "Close one.pdf" }));
    await expect.element(tab("two.pdf")).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(tab("Maximize panel"));
    await userEvent.click(tab("Your material"));
    await expect.element(page.getByTestId("learn-course-details")).toBeVisible();
    await expect.element(tab("Maximize panel")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Close two.pdf" }));
    await expect.element(room).toHaveTextContent("thread-1");
  });

  it("starts New conversation as a client draft that keeps its tab once typed and becomes its thread when sent", async () => {
    await reset();
    tutor.canUseTutor = true;
    const startNewTutorThread = vi.fn(async () => null);
    tutor.startNewTutorThread = startNewTutorThread;
    const selectTutorThread = vi.fn();
    tutor.selectTutorThread = selectTutorThread;
    useLearnStudioStore.getState().setTutorOpen(true);
    await using _viewport = await widenViewport();
    await using screen = await render(<Workspace projectId={PROJECT} />, { router: "/learn" });
    const navigate = vi.spyOn(screen.router!, "navigate");
    const draftTab = (draftId: string) =>
      document.querySelector<HTMLElement>(`[data-learn-thread-tab="draft:${draftId}"]`);
    const room = page.getByTestId("learn-chat-room");
    const list = page.getByTestId("embedded-thread-list");
    const newThread = page.getByRole("button", { name: "Embedded new thread" });
    const shownDraft = () => room.query()?.getAttribute("data-draft") ?? "";

    await userEvent.click(newThread);
    await expect.poll(shownDraft).not.toBe("");
    const firstDraftId = shownDraft() as DraftId;
    const firstSession = useComposerDraftStore.getState().getDraftSession(firstDraftId);
    expect(firstSession).toMatchObject({ environmentId: ENVIRONMENT, projectId: PROJECT });
    await expect.element(room).toHaveTextContent(firstSession!.threadId);
    await expect.poll(() => draftTab(firstDraftId)?.dataset.activeTab).toBe("true");
    await expect
      .element(page.getByRole("navigation", { name: "Conversation breadcrumb" }))
      .toHaveTextContent("ConversationsNew conversation");
    expect(startNewTutorThread).not.toHaveBeenCalled();

    // An untouched draft leaves with the chat, and New conversation opens it again.
    await userEvent.click(threadsCrumb());
    await expect.element(list).toBeVisible();
    expect(draftTab(firstDraftId)).toBeNull();
    await userEvent.click(newThread);
    await expect.poll(shownDraft).toBe(firstDraftId);

    // A typed draft keeps its tab, titled by its prompt, and opens again from the list or its tab.
    await act(() => useComposerDraftStore.getState().setPrompt(firstDraftId, "Explain bevels"));
    await expect.poll(() => draftTab(firstDraftId)?.textContent).toBe("Explain bevels");
    await userEvent.click(threadsCrumb());
    await expect.element(list).toHaveAttribute("data-active-draft", firstDraftId);
    await expect.poll(() => draftTab(firstDraftId)?.dataset.activeTab).toBe("false");
    sidebarPicks.draftId = firstDraftId;
    await userEvent.click(page.getByRole("button", { name: "Pick draft" }));
    await expect.poll(shownDraft).toBe(firstDraftId);
    await userEvent.click(threadsCrumb());
    await userEvent.click(
      draftTab(firstDraftId)!.querySelector<HTMLElement>("button[aria-pressed]")!,
    );
    await expect.poll(shownDraft).toBe(firstDraftId);

    await userEvent.click(threadsCrumb());
    await userEvent.click(newThread);
    await expect.poll(shownDraft).not.toBe(firstDraftId);
    const secondDraftId = shownDraft();
    expect(secondDraftId).not.toBe("");
    expect(draftTab(firstDraftId)).not.toBeNull();
    expect(useComposerDraftStore.getState().getDraftSession(firstDraftId)).not.toBeNull();

    // Sending promotes the draft: its tab and room become the thread's, in place.
    await userEvent.click(
      draftTab(firstDraftId)!.querySelector<HTMLElement>("button[aria-pressed]")!,
    );
    await expect.poll(shownDraft).toBe(firstDraftId);
    const mountBefore = room.element().getAttribute("data-mount");
    const threadId = firstSession!.threadId;
    await act(() => {
      const store = useComposerDraftStore.getState();
      store.markDraftThreadPromoting(firstDraftId);
      store.finalizePromotedDraftThread(firstDraftId);
    });
    await expect.poll(shownDraft).toBe("");
    await expect.element(room).toHaveTextContent(threadId);
    expect(room.element().getAttribute("data-mount")).toBe(mountBefore);
    await expect
      .poll(
        () =>
          document.querySelector<HTMLElement>(`[data-learn-thread-tab="${threadId}"]`)?.dataset
            .activeTab,
      )
      .toBe("true");
    expect(draftTab(firstDraftId)).toBeNull();
    expect(selectTutorThread).toHaveBeenCalledWith(threadId);
    expect(useLearnStudioStore.getState().activeDraftId).toBeNull();
    expect(useLearnStudioStore.getState().threadTabs).toContainEqual({ kind: "thread", threadId });
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.router!.state.location.pathname).toBe("/learn");
  });

  it("shows no course details when there is no workspace", async () => {
    await reset();
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace workspaceRoot={null} />);
    await expect.element(page.getByText("What would you like to learn?")).toBeVisible();
    expect(page.getByTestId("learn-course-details").elements()).toHaveLength(0);
  });

  it("keeps an isolated check on the server and retries environment setup without filing a learner mistake", async () => {
    const doc: LearnNodeDocument = {
      ...NODE,
      kind: "hands-on",
      assessmentCapability: {
        hasExecutableCheck: true,
        hasFileCheck: false,
        hasTwinCheck: false,
        hasVisualCheck: false,
        verificationTier: "tier1-executable",
      },
    };
    const client = await reset(makeTree(), doc);
    client.runCheck.mockResolvedValue({
      ok: true,
      data: {
        ...doc,
        lastCheck: {
          outcomeStatus: "environment_blocked",
          passed: false,
          exitCode: null,
          ranAt: "2026-12-02T00:00:00Z",
          output: "Toolchain unavailable",
          truncated: false,
          usedDirenv: false,
        },
      },
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using screen = await render(<Workspace projectId={PROJECT} />);
    await userEvent.click(screen.getByRole("button", { name: /Run Check/ }));
    const reflection = page.getByRole("region", { name: "Reflect" });
    await expect.element(reflection.getByText("Environment blocked")).toBeVisible();
    expect(tutor.sendToTutor).not.toHaveBeenCalled();
    // The verdict is a dialog over the lesson; the details and blocked-setup banner stay once it closes.
    await userEvent.click(page.getByRole("button", { name: "Resume lesson" }));
    await expect.element(reflection).not.toBeInTheDocument();
    await expect.element(screen.getByTestId("learn-course-details")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Hide course details" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Retry preflight" }));
    await vi.waitFor(() => expect(client.preflight).toHaveBeenCalledTimes(2));
    expect(client.runCheck).toHaveBeenCalledOnce();
  });
  it("offers the library and a new course when a course is missing", async () => {
    const client = await reset();
    client.getTree.mockResolvedValue({ ok: false, code: "not_found", message: "No course" });
    tutor.canUseTutor = true;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace projectId={PROJECT} />);
    await expect.element(page.getByText("Tell the tutor what you want to learn.")).toBeVisible();
    await expect.element(page.getByText("No course yet")).toBeVisible();
    const library = page.getByRole("button", { name: "Library", exact: true }).last();
    const generate = page.getByRole("button", { name: "New course" }).last();
    await expect.element(library).toBeVisible();
    await expect.element(generate).toBeVisible();
  });

  it("follows the recommended path from the details card, steps along it, and leaves it with Escape", async () => {
    const client = await reset({ ...makeRouteTree(), resultsKey: "key-1" }, LOCKED_NODE);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const details = page.getByTestId("learn-course-details");
    const module = details.getByRole("region", { name: "Node" });
    const prerequisitesSection = module.getByTestId("learn-details-prerequisites");
    await expect.element(prerequisitesSection).toBeVisible();
    expect(getComputedStyle(prerequisitesSection.element()).borderTopWidth).toBe("0px");
    const needsFirst = prerequisitesSection.getByTestId("learn-details-blocked");
    await expect
      .element(prerequisitesSection.getByRole("button", { name: "Build route here" }))
      .not.toBeInTheDocument();
    // Needs first starts collapsed with its count, like Previous agents in thread details.
    await expect.element(needsFirst).toHaveAttribute("aria-expanded", "false");
    await expect.element(needsFirst).toMatchTextContent(/^Needs first\s*1$/);
    expect(details.getByRole("list", { name: "Prerequisites" }).elements()).toHaveLength(0);
    await userEvent.click(needsFirst);
    await expect.element(needsFirst).toHaveAttribute("aria-expanded", "true");
    await expect.element(needsFirst).toHaveTextContent("Needs first");
    const prerequisites = details.getByRole("list", { name: "Prerequisites" });
    await expect.element(prerequisites).toBeVisible();
    await userEvent.click(prerequisites.getByRole("button", { name: "Bevel & Weighted Normals" }));
    await expect
      .element(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.click(page.getByRole("button", { name: /^Clean Boolean Cutouts, / }));
    // Switching modules resets the list to collapsed.
    await expect.element(needsFirst).toHaveAttribute("aria-expanded", "false");
    await followRecommended();
    await expect
      .element(details.getByRole("button", { name: /Recommended path/ }))
      .toHaveAttribute("aria-current", "true");
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBe("boolean");
    // The choice is saved with the course, so other surfaces and later sessions resume it.
    expect(client.updateRoutes).toHaveBeenCalledWith(
      expect.objectContaining({
        resultsKey: "key-1",
        change: { action: "select", route: { kind: "goal", goalSlug: "boolean" } },
      }),
    );
    // The route opens on its first step still to do, not on the goal it leads to.
    await expect
      .element(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }))
      .toHaveAttribute("aria-pressed", "true");
    // Off-route steps leave the map until the route ends.
    await expect
      .poll(
        () =>
          document
            .querySelector('[data-slug="tips"]')
            ?.closest<HTMLElement>('[data-testid="learn-skill-node"]')?.dataset.inRoute ?? "gone",
      )
      .not.toBe("true");

    await userEvent.keyboard("]");
    await expect
      .element(page.getByRole("button", { name: /^Clean Boolean Cutouts, / }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("[[");
    await expect
      .element(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.keyboard("{Escape}");
    await expect.poll(() => useLearnStudioStore.getState().activeRouteGoalSlug).toBeNull();
    expect(client.updateRoutes).toHaveBeenLastCalledWith(
      expect.objectContaining({ change: { action: "select", route: null } }),
    );
    await expect.element(details.getByRole("region", { name: "Path" })).not.toBeInTheDocument();
    await expect
      .poll(
        () =>
          document
            .querySelector('[data-slug="tips"]')
            ?.closest<HTMLElement>('[data-testid="learn-skill-node"]')?.dataset.inRoute,
      )
      .toBe("true");
  });

  it("sends quick route changes one at a time and shows only the latest saved tree", async () => {
    const routeTree = makeRouteTree();
    const client = await reset(routeTree, LOCKED_NODE);
    const first = Promise.withResolvers<unknown>();
    const second = Promise.withResolvers<unknown>();
    client.updateRoutes
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    await followRecommended();
    await expect.poll(() => useLearnStudioStore.getState().activeRouteGoalSlug).toBe("boolean");
    await userEvent.keyboard("{Escape}");
    await expect.poll(() => useLearnStudioStore.getState().activeRouteGoalSlug).toBeNull();
    expect(client.updateRoutes).toHaveBeenCalledTimes(1);

    first.resolve({
      ok: true,
      data: { ...routeTree, routes: { saved: [], active: { kind: "goal", goalSlug: "boolean" } } },
    });
    await expect.poll(() => client.updateRoutes.mock.calls.length).toBe(2);
    expect(useLearnStudioStore.getState().tree?.routes).toBeUndefined();
    second.resolve({ ok: true, data: { ...routeTree, routes: { saved: [] } } });
    await expect.poll(() => useLearnStudioStore.getState().tree?.routes).toEqual({ saved: [] });
  });

  it("switches from a saved route to a guided path with the same goal without write access", async () => {
    const routeTree = makeRouteTree();
    const client = await reset(
      {
        ...routeTree,
        routes: {
          saved: [
            {
              id: "evening" as never,
              name: "Evening" as never,
              goalSlug: "boolean",
              steps: ["bevel", "boolean"] as never,
              missingSteps: [],
              createdAt: "2026-11-28T00:00:00.000Z",
              updatedAt: "2026-11-28T00:00:00.000Z",
            },
          ],
          active: { kind: "saved", routeId: "evening" as never },
        },
      },
      LOCKED_NODE,
    );
    rpc.canUpdateRoutes = false;
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="bevel" />);

    const surface = page.getByTestId("learn-skill-tree-canvas");
    await expect.element(surface).toHaveAttribute("data-route-mode", "route");
    const path = page.getByRole("region", { name: "Path" });
    await expect
      .element(path.getByRole("button", { name: /Evening/ }))
      .toHaveAttribute("aria-current", "true");
    expect(path.getByTestId("learn-route-progress").element().children).toHaveLength(2);
    await followRecommended();
    await expect
      .element(path.getByRole("button", { name: /Recommended path/ }))
      .toHaveAttribute("aria-current", "true");
    expect(path.getByTestId("learn-route-progress").element().children).toHaveLength(3);
    await userEvent.keyboard("{Escape}");
    await expect.element(surface).toHaveAttribute("data-route-mode", "full");
    expect(client.updateRoutes).not.toHaveBeenCalled();
  });

  it("opens an unlocked reading-only stub module instead of treating it as locked", async () => {
    const routeTree = makeRouteTree();
    const tree: LearnTreeSnapshot = {
      ...routeTree,
      nodes: [
        ...routeTree.nodes,
        {
          ...routeTree.nodes[1]!,
          slug: "notes",
          title: "Reading Notes",
          status: "stub",
          hasCheck: false,
        },
      ],
    };
    await reset(tree, {
      ...NODE,
      slug: "notes",
      title: "Reading Notes",
      status: "stub",
      hasCheck: false,
      prerequisites: ["basics"],
      steps: [],
      handsOn: false,
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="notes" followSelection />);
    await showGraph();
    await userEvent.click(page.getByRole("button", { name: /^Reading Notes, / }));

    const details = page.getByTestId("learn-course-details");
    const module = details.getByRole("region", { name: "Node" });
    await expect.element(module.getByRole("heading", { name: "Reading Notes" })).toBeVisible();
    await expect.element(module.getByRole("button", { name: "Open node" })).toBeVisible();
    await expect.element(page.getByTestId("learn-check-list-summary")).not.toBeInTheDocument();
    expect(details.getByRole("button", { name: "Build route here" }).elements()).toHaveLength(0);
    expect(details.getByRole("button", { name: /check locked/ }).elements()).toHaveLength(0);
    expect(details.getByText("Locked", { exact: true }).elements()).toHaveLength(0);

    await userEvent.click(module.getByRole("button", { name: "Open node" }));
    await expect.element(page.getByTestId("learn-lesson-reader")).toBeVisible();
    // A reading module with no check offers no check list and no Hands-On session.
    expect(page.getByTestId("learn-check-list-summary").elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: /Start Hands-On/ }).elements()).toHaveLength(0);
    expect(page.getByTestId("learn-hands-on-card").elements()).toHaveLength(0);
  });

  it("keeps an active cluster path visible before expanding the list", async () => {
    const base = makeRouteTree();
    await reset({
      ...base,
      recommendedGoal: "boolean",
      clusters: [
        { id: "basics", title: "Basics", color: "amber" },
        { id: "bevel", title: "Bevel", color: "amber" },
        { id: "tips", title: "Tips", color: "amber" },
      ],
      nodes: base.nodes.map((node) => ({
        ...node,
        cluster: node.slug === "boolean" ? undefined : node.slug,
      })),
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);
    const path = page.getByRole("region", { name: "Path" });
    await expect.element(path.getByTestId("learn-path-suggestions")).toBeVisible();
    act(() => useLearnStudioStore.getState().setActiveRouteGoalSlug("tips"));
    const tips = path.getByRole("button", { name: /Focus on Tips/ });
    await expect.element(tips).toHaveAttribute("aria-current", "true");
    await userEvent.click(path.getByRole("button", { name: "Show more" }));
    await expect.element(tips).toHaveAttribute("aria-current", "true");
    await expect.element(path.getByRole("button", { name: /Focus on Bevel/ })).toBeVisible();
    expect(path.getByTestId("learn-path-suggestion").elements()).toHaveLength(4);
  });

  it("keeps course writing in the Project section, off the map, and names what a planned step waits for", async () => {
    const base = makeRouteTree();
    const writingTree: LearnTreeSnapshot = {
      ...base,
      clusters: [{ id: "cleanup", title: "Cleanup", color: "amber" }],
      nodes: base.nodes.map((node) =>
        node.slug === "boolean" ? { ...node, readiness: "planned", cluster: "cleanup" } : node,
      ),
    };
    await reset(writingTree, LOCKED_NODE);
    await using _viewport = await widenViewport();
    {
      await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);
      const details = page.getByTestId("learn-course-details");
      // Course writing stays in details while the map shows the recommended path.
      await expect
        .element(page.getByTestId("learn-skill-tree-canvas"))
        .toHaveAttribute("data-route-mode", "route");
      expect(page.getByText(/Course in progress/).elements()).toHaveLength(0);
      await expect
        .element(details.getByTestId("learn-course-writing-indicator"))
        .toMatchTextContent(/^3\/4/);

      const step = details.getByRole("region", { name: "Node" }).getByTestId("learn-step-writing");
      await expect.element(step).toMatchTextContent(/written in the next chapter/);
      await expect.element(step).toMatchTextContent(/none can run in this workspace/);
      await expect
        .element(step.getByRole("button", { name: "Write chapter Cleanup" }))
        .toBeDisabled();
      expect(details.getByRole("button", { name: "Open node" }).elements()).toHaveLength(0);
    }
    tutor.canUseTutor = true;
    {
      await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);
      const details = page.getByTestId("learn-course-details");
      await userEvent.click(details.getByTestId("learn-details-project-toggle"));
      const status = details.getByTestId("learn-course-writing");
      await expect.element(status).toMatchTextContent(/3 of 4 lessons/);
      expect(status.element().textContent).not.toMatch(/none can run/);
      await userEvent.click(status.getByRole("button", { name: "Write chapter Cleanup" }));
      await expect.poll(() => tutor.sendToTutor.mock.calls.length).toBe(1);
      expect(tutor.sendToTutor.mock.calls[0]?.[0]).toMatchObject({ forceNewThread: true });
    }
  });

  it("updates the closed details toggle sign and preserves the open lesson, answer, and focus when a chapter finishes", async () => {
    const { applyLearnWritingStreamEvent, EMPTY_LEARN_WRITING } =
      await import("@heurel/client-runtime/state/learn");
    const { ProviderInstanceId } = await import("@heurel/contracts/providerInstance");
    const base = makeRouteTree();
    const writingTree: LearnTreeSnapshot = {
      ...base,
      courseUid: "uid-staged",
      clusters: [{ id: "functions", title: "Functions", color: "amber" }],
      nodes: base.nodes.map((node) =>
        node.slug === "boolean" ? { ...node, readiness: "planned", cluster: "functions" } : node,
      ),
    };
    const readyTree: LearnTreeSnapshot = {
      ...writingTree,
      updatedAt: "2026-12-28T12:00:00.000Z",
      nodes: writingTree.nodes.map((node) =>
        node.slug === "boolean" ? { ...node, readiness: undefined } : node,
      ),
    };
    const lessonDoc: LearnNodeDocument = {
      ...LOCKED_NODE,
      courseId: writingTree.courseId,
      slug: "tips",
      title: "Quick Tips",
      status: "active",
      quiz: {
        questions: [
          {
            id: "q1",
            kind: "short-answer",
            prompt: "Name one cleanup tip.",
            sampleAnswer: "recalculate normals",
            explanation: "Recalculate normals after edits.",
          },
        ],
      },
    };
    const writerThread = ThreadId.make("writer-fn-live");
    const makeWriterShell = (hasPendingApprovals: boolean) =>
      ({
        environmentId: ENVIRONMENT,
        id: writerThread,
        projectId: PROJECT,
        title: "Write chapter: Functions",
        createdAt: "2026-12-28T10:00:00.000Z",
        updatedAt: "2026-12-28T10:01:00.000Z",
        archivedAt: null,
        deletedAt: null,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        providerInstanceId: ProviderInstanceId.make("codex"),
        runtimeMode: "auto-accept-edits",
        interactionMode: "default",
        source: { status: "running", updatedAt: "2026-12-28T10:01:00.000Z" },
        runtime: {
          status: "running",
          activeRunId: null,
          providerInstanceId: ProviderInstanceId.make("codex"),
          providerName: "Codex",
          lastError: null,
          lastErrorClass: null,
          lastErrorCode: null,
          usageLimitResetAt: null,
          updatedAt: "2026-12-28T10:01:00.000Z",
        },
        latestRun: null,
        hasPendingApprovals,
        hasPendingUserInput: false,
        pendingBackgroundTasks: [],
        limitRecovery: null,
        snoozedUntil: null,
        settledOverride: null,
      }) as unknown as import("@heurel/client-runtime/state/models").EnvironmentThreadShell;

    const emitWriting = (event: import("@heurel/contracts/learn").LearnWritingStreamEvent) => {
      rpc.writingState = applyLearnWritingStreamEvent(rpc.writingState, event);
      for (const listener of rpc.writingListeners) listener(rpc.writingState);
    };

    rpc.chapterWriterSupported = true;
    rpc.writingState = EMPTY_LEARN_WRITING;
    rpc.threadShells.clear();
    rpc.threadShells.set(writerThread, makeWriterShell(false));
    let currentTree = writingTree;
    const client = await reset(writingTree, lessonDoc);
    client.getTree.mockImplementation(async () => ({ ok: true, data: currentTree }));
    useLearnStudioStore.getState().setLessonOpen(true);
    useLearnStudioStore.getState().setDetailsOpen(false);
    await using _viewport = await widenViewport();
    try {
      await using _screen = await render(<Workspace initialNodeSlug="tips" followSelection />);

      const input = page.getByRole("textbox").first();
      await expect.element(input).toBeVisible();
      await userEvent.click(input);
      await userEvent.fill(input, "draft answer");
      expect(document.activeElement).toBe(input.element());

      // Start writing: closed details button shows quiet sign + writing accessible name.
      await act(() => {
        emitWriting({
          _tag: "Upsert",
          course: {
            courseUid: "uid-staged",
            workspaceRoot: writingTree.workspaceRoot,
            writing: {
              stage: "continue:boolean",
              slugs: ["boolean"],
              clusterTitle: "Functions",
              threadId: writerThread,
              startedBy: "learner",
              startedAt: "2026-12-28T10:00:00.000Z",
            },
          },
        });
      });
      await expect
        .element(page.getByRole("button", { name: "Show course details, writing Functions" }))
        .toBeVisible();
      await expect
        .element(page.getByTestId("learn-details-writing-dot"))
        .toHaveAttribute("data-indicator", "writing");

      // Approval needed: closed details button switches to warning sign + "Functions needs your OK".
      rpc.threadShells.set(writerThread, makeWriterShell(true));
      await act(() => {
        emitWriting({
          _tag: "Upsert",
          course: {
            courseUid: "uid-staged",
            workspaceRoot: writingTree.workspaceRoot,
            writing: {
              stage: "continue:boolean",
              slugs: ["boolean"],
              clusterTitle: "Functions",
              threadId: writerThread,
              startedBy: "learner",
              startedAt: "2026-12-28T10:00:01.000Z",
            },
          },
        });
      });
      await expect
        .element(page.getByRole("button", { name: "Show course details, Functions needs your OK" }))
        .toBeVisible();
      await expect
        .element(page.getByTestId("learn-details-writing-dot"))
        .toHaveAttribute("data-indicator", "attention");

      // Chapter finishes: course reloads silently; open lesson, typed answer, and focus stay intact.
      currentTree = readyTree;
      await act(() => {
        emitWriting({
          _tag: "Removed",
          courseUid: "uid-staged",
          workspaceRoot: writingTree.workspaceRoot,
        });
      });
      await expect.poll(() => client.getTree.mock.calls.length).toBeGreaterThanOrEqual(2);
      await expect.element(input).toHaveValue("draft answer");
      expect(document.activeElement).toBe(input.element());
    } finally {
      rpc.chapterWriterSupported = false;
      rpc.writingState = EMPTY_LEARN_WRITING;
      rpc.threadShells.clear();
    }
  });

  it("shows the saved route's own order alongside a directly selectable recommendation", async () => {
    const route = {
      id: "route-tips",
      name: "Tips first",
      steps: ["tips", "bevel"],
      createdAt: "2026-12-16T00:00:00.000Z",
      updatedAt: "2026-12-16T00:00:00.000Z",
      missingSteps: [],
    };
    const base = makeRouteTree();
    const client = await reset(
      { ...base, routes: { saved: [route], active: { kind: "saved", routeId: route.id } } },
      LOCKED_NODE,
    );
    client.updateRoutes.mockImplementation(async () => ({
      ok: true,
      data: { ...base, routes: { saved: [route] } },
    }));
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const details = page.getByTestId("learn-course-details");
    const toggle = details.getByTestId("learn-details-path-toggle");
    await expect.element(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(toggle);
    await expect.element(toggle).toHaveTextContent("Path0 / 2");
    await userEvent.click(toggle);
    await userEvent.click(details.getByTestId("learn-details-project-toggle"));
    const saved = details.getByRole("button", { name: /Tips first/ });
    await expect.element(saved).toHaveAttribute("aria-current", "true");
    await expect.element(saved).toMatchTextContent(/0 of 2 done/);
    // The saved order leads, not the recommended path's first open step.
    await expect
      .element(details.getByTestId("learn-details-next"))
      .toHaveTextContent("Up next: Quick Tips");

    await followRecommended();
    await expect.element(saved).not.toBeInTheDocument();
    await expect
      .element(details.getByRole("button", { name: /Recommended path/ }))
      .toHaveAttribute("aria-current", "true");
    await expect
      .element(details.getByTestId("learn-details-next"))
      .toHaveTextContent("Up next: Bevel & Weighted Normals");
  });

  it("switches paths directly and moves progress to the selected row", async () => {
    const routeTree = makeRouteTree();
    const tree: LearnTreeSnapshot = {
      ...routeTree,
      clusters: [{ id: "modeling", title: "Modeling", color: "amber" }],
      nodes: [
        ...routeTree.nodes.map((node) => ({ ...node, cluster: "modeling" })),
        {
          ...routeTree.nodes[2]!,
          slug: "shading",
          title: "Shading Cleanup",
          prerequisites: ["boolean"],
        },
      ],
    };
    await reset(tree, LOCKED_NODE);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const path = page.getByTestId("learn-course-details").getByRole("region", { name: "Path" });
    const recommended = path.getByRole("button", { name: /Recommended path/ });
    const focus = path.getByRole("button", { name: /Focus on Modeling/ });
    await expect.element(recommended).toHaveAttribute("aria-current", "true");
    expect(recommended.getByTestId("learn-route-progress").element().children).toHaveLength(4);
    await expect
      .element(focus)
      .toMatchTextContent(/to Clean Boolean Cutouts · 2 steps · about \d+ min/);
    await expect
      .element(path.getByRole("button", { name: /Exit route|Route options|Clear path/ }))
      .not.toBeInTheDocument();

    await userEvent.click(focus);
    await expect.element(focus).toHaveAttribute("aria-current", "true");
    await expect.element(focus).toMatchTextContent(/1 of 3 done/);
    expect(focus.getByTestId("learn-route-progress").element().children).toHaveLength(3);
    await expect.element(recommended).not.toHaveAttribute("aria-current");
    await expect.element(recommended.getByTestId("learn-route-progress")).not.toBeInTheDocument();
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBe("boolean");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByRole("button", { name: /^Clean Boolean Cutouts, / }))
      .toHaveAttribute("aria-pressed", "true");

    await userEvent.click(recommended);
    await expect.element(recommended).toHaveAttribute("aria-current", "true");
    await expect.element(focus).not.toHaveAttribute("aria-current");
    expect(recommended.getByTestId("learn-route-progress").element().children).toHaveLength(4);
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBe("shading");
    await showGraph();
    await expect.element(path).not.toBeInTheDocument();
  });

  it("lists every unmet prerequisite up the tree under Needs first, in learning order", async () => {
    const routeTree = makeRouteTree();
    const tree: LearnTreeSnapshot = {
      ...routeTree,
      nodes: [
        ...routeTree.nodes,
        {
          ...routeTree.nodes[2]!,
          slug: "shading",
          title: "Shading Cleanup",
          prerequisites: ["boolean"],
        },
      ],
    };
    await reset(tree, { ...LOCKED_NODE, slug: "shading", title: "Shading Cleanup" });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="shading" followSelection />);

    const details = page.getByTestId("learn-course-details");
    const needsFirst = details.getByTestId("learn-details-blocked");
    await expect.element(needsFirst).toMatchTextContent(/^Needs first\s*2$/);
    await userEvent.click(needsFirst);
    const prerequisites = details.getByRole("list", { name: "Prerequisites" });
    await expect.element(prerequisites).toBeVisible();
    expect(
      prerequisites
        .getByRole("button")
        .elements()
        .map((row) => row.textContent),
    ).toEqual(["Bevel & Weighted Normals", "Clean Boolean Cutouts"]);

    await userEvent.click(prerequisites.getByRole("button", { name: "Clean Boolean Cutouts" }));
    await expect
      .element(page.getByRole("button", { name: /^Clean Boolean Cutouts, / }))
      .toHaveAttribute("aria-pressed", "true");
  });

  it("pages long Needs first lists from 2 items into a bounded scrollable list", async () => {
    const baseTree = makeRouteTree();
    const template = baseTree.nodes[2]!;
    const nodes: LearnTreeSnapshot["nodes"] = Array.from({ length: 11 }, (_, index) => {
      const stepNumber = index + 1;
      return {
        ...template,
        slug: `step-${stepNumber}`,
        title: `Step ${stepNumber}`,
        status: stepNumber === 1 ? "active" : "locked",
        prerequisites: stepNumber === 1 ? [] : [`step-${stepNumber - 1}`],
      };
    });
    const tree = makeTree("standard", { nodes });
    await reset(tree, {
      ...LOCKED_NODE,
      slug: "step-11",
      title: "Step 11",
      prerequisites: ["step-10"],
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="step-11" followSelection />);

    const details = page.getByTestId("learn-course-details");
    const needsFirst = details.getByTestId("learn-details-blocked");
    await expect.element(needsFirst).toMatchTextContent(/^Needs first\s*10$/);
    await userEvent.click(needsFirst);

    const prerequisites = details.getByRole("list", { name: "Prerequisites" });
    await expect.element(prerequisites).toBeVisible();
    await expect.poll(() => prerequisites.element().querySelectorAll("li").length).toBe(2);
    expect(prerequisites.element().scrollHeight).toBeLessThanOrEqual(
      prerequisites.element().clientHeight,
    );

    await userEvent.click(details.getByRole("button", { name: "Show 6 more" }));
    await expect.poll(() => prerequisites.element().querySelectorAll("li").length).toBe(8);
    expect(prerequisites.element().scrollHeight).toBeGreaterThan(
      prerequisites.element().clientHeight,
    );

    await userEvent.click(details.getByRole("button", { name: "Show 2 more" }));
    await expect.poll(() => prerequisites.element().querySelectorAll("li").length).toBe(10);
    await expect
      .element(details.getByRole("button", { name: /^Show \d+ more$/ }))
      .not.toBeInTheDocument();
    await expect.element(prerequisites).toHaveFocus();
  });

  it("scrolls an overflowing course details card with a hover-only scrollbar", async () => {
    await reset(makeRouteTree(), LOCKED_NODE);
    await using _viewport = await widenViewport(1400, 420);
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);
    await userEvent.click(page.getByTestId("learn-details-project-toggle"));

    await userEvent.hover(workspaceHeader());
    const details = page.getByTestId("learn-course-details");
    await expect.element(details).toBeVisible();

    const viewport = () =>
      details.element().querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
    const scrollbar = () =>
      details
        .element()
        .querySelector<HTMLElement>(
          '[data-slot="scroll-area-scrollbar"][data-orientation="vertical"]',
        )!;

    await expect.poll(() => viewport().scrollHeight > viewport().clientHeight).toBe(true);
    expect(viewport().scrollWidth).toBeLessThanOrEqual(viewport().clientWidth);
    const footer = details.getByTestId("learn-map-footer");
    await expect.element(footer.getByRole("button", { name: "Zoom in" })).toBeVisible();
    expect(viewport().contains(footer.element())).toBe(false);
    expect(scrollbar()).not.toBeNull();
    expect(scrollbar().hasAttribute("data-hovering")).toBe(false);
    await expect.poll(() => getComputedStyle(scrollbar()).opacity).toBe("0");

    // The map controls portaled into the card bubble React pointer events to the map, so hover a card row.
    await userEvent.hover(details.getByTestId("learn-details-project-toggle"));
    await expect.poll(() => scrollbar().hasAttribute("data-hovering")).toBe(true);
    await expect.poll(() => getComputedStyle(scrollbar()).opacity).toBe("1");

    await showGraph();
    await userEvent.click(details.getByText("Filters", { exact: true }));
    const top = footer.element().getBoundingClientRect().top;
    viewport().scrollTop = viewport().scrollHeight;
    expect(viewport().scrollTop).toBeGreaterThan(0);
    expect(footer.element().getBoundingClientRect().top).toBe(top);
    await userEvent.click(footer.getByRole("button", { name: "Fit" }));
  });

  it("shows a locked lesson preview and returns to Graph without building a custom route", async () => {
    const client = await reset(makeRouteTree(), {
      ...LOCKED_NODE,
      previewOnly: true,
      teaser: "Subtract a shape from a solid.",
      canUnlockByCheck: false,
      blockingPrerequisites: [
        {
          slug: "bevel",
          title: "Bevel & Weighted Normals",
          kind: "hands-on",
          cognitiveType: "procedure",
          canUnlockByQuiz: false,
        },
      ],
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);

    const banner = page.getByTestId("learn-locked-lesson-banner");
    await expect.element(banner.getByText("Subtract a shape from a solid.")).toBeVisible();
    await expect.element(banner.getByText("Complete these hands-on lessons first")).toBeVisible();
    await expect.element(banner.getByText("Check now to unlock")).not.toBeInTheDocument();
    await expect.element(page.getByTestId("learn-article-header")).not.toBeInTheDocument();
    expect(client.markRead).not.toHaveBeenCalled();
    await expect.element(banner).toBeVisible();
    const details = page.getByTestId("learn-course-details");
    await expect
      .element(page.getByRole("button", { name: /^Build route/ }))
      .not.toBeInTheDocument();
    await expect.element(page.getByTestId("learn-map-footer")).not.toBeInTheDocument();
    await expect.element(details.getByRole("button", { name: "Back to map" })).toBeVisible();
    expect(details.getByRole("button", { name: /check locked/ }).elements()).toHaveLength(0);
    await expect
      .element(banner.getByRole("button", { name: "Go to Bevel & Weighted Normals" }))
      .toBeVisible();
    await userEvent.click(details.getByRole("button", { name: "Back to map" }));
    await showGraph();
    await expect.element(page.getByTestId("learn-lesson-reader")).not.toBeInTheDocument();
    await expect.element(details.getByTestId("learn-map-footer")).toBeVisible();
    await expect.element(details.getByText("Graph settings")).toBeVisible();
    expect(useLearnStudioStore.getState().activeRouteGoalSlug).toBeNull();
    expect(useLearnStudioStore.getState().lessonOpen).toBe(false);
  });

  it("opens the full locked lesson only after passing its prerequisite check", async () => {
    const tree = { ...makeRouteTree(), resultsKey: "rk-unlock" };
    const client = await reset(tree, {
      ...LOCKED_NODE,
      resultsKey: tree.resultsKey,
      previewOnly: true,
      teaser: "Subtract a shape from a solid.",
      blockingPrerequisites: [
        {
          slug: "bevel",
          title: "Bevel & Weighted Normals",
          kind: "quiz",
          cognitiveType: "memory",
          canUnlockByQuiz: true,
        },
      ],
      canUnlockByCheck: true,
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="boolean" followSelection />);
    await userEvent.click(page.getByRole("button", { name: "Check now to unlock" }));
    expect(client.getUnlockCheck).toHaveBeenCalledWith(
      expect.objectContaining({ nodeSlug: "boolean", resultsKey: tree.resultsKey }),
    );
    await userEvent.click(page.getByLabelText("Extra edge loops"));
    client.unlockByCheck.mockResolvedValueOnce({
      ok: false,
      code: "invalid_request",
      message: "Try the check again.",
    });
    await userEvent.click(page.getByRole("button", { name: "Finish and check" }));
    await expect.element(page.getByText("Try the check again.")).toBeVisible();
    expect(client.unlockByCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeSlug: "boolean",
        resultsKey: tree.resultsKey,
        sampleRevision: "unlock-1",
        unassisted: true,
        answers: [{ nodeSlug: "bevel", questionId: "q-1", selectedIndices: [0] }],
      }),
    );
    client.readNode.mockResolvedValue({
      ok: true,
      data: {
        ...LOCKED_NODE,
        status: "active",
        zoomContent: { ...NODE.zoomContent, material: "A freshly unlocked lesson." },
      },
    });
    client.unlockByCheck.mockResolvedValue({
      ok: true,
      data: {
        ...tree,
        nodes: tree.nodes.map((n) => (n.slug === "boolean" ? { ...n, status: "active" } : n)),
      },
    });
    await userEvent.click(page.getByRole("button", { name: "Finish and check" }));
    await expect.element(page.getByTestId("learn-article-header")).toBeVisible();
    await expect.element(page.getByTestId("learn-locked-lesson-banner")).not.toBeInTheDocument();
    expect(client.markRead).not.toHaveBeenCalled();
  });

  it("filters to core modules and drops the Core filter when side missions disappear", async () => {
    const client = await reset(makeRouteTree(), {
      ...NODE,
      checkSpec: { command: "python check_bevel.py" },
    });
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="bevel" />);

    await showGraph();
    await userEvent.click(
      page.getByTestId("learn-course-details").getByText("Filters", { exact: true }),
    );
    await userEvent.click(page.getByRole("button", { name: "Core" }));
    expect(useLearnStudioStore.getState().selectedFilter).toBe("core");
    await expect
      .element(page.getByRole("button", { name: /^Quick Tips, / }))
      .toHaveAttribute("data-dimmed", "true");

    await userEvent.click(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }));
    // A check refreshes the tree; this one comes back without its side mission.
    const coreOnly = makeRouteTree();
    client.getTree.mockResolvedValue({
      ok: true,
      data: { ...coreOnly, nodes: coreOnly.nodes.filter((node) => node.slug !== "tips") },
    });
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "C", code: "KeyC", shiftKey: true, ...MOD }),
    );
    await expect.element(page.getByRole("button", { name: "Core" })).not.toBeInTheDocument();
    expect(useLearnStudioStore.getState().selectedFilter).toBe("all");
  });

  it("lets the learner accept or discard journal proposals and remove saved journal entries", async () => {
    const proposalAccept = {
      id: "journal-proposal-1",
      courseId: "hard-surface",
      kind: "mission" as const,
      text: "Build a clean hard-surface sci-fi crate by Friday.",
      summary: "Hard-surface crate goal",
      status: "pending" as const,
      createdAt: "2026-12-07T00:00:00.000Z",
      updatedAt: "2026-12-07T00:00:00.000Z",
    };
    const proposalDiscard = {
      id: "journal-proposal-2",
      courseId: "hard-surface",
      kind: "insight" as const,
      nodeSlug: "bevel",
      text: "Apply scale before adding Bevel.",
      summary: "Apply scale first",
      status: "pending" as const,
      createdAt: "2026-12-07T00:01:00.000Z",
      updatedAt: "2026-12-07T00:01:00.000Z",
    };
    const savedEntry = {
      id: "journal-1",
      kind: "mission" as const,
      text: proposalAccept.text,
      createdAt: "2026-12-07T00:02:00.000Z",
    };

    const initialTree = makeTree("standard", {
      pendingJournalProposals: [proposalAccept, proposalDiscard],
    });
    const afterAcceptTree = makeTree("standard", {
      journal: [savedEntry],
      pendingJournalProposals: [proposalDiscard],
    });
    const afterDiscardTree = makeTree("standard", {
      journal: [savedEntry],
    });
    const afterRemoveTree = makeTree("standard");

    const client = await reset(initialTree, NODE);
    client.appendJournal.mockResolvedValueOnce({ ok: true, data: afterAcceptTree });
    client.removeJournalEntry
      .mockResolvedValueOnce({ ok: true, data: afterDiscardTree })
      .mockResolvedValueOnce({ ok: true, data: afterRemoveTree });

    await using _viewport = await widenViewport();
    await using screen = await render(<Workspace initialNodeSlug="bevel" />);
    await showGraph();
    await userEvent.click(page.getByRole("button", { name: /^Bevel & Weighted Normals, / }));
    await expect.element(screen.getByTestId("learn-journal-section")).toBeInTheDocument();
    const journalToggle = page.getByTestId("learn-journal-toggle");
    await expect.element(journalToggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(journalToggle);

    // The map lists proposals in the details card. Inside a lesson the reader owns them.
    const detailsProposal = (id: string) =>
      page.elementLocator(
        document.querySelector(`[data-learn-details-journal-proposal-id="${id}"]`)!,
      );
    await expect.element(detailsProposal("journal-proposal-1")).toBeVisible();
    expect(document.querySelectorAll("[data-learn-journal-proposal-id]")).toHaveLength(0);
    await userEvent.click(
      detailsProposal("journal-proposal-1").getByRole("button", { name: "Accept" }),
    );
    expect(client.appendJournal).toHaveBeenCalledWith({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      kind: "mission",
      text: proposalAccept.text,
      proposalId: proposalAccept.id,
    });

    await expect.element(detailsProposal("journal-proposal-2")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Open node" }));
    const reader = page.getByTestId("learn-lesson-reader");
    await expect.element(reader.getByText(proposalDiscard.summary)).toBeVisible();
    await expect.element(page.getByTestId("learn-course-details")).toBeVisible();
    await expect.element(page.getByTestId("learn-journal-section")).not.toBeInTheDocument();
    await userEvent.click(
      page.getByTestId("learn-course-details").getByRole("button", { name: "Back to map" }),
    );
    await expect.element(page.getByTestId("learn-journal-section")).toBeVisible();
    await userEvent.click(journalToggle);
    await userEvent.click(
      detailsProposal("journal-proposal-2").getByRole("button", { name: "Discard" }),
    );
    expect(client.removeJournalEntry).toHaveBeenNthCalledWith(1, {
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      entryId: proposalDiscard.id,
    });

    // Remove the saved journal entry from the Learning Journal section in Course Details.
    const savedEntryCard = page.elementLocator(
      document.querySelector('[data-learn-journal-entry-id="journal-1"]')!,
    );
    await expect.element(savedEntryCard).toBeVisible();
    await userEvent.click(savedEntryCard.getByRole("button", { name: "Remove journal entry" }));
    expect(client.removeJournalEntry).toHaveBeenNthCalledWith(2, {
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      entryId: savedEntry.id,
    });
    await expect.element(page.getByTestId("learn-journal-section")).not.toBeInTheDocument();
  });

  it("tests out eligible cluster nodes after a >= 90% unassisted quiz and reverses on Redo this cluster", async () => {
    const baseSummary = {
      childrenSlugs: [] as string[],
      hasCheck: true,
      isOverlaySplit: false,
      pendingProposalCount: 0,
      orphanedPatchCount: 0,
      hasPendingTwinRep: false,
      cluster: "mesh-basics",
    };
    const initialTree = makeTree("standard", {
      clusters: [{ id: "mesh-basics", title: "Mesh Basics", color: "amber" }],
      resultsKey: "key-1",
      nodes: [
        {
          ...baseSummary,
          slug: "shortcuts-memory",
          title: "Viewport Shortcuts",
          status: "active",
          kind: "quiz",
          cognitiveType: "memory",
          hasQuiz: true,
        },
        {
          ...baseSummary,
          slug: "bevel-procedure",
          title: "Bevel Edge",
          status: "active",
          kind: "hands-on",
          cognitiveType: "procedure",
        },
        {
          ...baseSummary,
          slug: "topology-design",
          title: "Topology Critique",
          status: "active",
          kind: "hands-on",
          cognitiveType: "design",
        },
      ],
    });
    const testedOutTree = makeTree("standard", {
      clusters: [{ id: "mesh-basics", title: "Mesh Basics", color: "amber" }],
      resultsKey: "key-1",
      nodes: [
        {
          ...baseSummary,
          slug: "shortcuts-memory",
          title: "Viewport Shortcuts",
          status: "owned",
          kind: "quiz",
          cognitiveType: "memory",
          hasQuiz: true,
          testedOut: true,
        },
        {
          ...baseSummary,
          slug: "bevel-procedure",
          title: "Bevel Edge",
          status: "active",
          kind: "hands-on",
          cognitiveType: "procedure",
        },
        {
          ...baseSummary,
          slug: "topology-design",
          title: "Topology Critique",
          status: "active",
          kind: "hands-on",
          cognitiveType: "design",
        },
      ],
    });
    const quizNode: LearnNodeDocument = {
      ...NODE,
      slug: "shortcuts-memory",
      title: "Viewport Shortcuts",
      kind: "quiz",
      cluster: "mesh-basics",
      cognitiveType: "memory",
      handsOn: false,
      quiz: {
        questions: [
          {
            id: "q1",
            kind: "single-choice",
            prompt: "Which key orbits the viewport?",
            options: ["Middle mouse", "Tab"],
            correctIndices: [0],
            explanation: "Middle mouse orbits the 3D viewport.",
          },
        ],
      },
    };

    const client = await reset(initialTree, quizNode);
    client.recordExternalCheck.mockResolvedValue({
      ok: true,
      data: { ...quizNode, status: "owned" },
    });
    client.getTree.mockResolvedValue({ ok: true, data: initialTree });
    client.testOutCluster.mockResolvedValueOnce({
      ok: true,
      data: {
        passed: true,
        testedOutSlugs: ["shortcuts-memory"],
        excludedSlugs: ["bevel-procedure"],
        tree: testedOutTree,
      },
    });
    client.redoCluster.mockResolvedValueOnce({ ok: true, data: initialTree });

    useLearnStudioStore.getState().setLessonOpen(true);
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace initialNodeSlug="shortcuts-memory" />);

    await expect
      .element(page.getByTestId("learn-details-cognitive-type"))
      .toHaveTextContent("Memory");

    // Answer the quiz correctly (100% >= 90% unassisted) and click Test out Mesh Basics.
    await userEvent.click(page.getByText("Middle mouse"));
    await userEvent.click(page.getByRole("button", { name: "Check answer" }));
    await userEvent.click(page.getByRole("button", { name: "See results" }));
    const testOutButton = page.getByTestId("learn-quiz-test-out-cluster");
    await expect.element(testOutButton).toBeVisible();
    // Procedure and design nodes stay out of a quiz test-out, and the copy says why for each.
    const excluded = page.getByTestId("learn-quiz-test-out-excluded");
    for (const line of [
      "1 memory or concept node can test out.",
      "1 procedure node still needs a real check.",
      "1 design node still needs an explain-back.",
    ]) {
      await expect.element(excluded.getByText(line)).toBeVisible();
    }
    await userEvent.click(testOutButton);

    expect(client.testOutCluster).toHaveBeenCalledWith({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      clusterId: "mesh-basics",
      resultsKey: "key-1",
      score: 1,
      unassisted: true,
    });

    // Tested-out status and Redo this cluster action appear; clicking Redo reverses test-out.
    await expect.element(page.getByTestId("learn-details-tested-out")).toBeVisible();
    const redoButton = page.getByTestId("learn-redo-cluster");
    await expect.element(redoButton).toBeVisible();
    await userEvent.click(redoButton);

    expect(client.redoCluster).toHaveBeenCalledWith({
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      resultsKey: "key-1",
      clusterId: "mesh-basics",
    });
    await expect.element(page.getByTestId("learn-redo-cluster")).not.toBeInTheDocument();
  });

  it("hides course details during a lesson on narrow screens, hides test-out when mastered, and keeps stacked editor inset", async () => {
    const ownedClusterTree = makeTree("standard", {
      clusters: [{ id: "mesh-basics", title: "Mesh Basics", color: "amber" }],
      nodes: [
        {
          slug: "bevel",
          title: "Bevel & Weighted Normals",
          status: "owned",
          kind: "hands-on",
          cognitiveType: "concept",
          cluster: "mesh-basics",
          childrenSlugs: ["mesh-quiz"],
          hasCheck: true,
          isOverlaySplit: false,
          pendingProposalCount: 0,
          orphanedPatchCount: 0,
          hasPendingTwinRep: false,
        },
        {
          slug: "mesh-quiz",
          title: "Mesh Quiz",
          status: "owned",
          kind: "quiz",
          cognitiveType: "memory",
          hasQuiz: true,
          cluster: "mesh-basics",
          childrenSlugs: [],
          hasCheck: true,
          isOverlaySplit: false,
          pendingProposalCount: 0,
          orphanedPatchCount: 0,
          hasPendingTwinRep: false,
        },
      ],
    });
    await reset(ownedClusterTree, {
      ...NODE,
      exercisePath: "src/main.go",
      hasCheck: true,
      checkSpec: { command: "go test ./..." },
    });

    await using _narrow = await widenViewport(640, 800);
    await using screen = await render(<Workspace />);
    await expect.element(screen.getByTestId("learn-map-controls")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Show course details" }));
    // On the map, already-owned memory/concept nodes do not offer a cluster diagnostic.
    await expect.element(screen.getByTestId("learn-course-details")).toBeVisible();
    expect(screen.getByTestId("learn-open-cluster-diagnostic").query()).toBeNull();

    // Below md, entering a lesson collapses the floating sidebar so it never covers the text.
    await userEvent.click(screen.getByRole("button", { name: "Review node" }));
    await expect.element(screen.getByTestId("learn-lesson-reader")).toBeVisible();
    await expect.element(screen.getByTestId("learn-course-details")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show course details" }));
    await expect.element(screen.getByTestId("learn-course-details")).toBeVisible();

    // Widen above md and open the inline exercise editor: reader keeps md inset and adds lg:pe-0.
    await using _wide = await widenViewport(1200, 900);
    await userEvent.click(screen.getByRole("button", { name: "Open exercise" }));
    const content = screen.getByTestId("learn-lesson-content").element() as HTMLElement;
    expect(content.className).toContain("md:pe-(--learn-lesson-inset-right)");
    expect(content.className).toContain("lg:pe-0");
  });
});

describe("LearnWorkspaceView onboarding", () => {
  it("opens /learn/new when New course is clicked without a workspace", async () => {
    await reset();
    tutor.canUseTutor = true;
    await using screen = await render(<Workspace workspaceRoot={null} />);
    await userEvent.click(screen.getByRole("button", { name: "New course" }).first());
    await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/learn/new"));
  });
});

describe("LearnWorkspaceView Hands-On session", () => {
  it("points the running session at the tutor chat this workspace shows", async () => {
    await reset();
    using _cleanup = { [Symbol.dispose]: () => void desktopLearnOverlay.endHandsOn() };
    await desktopLearnOverlay.startHandsOn({
      environmentId: ENVIRONMENT,
      workspaceRoot: "/workspace/blender",
      courseId: "hard-surface",
      tutorThreadId: "stale-thread",
    });
    tutor.activeTutorThreadId = ThreadId.make("live-thread");
    await using _screen = await render(<Workspace />);

    await expect.poll(() => readDesktopLearnOverlayState().tutorThreadId).toBe("live-thread");
  });

  it("leaves another workspace's session on its own tutor chat", async () => {
    await reset();
    using _cleanup = { [Symbol.dispose]: () => void desktopLearnOverlay.endHandsOn() };
    await desktopLearnOverlay.startHandsOn({
      environmentId: ENVIRONMENT,
      workspaceRoot: "/workspace/other-project",
      tutorThreadId: "other-thread",
    });
    tutor.activeTutorThreadId = ThreadId.make("live-thread");
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);

    await expect.element(page.getByTestId("learn-course-details")).toBeInTheDocument();
    expect(readDesktopLearnOverlayState().tutorThreadId).toBe("other-thread");
  });

  it("keeps the window the learner pinned when Hands-On starts on that app", async () => {
    await reset();
    useLearnStudioStore.getState().setLessonOpen(true);
    using _cleanup = {
      [Symbol.dispose]: () => {
        void desktopLearnOverlay.endHandsOn();
        void desktopLearnOverlay.setTargetLock(null);
      },
    };
    await desktopLearnOverlay.setTargetLock({
      appName: "Blender",
      windowTitleContains: "scene.blend",
      windowId: "hwnd:9",
      processId: 3,
    });
    using startHandsOn = vi.spyOn(desktopLearnOverlay, "startHandsOn");
    await using _viewport = await widenViewport();
    await using _screen = await render(<Workspace />);

    await userEvent.click(page.getByRole("button", { name: /Start Hands-On/ }).first());
    await expect.poll(() => startHandsOn.mock.calls.length).toBe(1);
    expect(startHandsOn.mock.calls[0]?.[0].targetLock).toEqual({
      appName: "Blender",
      windowTitleContains: "scene.blend",
      windowId: "hwnd:9",
      processId: 3,
    });
  });

  it("opens the map in Graph centered on an unwritten off-path lesson even when another place was remembered", async () => {
    const base = makeRouteTree();
    const plannedOffPath: LearnTreeSnapshot = {
      ...base,
      nodes: base.nodes.map((entry) =>
        entry.slug === "tips" || entry.slug === "boolean"
          ? { ...entry, readiness: "planned" }
          : entry,
      ),
    };
    await reset(plannedOffPath, LOCKED_NODE);
    await using _viewport = await widenViewport();

    // First visit: switch to Graph and pan/zoom away so a camera is remembered for this folder.
    {
      await using _screen = await render(<Workspace />);
      await userEvent.click(page.getByRole("button", { name: "Graph" }));
      await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
      await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
      await expect.element(page.getByTestId("learn-skill-tree-zoom")).toHaveTextContent("64%");
    }

    // Reopen asking for the unwritten off-path lesson in lesson view: must land on Graph map at `tips`, never an empty reader.
    await using _screen = await render(
      <Workspace initialNodeSlug="tips" initialView="lesson" followSelection asyncSelection />,
    );
    await expect.element(page.getByTestId("learn-lesson-reader")).not.toBeInTheDocument();
    await expect
      .element(page.getByTestId("learn-skill-tree-canvas"))
      .toHaveAttribute("data-route-mode", "full");
    await expect
      .element(page.getByRole("button", { name: /Quick Tips, .*Planned/ }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => useLearnStudioStore.getState().lessonOpen).toBe(false);
    await expect.element(page.getByTestId("learn-skill-tree-zoom")).toHaveTextContent("100%");

    // Clicking planned lessons while zoomed out on the map (with async router updates) must keep the user's zoom.
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await userEvent.click(page.getByRole("button", { name: "Zoom out" }));
    await expect.element(page.getByTestId("learn-skill-tree-zoom")).toHaveTextContent("64%");
    await userEvent.click(page.getByRole("button", { name: /^Viewport Basics,/ }));
    await expect
      .element(page.getByRole("button", { name: /^Viewport Basics,/ }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.click(page.getByRole("button", { name: /Quick Tips, .*Planned/ }));
    await expect
      .element(page.getByRole("button", { name: /Quick Tips, .*Planned/ }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByTestId("learn-skill-tree-zoom")).toHaveTextContent("64%");
    await userEvent.click(page.getByRole("button", { name: /Clean Boolean Cutouts, .*Planned/ }));
    await expect
      .element(page.getByRole("button", { name: /Clean Boolean Cutouts, .*Planned/ }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(page.getByTestId("learn-skill-tree-zoom")).toHaveTextContent("64%");
  });

  it("gates Map A behind learnConnectedCourses and supports buildsOn, connected card, Open in, and Back to", async () => {
    const tsTree: LearnTreeSnapshot = {
      ...makeRouteTree(),
      courseId: "typescript-course",
      courseUid: "uid-ts",
      title: "TypeScript",
      workspaceRoot: "/workspace/ts",
      nodes: makeRouteTree().nodes.map((entry) =>
        entry.slug === "bevel" ? { ...entry, title: "Interfaces", buildsOn: ["11111111"] } : entry,
      ),
    };
    const jsConnectedSaved: LearnConnectedCourse = {
      sourceId: "src-js",
      title: "JavaScript",
      source: "unchecked",
      picture: {
        title: "JavaScript",
        clusters: [
          { id: "basics", title: "Basics", color: "blue" },
          { id: "async", title: "Async", color: "violet" },
        ],
        lessons: [
          {
            slug: "vars",
            code: "11111111",
            title: "Variables",
            written: true,
            cluster: "basics",
            prerequisites: [],
          },
          {
            slug: "promises",
            code: "22222222",
            title: "Promises",
            written: false,
            cluster: "async",
            prerequisites: ["vars"],
          },
          {
            slug: "legacy",
            code: "33333333",
            title: "Legacy Callbacks",
            written: true,
            cluster: "async",
            prerequisites: ["vars"],
          },
        ],
        relationships: [],
      },
      newer: false,
      isWriting: false,
    };
    const jsConnectedLive: LearnConnectedCourse = {
      ...jsConnectedSaved,
      source: "available",
      workspaceRoot: "/workspace/js",
      results: { vars: "alone", promises: "none", legacy: "helped" },
      liveSlugs: { vars: "vars-renamed", promises: "promises", legacy: null },
    };

    const connectedCoursesSpy = vi.fn(async ({ live }: { readonly live: boolean }) => ({
      ok: true as const,
      data: { courses: [live ? jsConnectedLive : jsConnectedSaved] },
    }));

    const emptyMaterials = vi.fn(async () => ({
      ok: true as const,
      data: { materials: [], removed: [] },
    }));

    // 1. With capability OFF, connectedCourses is never called and nothing new renders.
    await reset(tsTree, NODE);
    rpc.materials = {
      listMaterials: emptyMaterials,
      connectedCourses: connectedCoursesSpy,
    };
    await using _viewport = await widenViewport();
    {
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/ts" initialNodeSlug="bevel" />,
        { router: "/learn" },
      );
      await userEvent.click(page.getByRole("button", { name: "Graph" }));
      expect(connectedCoursesSpy).not.toHaveBeenCalled();
      expect(document.querySelector('[data-testid="learn-connected-courses"]')).toBeNull();
    }

    // 2. With capability ON, loads saved first then live, shows Map A, buildsOn, connected card, Open in, and Back to.
    await reset(tsTree, NODE);
    rpc.canConnectedCourses = true;
    rpc.materials = {
      listMaterials: emptyMaterials,
      connectedCourses: connectedCoursesSpy,
    };
    {
      await using screen = await render(
        <Workspace workspaceRoot="/workspace/ts" initialNodeSlug="bevel" followSelection />,
        { router: "/learn" },
      );
      const navSpy = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
      await userEvent.click(page.getByRole("button", { name: "Graph" }));

      await expect.poll(() => connectedCoursesSpy.mock.calls.length).toBe(2);
      expect(connectedCoursesSpy.mock.calls.map(([arg]) => arg.live)).toEqual([false, true]);

      await expect
        .element(page.getByRole("button", { name: "JavaScript, Variables, passed alone" }))
        .toBeInTheDocument();

      // Own lesson card shows optional "Builds on JavaScript · Variables" without locking.
      await userEvent.click(page.getByRole("button", { name: /^Interfaces,/ }));
      const buildsOn = page.getByTestId("learn-details-builds-on");
      await expect.element(buildsOn).toHaveTextContent("Builds on JavaScript · Variables");

      // Clicking "Builds on" opens JavaScript and shows the connected lesson card with fixed copy.
      await userEvent.click(
        buildsOn.getByRole("button", { name: "Builds on JavaScript · Variables" }),
      );
      const connectedCard = page.getByTestId("learn-connected-lesson-card");
      await expect
        .element(page.getByTestId("learn-connected-lesson-result"))
        .toHaveTextContent("Passed alone");
      expect(connectedCard.element().textContent).toContain(
        "This lesson is optional. It doesn't affect your progress here.",
      );

      // Pressing Escape while focus is inside the Connected Lesson Card closes it and returns focus to the lesson on the map.
      const openInBtn = page.getByTestId("learn-connected-open-in-course").element() as HTMLElement;
      openInBtn.focus();
      await userEvent.keyboard("{Escape}");
      await expect.element(connectedCard).not.toBeInTheDocument();
      await expect
        .poll(() => document.activeElement?.getAttribute("data-node-key"))
        .toBe("connected:src-js:vars");

      // Deleted live lesson shows "This lesson is no longer in JavaScript." with no Open button (Case 34).
      await userEvent.click(
        page.getByRole("button", { name: "JavaScript, Legacy Callbacks, passed with help" }),
      );
      await expect
        .element(page.getByTestId("learn-connected-lesson-gone"))
        .toHaveTextContent("This lesson is no longer in JavaScript.");
      expect(document.querySelector('[data-testid="learn-connected-open-in-course"]')).toBeNull();

      // Unwritten connected lesson opens JavaScript's map at that lesson, never an empty reader (Case 42).
      await userEvent.click(
        page.getByRole("button", { name: /JavaScript, Promises, no result yet/ }),
      );
      await userEvent.click(page.getByTestId("learn-connected-open-in-course"));
      expect(navSpy).toHaveBeenLastCalledWith({
        to: "/learn",
        search: {
          env: ENVIRONMENT,
          workspace: "/workspace/js",
          view: "map",
          node: "promises",
        },
      });

      // Written (renamed) connected lesson opens JavaScript's live slug in lesson view (Case 34) and saves Back to TypeScript.
      await userEvent.click(
        page.getByRole("button", { name: "JavaScript, Variables, passed alone" }),
      );
      await userEvent.click(page.getByTestId("learn-connected-open-in-course"));
      expect(navSpy).toHaveBeenLastCalledWith({
        to: "/learn",
        search: {
          env: ENVIRONMENT,
          workspace: "/workspace/js",
          view: "lesson",
          node: "vars-renamed",
        },
      });
    }

    // 3. Opening JavaScript shows "Back to TypeScript"; clicking it navigates back and restores Graph + open JS.
    const jsTree: LearnTreeSnapshot = {
      ...makeRouteTree(),
      courseId: "js-course",
      courseUid: "uid-js",
      title: "JavaScript",
      workspaceRoot: "/workspace/js",
    };
    const emptyConnected = vi.fn(async () => ({ ok: true as const, data: { courses: [] } }));
    rpc.client = createClient(jsTree, NODE);
    rpc.materials = { listMaterials: emptyMaterials, connectedCourses: emptyConnected };
    {
      await using screen = await render(
        <Workspace workspaceRoot="/workspace/js" initialNodeSlug="basics" />,
        { router: "/learn" },
      );
      const navSpy = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
      const backButton = page.getByTestId("learn-connected-return");
      await expect.element(backButton).toHaveTextContent("Back to TypeScript");
      await userEvent.click(backButton);
      expect(navSpy).toHaveBeenLastCalledWith({
        to: "/learn",
        search: {
          env: ENVIRONMENT,
          course: "uid-ts",
          workspace: "/workspace/ts",
          view: "map",
          node: "bevel",
        },
      });
    }

    // 4. Reopening TypeScript consumes the restore state even when the course has a saved route goal:
    // Graph mode + JavaScript open + Variables card stay restored.
    useLearnStudioStore.getState().setActiveRouteGoalSlug(null);
    rpc.client = createClient(tsTree, NODE);
    rpc.materials = { listMaterials: emptyMaterials, connectedCourses: connectedCoursesSpy };
    {
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/ts" initialNodeSlug="bevel" />,
        { router: "/learn" },
      );
      await expect
        .element(page.getByRole("button", { name: "JavaScript, Variables, passed alone" }))
        .toHaveAttribute("aria-pressed", "true");
      await expect.element(page.getByTestId("learn-connected-lesson-card")).toBeInTheDocument();
      expect(page.getByTestId("learn-connected-lesson-card").element().textContent).toContain(
        "Variables",
      );
    }
  });

  it("shows Results unavailable (never 0 passed) when connected results cannot be read", async () => {
    const tsTree: LearnTreeSnapshot = {
      ...makeRouteTree(),
      courseId: "ts-busy",
      courseUid: "uid-ts-busy",
      title: "TypeScript",
      workspaceRoot: "/workspace/ts-busy",
    };
    const busyCourse: LearnConnectedCourse = {
      sourceId: "src-js",
      title: "JavaScript",
      source: "available",
      workspaceRoot: "/workspace/js-busy",
      picture: {
        title: "JavaScript",
        clusters: [],
        lessons: [{ slug: "vars", title: "Variables", written: true, prerequisites: [] }],
        relationships: [],
      },
      newer: false,
      isWriting: false,
    };
    await reset(tsTree, NODE);
    rpc.canConnectedCourses = true;
    rpc.materials = {
      listMaterials: vi.fn(async () => ({
        ok: true as const,
        data: { materials: [], removed: [] },
      })),
      connectedCourses: vi.fn(async () => ({ ok: true as const, data: { courses: [busyCourse] } })),
    };
    await using _viewport = await widenViewport();
    await using _screen = await render(
      <Workspace workspaceRoot="/workspace/ts-busy" initialNodeSlug="bevel" />,
      { router: "/learn" },
    );
    await userEvent.click(page.getByRole("button", { name: "Graph" }));

    const row = page.getByTestId("learn-connected-courses-item");
    await expect.element(row).toMatchTextContent(/We couldn't read the results\./);
    expect(page.getByTestId("learn-connected-courses").element().textContent).not.toContain("0 of");
    await userEvent.click(
      page.getByRole("button", { name: "JavaScript, Variables, results unavailable" }),
    );
    const lessonCard = page.getByTestId("learn-connected-lesson-card");
    await expect
      .element(page.getByTestId("learn-connected-lesson-result"))
      .toHaveTextContent("Results unavailable");
    expect(lessonCard.element().textContent).toContain("We couldn't read the results.");
    await expect
      .element(page.getByTestId("learn-connected-open-in-course"))
      .toHaveTextContent("Open in JavaScript");
  });

  it("supports Connected courses control in Path and Graph, Connect picker, Show on map, Go to/Back to from Path, and mutual A<->B", async () => {
    const tsTree: LearnTreeSnapshot = {
      ...makeRouteTree(),
      courseId: "ts-4-5",
      courseUid: "uid-ts-4-5",
      title: "TypeScript",
      workspaceRoot: "/workspace/ts-4-5",
    };
    const jsTree: LearnTreeSnapshot = {
      ...makeTree(),
      courseId: "js-4-5",
      courseUid: "uid-js-4-5",
      title: "JavaScript",
      workspaceRoot: "/workspace/js-4-5",
    };
    const jsLibraryEntry: LearnLibraryCourse = {
      courseUid: "uid-js-4-5",
      courseId: "js-4-5",
      courseIdSource: "pinned",
      workspaceRoot: "/workspace/js-4-5",
      title: "JavaScript",
      edition: 1,
      status: "active",
      progress: { mastered: 1, total: 2 },
      authoringThreadIds: [],
    };
    const jsConnected: LearnConnectedCourse = {
      sourceId: "src-js",
      title: "JavaScript",
      source: "available",
      workspaceRoot: "/workspace/js-4-5",
      picture: {
        title: "JavaScript",
        clusters: [],
        lessons: [{ slug: "vars", title: "Variables", written: true, prerequisites: [] }],
        relationships: [],
      },
      results: { vars: "alone" },
      newer: false,
      isWriting: false,
    };
    const tsConnectedInJs: LearnConnectedCourse = {
      sourceId: "src-ts",
      title: "TypeScript",
      source: "available",
      workspaceRoot: "/workspace/ts-4-5",
      picture: {
        title: "TypeScript",
        clusters: [],
        lessons: [{ slug: "bevel", title: "Bevel", written: true, prerequisites: [] }],
        relationships: [],
      },
      results: { bevel: "none" },
      newer: false,
      isWriting: false,
    };

    let tsCourses: LearnConnectedCourse[] = [];
    let tsMaterials: LearnMaterial[] = [];
    const listMaterialsSpy = vi.fn(async () => ({
      ok: true as const,
      data: { materials: tsMaterials, removed: [] },
    }));
    const connectedCoursesSpy = vi.fn(async ({ courseUid }: { readonly courseUid: string }) => ({
      ok: true as const,
      data: { courses: courseUid === "uid-js-4-5" ? [tsConnectedInJs] : tsCourses },
    }));
    const addMaterialSpy = vi.fn(async () => {
      tsCourses = [jsConnected];
      tsMaterials = [
        {
          sourceId: "src-js",
          number: 1,
          kind: "course",
          name: "JavaScript",
          courseUid: "uid-js-4-5",
          missing: false,
          cut: false,
          needsConsent: false,
        },
      ];
      return { ok: true as const, data: tsMaterials[0]! };
    });

    await reset(tsTree, NODE);
    rpc.canConnectedCourses = true;
    rpc.libraryCourses = [jsLibraryEntry];
    rpc.materials = {
      listMaterials: listMaterialsSpy,
      connectedCourses: connectedCoursesSpy,
      addMaterial: addMaterialSpy,
    };

    await using _viewport = await widenViewport();
    {
      await using screen = await render(
        <Workspace workspaceRoot="/workspace/ts-4-5" initialNodeSlug="bevel" />,
        { router: "/learn" },
      );
      const navSpy = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);

      // Visible in Path mode; empty state shows "No connected courses yet."
      const trigger = page.getByTestId("learn-connected-courses-trigger");
      await expect.element(trigger).toHaveTextContent("Connected courses");
      await userEvent.click(trigger);
      await expect
        .element(page.getByTestId("learn-connected-courses-empty"))
        .toHaveTextContent("No connected courses yet.");

      // Connect JavaScript via the shared picker ("Connect a course" / "Choose a course")
      await userEvent.click(page.getByTestId("learn-connected-courses-add"));
      await expect.element(page.getByText("Choose a course")).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "JavaScript" }));

      await expect
        .element(page.getByTestId("learn-connected-status-notice"))
        .toMatchTextContent(/JavaScript connected\./);
      await expect.element(trigger).toHaveTextContent("Connected courses (1)");
      // Shared refresh updated "Your material" as well.
      expect(listMaterialsSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

      // Go to JavaScript directly from Path mode saves Path return target.
      await userEvent.click(trigger);
      await expect.element(page.getByText("No lessons link to this course yet.")).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Go to JavaScript" }));
      expect(navSpy).toHaveBeenLastCalledWith({
        to: "/learn",
        search: {
          env: ENVIRONMENT,
          workspace: "/workspace/js-4-5",
          view: "map",
        },
      });
    }

    // Open JavaScript (mutual A<->B): shows TypeScript once and "Back to TypeScript".
    rpc.client = createClient(jsTree, NODE);
    {
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/js-4-5" initialNodeSlug="basics" />,
        { router: "/learn" },
      );
      await expect
        .element(page.getByTestId("learn-connected-return"))
        .toHaveTextContent("Back to TypeScript");
      await expect
        .element(page.getByTestId("learn-connected-courses-trigger"))
        .toHaveTextContent("Connected courses (1)");
      await userEvent.click(page.getByTestId("learn-connected-courses-trigger"));
      await expect
        .element(page.getByRole("dialog", { name: "Connected courses (1)" }))
        .toBeVisible();
      await expect.element(page.getByTestId("learn-connected-courses-item")).toBeVisible();
      expect(page.getByTestId("learn-connected-courses-item").element().textContent).toContain(
        "TypeScript",
      );
      await userEvent.click(page.getByRole("button", { name: "Show on map" }));
      await expect.element(page.getByTestId("learn-connected-courses")).toBeVisible();
      await expect
        .element(page.getByRole("button", { name: "TypeScript, Bevel, no result yet" }))
        .toBeInTheDocument();
    }
  });

  it("handles Update, isWriting, Remove, Your material course rows without Replace, and read-only connections", async () => {
    const longTitle = `${"Long Connected Course Title ".repeat(7)}End`;
    const tsTree: LearnTreeSnapshot = {
      ...makeRouteTree(),
      courseId: "ts-4-5-actions",
      courseUid: "uid-ts-4-5-actions",
      title: "TypeScript",
      workspaceRoot: "/workspace/ts-4-5-actions",
    };
    let writing = true;
    let newer = true;
    let removed = false;
    let missingPicture = true;

    const currentCourses = (): LearnConnectedCourse[] => [
      ...(removed
        ? []
        : [
            {
              sourceId: "src-js",
              title: "JavaScript",
              source: "available" as const,
              workspaceRoot: "/workspace/js-actions",
              ...(missingPicture
                ? {}
                : {
                    picture: {
                      title: "JavaScript",
                      clusters: [],
                      lessons: [
                        { slug: "vars", title: "Variables", written: true, prerequisites: [] },
                      ],
                      relationships: [],
                    },
                    results: { vars: "alone" as const },
                  }),
              newer,
              isWriting: writing,
            },
          ]),
      {
        sourceId: "src-long",
        title: longTitle,
        source: "missing",
        newer: false,
        isWriting: false,
      },
    ];

    const currentMaterials = (): LearnMaterial[] => [
      ...(removed
        ? []
        : [
            {
              sourceId: "src-js",
              number: 1,
              kind: "course" as const,
              name: "JavaScript",
              courseUid: "uid-js-actions",
              missing: missingPicture,
              cut: false,
              needsConsent: false,
            },
          ]),
      {
        sourceId: "src-file",
        number: 2,
        kind: "file" as const,
        name: "notes.md",
        missing: false,
        cut: false,
        needsConsent: false,
      },
    ];

    const updateSpy = vi.fn(async () => {
      newer = false;
      missingPicture = false;
      return { ok: true as const, data: undefined };
    });
    const removeSpy = vi.fn(async () => {
      removed = true;
      return { ok: true as const, data: undefined };
    });
    const listMaterialsSpy = vi.fn(async () => ({
      ok: true as const,
      data: { materials: currentMaterials(), removed: [] },
    }));
    const connectedCoursesSpy = vi.fn(async () => ({
      ok: true as const,
      data: { courses: currentCourses() },
    }));

    await reset(tsTree, NODE);
    rpc.canConnectedCourses = true;
    rpc.materials = {
      listMaterials: listMaterialsSpy,
      connectedCourses: connectedCoursesSpy,
      updateConnectedCourse: updateSpy,
      removeMaterial: removeSpy,
    };

    await using _viewport = await widenViewport();
    {
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/ts-4-5-actions" initialNodeSlug="bevel" />,
        { router: "/learn" },
      );

      // In "Your material", missing course shows "Map unavailable" (not "File is missing") and NO "Replace".
      await expect.element(page.getByText("Map unavailable")).toBeVisible();
      await expect.element(page.getByText("File is missing")).not.toBeInTheDocument();
      await expect
        .element(page.getByText("The tutor is writing in JavaScript. Try again when it finishes."))
        .toBeVisible();
      await expect
        .element(page.getByRole("button", { name: "Update", exact: true }))
        .toBeDisabled();

      // Course actions menu has no Replace; file actions menu still has Replace.
      await userEvent.click(page.getByRole("button", { name: "Actions for JavaScript" }));
      await expect.element(page.getByRole("menuitem", { name: "Replace" })).not.toBeInTheDocument();
      await userEvent.keyboard("{Escape}");
      await userEvent.click(page.getByRole("button", { name: "Actions for notes.md" }));
      await expect.element(page.getByRole("menuitem", { name: "Replace" })).toBeVisible();
      await userEvent.keyboard("{Escape}");

      // Open Connected courses list: full 200-char title + missing map & course note + isWriting disabled Update.
      await userEvent.click(page.getByTestId("learn-connected-courses-trigger"));
      await expect.element(page.getByText(longTitle)).toBeVisible();
      await expect
        .element(page.getByText("We couldn't find the course or its saved map."))
        .toBeVisible();
      await userEvent.keyboard("{Escape}");

      // Once tutor finishes writing, Update works and refreshes both map and Your material.
      writing = false;
      await userEvent.click(page.getByRole("button", { name: "Graph" }));
      // Trigger a refresh via details Update after re-reading live state.
      await userEvent.click(page.getByRole("button", { name: "Path" }));
    }

    // Re-render with isWriting=false to exercise Update and Remove end-to-end.
    {
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/ts-4-5-actions" initialNodeSlug="bevel" />,
        { router: "/learn" },
      );
      await userEvent.click(page.getByTestId("learn-connected-courses-trigger"));
      await expect
        .element(
          page.getByText(
            "Updates the map and your tutor's material. Finished lessons stay the same.",
          ),
        )
        .toBeVisible();
      await userEvent.click(
        page.getByTestId("learn-connected-courses-popover").getByRole("button", { name: "Update" }),
      );
      expect(updateSpy).toHaveBeenCalledWith({
        courseUid: "uid-ts-4-5-actions",
        sourceId: "src-js",
      });
      await expect
        .element(page.getByTestId("learn-connected-status-notice"))
        .toMatchTextContent(/JavaScript updated\./);

      // Once up-to-date, "Your material" menu no longer offers Update.
      await userEvent.keyboard("{Escape}");
      await userEvent.click(page.getByRole("button", { name: "Actions for JavaScript" }));
      await expect.element(page.getByRole("menuitem", { name: "Update" })).not.toBeInTheDocument();
      await userEvent.keyboard("{Escape}");

      // Remove via confirmation dialog with exact Section 5 text.
      await userEvent.click(page.getByTestId("learn-connected-courses-trigger"));
      await userEvent.click(
        page
          .getByTestId("learn-connected-courses-popover")
          .getByTestId("learn-connected-courses-item")
          .first()
          .getByRole("button", { name: "Remove" }),
      );
      await expect.element(page.getByText("Remove JavaScript?")).toBeVisible();
      await expect
        .element(
          page.getByText(
            "This removes JavaScript from this map and your tutor's material. The course and your progress stay.",
          ),
        )
        .toBeVisible();
      await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Remove" }));
      expect(removeSpy).toHaveBeenCalledWith({
        owner: { _tag: "Course", courseUid: "uid-ts-4-5-actions" },
        sourceId: "src-js",
      });
      await expect
        .element(page.getByTestId("learn-connected-status-notice"))
        .toMatchTextContent(/JavaScript was removed\./);
      await expect
        .poll(() => document.activeElement?.getAttribute("data-testid"))
        .toBe("learn-connected-courses-trigger");
    }

    // Read-only connection (Case 47): sees map & Connected courses list, NO Connect/Update/Remove
    // and no misleading Update/isWriting prompt notes.
    removed = false;
    newer = true;
    writing = true;
    missingPicture = false;
    rpc.canChangeMaterial = false;
    rpc.canUpdateConnectedCourse = false;
    {
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/ts-4-5-actions" initialNodeSlug="bevel" />,
        { router: "/learn" },
      );
      await userEvent.click(page.getByTestId("learn-connected-courses-trigger"));
      const popover = page.getByTestId("learn-connected-courses-popover");
      await expect.element(popover.getByRole("button", { name: "Show on map" })).toBeVisible();
      await expect.element(popover.getByRole("button", { name: "Go to JavaScript" })).toBeVisible();
      await expect.element(page.getByTestId("learn-connected-courses-add")).not.toBeInTheDocument();
      await expect.element(popover.getByRole("button", { name: "Update" })).not.toBeInTheDocument();
      await expect.element(popover.getByRole("button", { name: "Remove" })).not.toBeInTheDocument();
      await expect
        .element(
          popover.getByText("The tutor is writing in JavaScript. Try again when it finishes."),
        )
        .not.toBeInTheDocument();
      await expect
        .element(popover.getByText("Update to load the course map."))
        .not.toBeInTheDocument();
    }
  });

  it("shows the pretest banner on eligible fresh courses, hides it after Skip, and keeps it reachable from Course Details", async () => {
    await using _viewport = await widenViewport();
    useLearnStudioStore.getState().setDetailsOpen(true);
    const baseTree = makeTree("standard");
    const freshTree: LearnTreeSnapshot = {
      ...baseTree,
      resultsKey: "rk-pretest",
      pretestAvailable: true,
      nodes: baseTree.nodes.map((node) => ({
        ...node,
        status: node.slug === "bevel" ? "active" : "locked",
        testedOut: undefined,
      })),
    };
    const client = createClient(freshTree, { ...NODE, status: "active" });
    client.getPretest.mockResolvedValue({
      ok: true,
      data: {
        available: true,
        sampleRevision: "sample-1",
        eligibleNodeCount: 1,
        handsOnNodeCount: 1,
        questions: [
          {
            nodeSlug: "bevel",
            nodeTitle: "Bevel",
            questionId: "q-1",
            kind: "single-choice",
            prompt: "What does bevel add?",
            options: ["Extra edge loops", "Camera blur"],
          },
        ],
      },
    });
    rpc.client = client;

    {
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/pretest-flow" initialNodeSlug="bevel" />,
        { router: "/learn" },
      );

      await expect.element(page.getByTestId("learn-pretest-banner")).toBeVisible();
      await expect.element(page.getByText("Already know some of this?")).toBeVisible();

      await userEvent.click(page.getByTestId("learn-pretest-skip"));
      expect(client.dismissPretest).toHaveBeenCalledWith({
        workspaceRoot: "/workspace/pretest-flow",
        courseId: freshTree.courseId,
        resultsKey: "rk-pretest",
      });
      await expect.element(page.getByTestId("learn-pretest-banner")).not.toBeInTheDocument();

      // Still reachable from Course Details -> Project section after skipping.
      await userEvent.click(page.getByTestId("learn-details-project-toggle"));
      await expect.element(page.getByTestId("learn-details-open-pretest")).toBeVisible();
      await userEvent.click(page.getByTestId("learn-details-open-pretest"));
      await expect.element(page.getByTestId("learn-pretest-dialog")).toBeVisible();
      await expect.element(page.getByText("What does bevel add?")).toBeVisible();
    }

    // Hands-on-only course (`pretestAvailable` unset) shows no pretest banner or menu trigger.
    const handsOnOnlyTree: LearnTreeSnapshot = {
      ...freshTree,
      pretestAvailable: undefined,
    };
    rpc.client = createClient(handsOnOnlyTree, { ...NODE, status: "active" });
    {
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/pretest-none" initialNodeSlug="bevel" />,
        { router: "/learn" },
      );
      await expect.element(page.getByTestId("learn-pretest-banner")).not.toBeInTheDocument();
      await userEvent.click(page.getByTestId("learn-details-project-toggle"));
      await expect.element(page.getByTestId("learn-details-open-pretest")).not.toBeInTheDocument();
    }
  });

  it("adds the lesson a tutor suggested, and goes back to its parent when it is removed", async () => {
    await using _viewport = await widenViewport();
    const base = { ...makeRouteTree(), courseId: "suggestions" };
    const patch = {
      id: "patch-extra",
      courseId: "suggestions",
      nodeSlug: "bevel",
      op: {
        op: "split" as const,
        childSlug: "chamfer",
        childTitle: "Chamfer basics",
        childMaterial: "Start with one edge.",
      },
      status: "pending" as const,
      summary: "Extra practice",
      reason: "The bevel check failed three times.",
      trigger: "struggle" as const,
      createdAt: "2026-12-30T00:00:00.000Z",
      updatedAt: "2026-12-30T00:00:00.000Z",
    };
    const parent = { ...NODE, courseId: "suggestions" };
    const child: LearnNodeDocument = {
      ...parent,
      slug: "chamfer",
      title: "Chamfer basics",
      parentSlug: "bevel",
      splitPatchId: patch.id,
      orphanedPatches: [
        {
          ...patch,
          id: "patch-lost",
          nodeSlug: "chamfer",
          op: { op: "answer", explanation: "One edge is enough." },
          status: "orphaned",
        },
      ],
    };
    const withChild: LearnTreeSnapshot = {
      ...base,
      nodes: [
        ...base.nodes,
        {
          ...base.nodes[3]!,
          slug: "chamfer",
          title: "Chamfer basics",
          parentSlug: "bevel",
          isOverlaySplit: true,
        },
      ],
    };
    for (const way of ["remove", "leave first", "discard"]) {
      let shown: LearnTreeSnapshot = { ...base, pendingSuggestions: [patch] };
      let answered = Promise.resolve();
      const client = {
        ...createClient(shown, parent),
        getTree: vi.fn(async () => ({ ok: true as const, data: shown })),
        readNode: vi.fn(async ({ nodeSlug }: { readonly nodeSlug: string }) => ({
          ok: true as const,
          data: nodeSlug === "chamfer" ? child : parent,
        })),
        resolvePatch: vi.fn(async ({ action }: { readonly action: string }) => {
          await answered;
          shown = action === "accept" ? withChild : base;
          return {
            ok: true as const,
            data:
              action === "accept"
                ? { ...parent, childrenSlugs: [...parent.childrenSlugs, "chamfer"] }
                : parent,
          };
        }),
      };
      rpc.client = client;
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/suggestions" initialView="map" followSelection />,
        { router: "/learn" },
      );
      const banner = page.getByTestId("learn-suggestions-banner");
      await expect
        .element(banner)
        .toMatchTextContent(/Your tutor suggests an extra lesson: Chamfer basics/);
      await expect.element(banner).toMatchTextContent(/The bevel check failed three times\./);
      await userEvent.click(page.getByRole("button", { name: "Preview" }));
      await expect.element(page.getByText("Start with one edge.")).toBeVisible();
      await userEvent.click(
        page.getByRole("dialog").getByRole("button", { name: "Add lesson", exact: true }),
      );
      await expect.element(banner).not.toBeInTheDocument();
      expect(client.resolvePatch).toHaveBeenLastCalledWith(
        expect.objectContaining({ patchId: patch.id, action: "accept" }),
      );

      const remove = page.getByRole("button", { name: "Remove this lesson" });
      await expect.element(remove).toBeVisible();
      const { promise, resolve: answer } = Promise.withResolvers<void>();
      answered = promise;
      // Discarding takes the lesson away too when the server finds that it lost its place.
      if (way === "discard") {
        const discard = page.getByRole("button", { name: "Discard" });
        await expect.element(discard).toBeVisible();
        // The list animates open, so a pointer click can land beside the button.
        await act(() => (discard.element() as HTMLElement).click());
      } else {
        await userEvent.click(remove);
      }
      if (way === "leave first") await userEvent.click(page.getByTestId("learn-back-to-map"));
      const reads = client.getTree.mock.calls.length;
      answer();
      await expect.poll(() => client.getTree.mock.calls.length).toBeGreaterThan(reads);
      await expect.element(remove).not.toBeInTheDocument();
      const parentLesson = page.getByRole("heading", {
        name: "Bevel & Weighted Normals",
        level: 1,
      });
      if (way === "leave first") {
        await expect.element(page.getByTestId("learn-skill-tree-viewport")).toBeVisible();
        await expect.element(parentLesson).not.toBeInTheDocument();
      } else {
        await expect.element(parentLesson).toBeVisible();
      }
    }
  });

  it("offers the final project, then its open checks, and never shows a skipped lesson as mastered", async () => {
    await using _viewport = await widenViewport();
    const base = makeRouteTree();
    const course: LearnTreeSnapshot = {
      ...base,
      courseId: "final-project",
      recommendedGoal: "final",
      clusters: [{ id: "craft", title: "Craft", color: "blue" }],
      nodes: [
        ...base.nodes,
        {
          ...base.nodes[2]!,
          slug: "final",
          title: "Sci-fi Crate",
          role: "capstone" as const,
          kind: "hands-on" as const,
          prerequisites: ["boolean"],
        },
      ].map((node) => ({ ...node, cluster: "craft" })),
    };
    const fresh = {
      ...course,
      challengeableCapstoneSlug: "final",
      courseCompletion: { status: "in-progress" as const, missingCheckSlugs: [] },
    };
    const client = createClient(fresh, {
      ...NODE,
      slug: "final",
      title: "Sci-fi Crate",
      role: "capstone",
      hasCheck: true,
    });
    client.startCapstoneChallenge.mockResolvedValue({
      ok: true,
      data: {
        ...fresh,
        challengeableCapstoneSlug: undefined,
        capstoneChallenge: { capstoneSlug: "final", startedAt: "2026-12-30T00:00:00.000Z" },
        nodes: fresh.nodes.map((node) =>
          node.slug === "final" ? { ...node, status: "active" as const } : node,
        ),
      },
    });
    rpc.client = client;
    {
      await using _screen = await render(
        <Workspace workspaceRoot="/workspace/final-project" followSelection />,
        {
          router: "/learn",
        },
      );
      await expect.element(page.getByTestId("learn-final-project-card")).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Not now" }));
      await expect.element(page.getByTestId("learn-final-project-card")).not.toBeInTheDocument();
      await userEvent.click(page.getByRole("button", { name: "Try the final project" }));
      expect(client.startCapstoneChallenge).toHaveBeenCalledWith(
        expect.objectContaining({ capstoneSlug: "final" }),
      );
      await expect.poll(() => useLearnStudioStore.getState().lessonOpen).toBe(true);
      await expect
        .poll(() => client.readNode)
        .toHaveBeenLastCalledWith(expect.objectContaining({ nodeSlug: "final" }));
      await expect.element(page.getByTestId("learn-final-project-card")).not.toBeInTheDocument();
    }
    useLearnStudioStore.getState().setLessonOpen(false);

    const passed = (missingCheckSlugs: ReadonlyArray<string>): LearnTreeSnapshot => ({
      ...course,
      nodes: course.nodes.map((node) => ({
        ...node,
        status: node.slug === "final" || node.slug === "basics" ? "owned" : "active",
      })),
      capstoneChallenge: {
        capstoneSlug: "final",
        startedAt: "2026-12-30T00:00:00.000Z",
        completedAt: "2026-12-30T01:00:00.000Z",
      },
      courseCompletion: {
        status:
          missingCheckSlugs.length > 0
            ? "capstone-passed-needs-remaining"
            : "completed-via-capstone",
        missingCheckSlugs,
      },
    });
    const token = (name: string) => page.getByRole("button", { name, exact: true });
    const remaining = passed(["boolean"]);
    rpc.client = createClient(
      {
        ...remaining,
        nodes: remaining.nodes.map((node) =>
          node.slug === "boolean" ? { ...node, needsWindowCheck: true } : node,
        ),
      },
      NODE,
    );
    {
      await using _screen = await render(<Workspace workspaceRoot="/workspace/final-checks" />, {
        router: "/learn",
      });
      await expect
        .element(
          page.getByRole("heading", { name: "Final project passed! Finish 1 remaining check" }),
        )
        .toBeVisible();
      await expect
        .element(page.getByText("Checking this needs the Heurel desktop app."))
        .toBeVisible();
      await expect.element(token("Bevel & Weighted Normals, Skipped")).toBeVisible();
      await expect.element(token("Clean Boolean Cutouts, Active · not started")).toBeVisible();
      await userEvent.click(
        page.getByRole("button", { name: "Open the check of Clean Boolean Cutouts" }),
      );
      await expect
        .element(page.getByTestId("learn-final-project-remaining"))
        .not.toBeInTheDocument();
    }

    useLearnStudioStore.getState().setLessonOpen(false);
    rpc.client = createClient(passed([]), NODE);
    {
      await using _screen = await render(<Workspace workspaceRoot="/workspace/final-done" />, {
        router: "/learn",
      });
      await expect.element(page.getByText("2 mastered · 2 skipped (open anytime)")).toBeVisible();
      await expect.element(token("Bevel & Weighted Normals, Skipped")).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Graph", exact: true }));
      await expect.element(token("Clean Boolean Cutouts, Skipped")).toBeVisible();
    }
  });

  it("offers a hint, another explanation, then an earlier lesson as failures add up", async () => {
    await using _viewport = await widenViewport();
    const failing = (
      failureEscalation: NonNullable<LearnNodeDocument["failureEscalation"]>,
      patch: Partial<LearnNodeDocument> = {},
    ): LearnNodeDocument => ({ ...NODE, ...patch, failureEscalation });
    const help = page.getByTestId("learn-failure-help");

    const hint = failing({ consecutiveFailures: 3, tier: "hint" });
    const client = await reset(makeTree(), hint);
    tutor.canUseTutor = true;
    client.dismissEscalation.mockResolvedValue({
      ok: true,
      data: failing({ consecutiveFailures: 3, tier: "hint", dismissedAtStreak: 3 }),
    });
    useLearnStudioStore.getState().setLessonOpen(true);
    {
      await using _screen = await render(<Workspace />);
      // The only one: the offer takes the place of the lesson's own hint bar.
      await expect.element(page.getByRole("button", { name: "Show a hint" })).toBeVisible();
      await userEvent.click(help.getByRole("button", { name: "Not now" }));
      expect(client.dismissEscalation).toHaveBeenCalledWith(
        expect.objectContaining({ nodeSlug: "bevel", streak: 3 }),
      );
      await expect.element(help).not.toBeInTheDocument();
    }

    // A quiz page shows its hints only here, so they outlast the offer.
    const quiz: LearnNodeDocument["quiz"] = {
      questions: [
        {
          id: "q1",
          kind: "single-choice",
          prompt: "What does a bevel do?",
          options: ["Softens an edge", "Adds colour"],
          correctIndices: [0],
          explanation: "It adds a chamfer.",
        },
      ],
    };
    await reset(
      makeTree(),
      failing(
        { consecutiveFailures: 3, tier: "hint", dismissedAtStreak: 3 },
        {
          quiz,
          hintLevel: 1,
          hints: [{ level: 1, kind: "nudge", text: "Look at the edge.", marksAssisted: false }],
        },
      ),
    );
    useLearnStudioStore.getState().setLessonOpen(true);
    {
      await using _screen = await render(<Workspace />);
      await expect.element(page.getByText("Look at the edge.")).toBeVisible();
    }

    // The next rung is the solution, so the offer becomes another explanation.
    await reset(makeTree(), failing({ consecutiveFailures: 4, tier: "hint" }, { hintLevel: 3 }));
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setLessonOpen(true);
    {
      await using _screen = await render(<Workspace />);
      await userEvent.click(help.getByRole("button", { name: "Try a different explanation" }));
      await expect.poll(() => tutor.sendToTutor.mock.calls.length).toBe(1);
      expect(tutor.sendToTutor.mock.calls[0]?.[0]).toMatchObject({
        prompt: expect.stringContaining("4 times in a row"),
      });
    }

    const steppingBack = await reset(
      makeRouteTree(),
      failing({
        consecutiveFailures: 7,
        tier: "step-back",
        recommendedPrerequisite: { slug: "basics", title: "Viewport Basics" },
      }),
    );
    tutor.canUseTutor = true;
    useLearnStudioStore.getState().setLessonOpen(true);
    await using _screen = await render(<Workspace followSelection />);
    await expect
      .element(help.getByRole("button", { name: "Review Viewport Basics" }))
      .toBeVisible();
    await userEvent.click(help.getByRole("button", { name: "Review Viewport Basics" }));
    await expect
      .poll(() => steppingBack.readNode)
      .toHaveBeenLastCalledWith(expect.objectContaining({ nodeSlug: "basics" }));
  });
});
