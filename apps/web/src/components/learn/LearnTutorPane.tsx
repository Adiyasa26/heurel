import { scopeThreadRef } from "@heurel/client-runtime/environment";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnContextRecord } from "@heurel/contracts/composerContext";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type { LearnSessionHandoff } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import {
  AlertCircleIcon,
  CameraIcon,
  CheckIcon,
  ChevronDownIcon,
  GraduationCapIcon,
  LifeBuoyIcon,
  MessageSquareIcon,
  MonitorIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import { type RefObject, use, useEffect, useEffectEvent, useRef, useState } from "react";

import ChatView from "~/components/ChatView";
import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import type { ChatComposerHandle } from "~/components/chat/ChatComposer";
import {
  ComposerBannerStack,
  type ComposerBannerStackItem,
} from "~/components/chat/ComposerBannerStack";
import {
  ComposerAmbientContext,
  type ComposerAmbientContextValue,
  type ComposerAmbientMenuItem,
} from "~/components/chat/composerAmbientContext";
import {
  WorkspaceFileOpenContext,
  type WorkspaceFileOpenHandler,
} from "~/components/chat/workspaceFileOpenContext";
import { FileLinkOpenerContext, NoSidePanelContext } from "~/components/files/fileLinkOpener";
import { openInFileDialog } from "~/components/files/FilePreviewDialog";
import { useOpenThreadFamily } from "~/hooks/useOpenThreadFamily";
import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "~/components/ui/menu";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import {
  type ComposerThreadTarget,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { ComposerHandleContext } from "~/composerHandleContext";
import { canSnapWindow } from "~/lib/browserCapabilities";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { learnChatFile, type LearnOpenFile } from "./learnPane.logic";
import { LearnFileDialog } from "./LearnFileView";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironmentShellStatus } from "~/state/shell";
import { useEnvironmentThread } from "~/state/threads";
import { isThreadRouteSnapshotAuthoritative, resolveThreadRouteRenderState } from "~/threadRoutes";

import { LearnLookBeaconActions } from "./LearnLookBeaconActions";
import { LearnQuickHelpContext, type LearnQuickHelpControl } from "./learnQuickHelpStore";
import {
  didLearnTutorTurnSettle,
  LEARN_SNAP_PROMPTS,
  type LearnTutorRotationReason,
} from "./learnTutor.logic";
import {
  attachLearnWindowSnapToDraft,
  snapBrowserWindow,
  useLearnBrowserSnaps,
} from "./learnWindowSnap";
import { type LearnTutorController, useLearnTutorRotationReason } from "./useLearnTutor";

export interface LearnTutorPaneProps {
  readonly environmentId: EnvironmentId;
  readonly tutor: LearnTutorController;
  /** Each quick action shows only when the lesson on screen offers it. */
  readonly onExplainConcept?: (() => void) | undefined;
  readonly onGuideExercise?: (() => void) | undefined;
  readonly onExplainFailure?: (() => void) | undefined;
  readonly onGenerateCourse?: (() => void) | undefined;
  /** A tutor run ended, so the course it may have changed should be read again. */
  readonly onTutorTurnSettled: () => void;
  /** Opens file links in the tutor's replies beside the lesson instead of a thread panel. */
  readonly onOpenWorkspaceFile?: WorkspaceFileOpenHandler | undefined;
  /** The module on screen, attached to every turn the tutor chat sends. */
  readonly readLearnContext?: (() => LearnContextRecord | null) | undefined;
  /** Where the last session ended, which seeds a fresh tutor chat. */
  readonly readSessionHandoff?: (() => LearnSessionHandoff | null) | undefined;
  readonly onClose: () => void;
}

/** Heurel's docked tutor: a real project thread in an embedded chat, beside the lesson. */
export function LearnTutorPane({
  environmentId,
  tutor,
  onExplainConcept,
  onGuideExercise,
  onExplainFailure,
  onGenerateCourse,
  onTutorTurnSettled,
  onOpenWorkspaceFile,
  readLearnContext,
  readSessionHandoff,
  onClose,
}: LearnTutorPaneProps) {
  const gt = useGT();
  const { activeTutorThreadId, recentProjectThreads } = tutor;
  const threadRef =
    activeTutorThreadId === null ? null : scopeThreadRef(environmentId, activeTutorThreadId);
  const shell = useQuietThreadShell(threadRef);
  const title = shell?.title ?? gt`AI Tutor`;
  useLearnTutorTurnSettled(threadRef, onTutorTurnSettled);

  return (
    <div
      data-side-chat-pane={activeTutorThreadId ?? "learn-tutor"}
      data-testid="learn-tutor-pane"
      aria-label={gt`AI Tutor`}
      role="complementary"
      className="flex h-full min-h-0 flex-col"
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border/70 pr-1 pl-3">
        <GraduationCapIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-xs font-medium">{title}</h2>
        {tutor.busy ? <Spinner size="xs" /> : null}
        <Menu>
          <MenuTrigger
            render={<Button size="icon-xs" variant="ghost" aria-label={gt`Switch tutor chat`} />}
          >
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="end" className="max-w-72 min-w-56">
            <MenuItem disabled={!tutor.canUseTutor} onClick={() => tutor.selectTutorThread(null)}>
              <PlusIcon />
              <T>New tutor chat</T>
            </MenuItem>
            {recentProjectThreads.length > 0 ? (
              <>
                <MenuSeparator />
                <MenuGroup>
                  <MenuGroupLabel>
                    <T>Course conversations</T>
                  </MenuGroupLabel>
                  {recentProjectThreads.map((thread) => (
                    <MenuItem key={thread.id} onClick={() => tutor.selectTutorThread(thread.id)}>
                      {thread.id === activeTutorThreadId ? <CheckIcon /> : <MessageSquareIcon />}
                      <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                    </MenuItem>
                  ))}
                </MenuGroup>
              </>
            ) : null}
          </MenuPopup>
        </Menu>
        <Button size="icon-xs" variant="ghost" aria-label={gt`Close tutor`} onClick={onClose}>
          <XIcon />
        </Button>
      </div>

      {tutor.error ? (
        <div className="shrink-0 px-3 pt-2">
          <Alert variant="error">
            <AlertCircleIcon />
            <AlertDescription>{tutor.error}</AlertDescription>
            <AlertAction>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Dismiss tutor error`}
                onClick={tutor.clearError}
              >
                <XIcon />
              </Button>
            </AlertAction>
          </Alert>
        </div>
      ) : null}

      {threadRef !== null ? (
        <LearnLookBeaconActions autoFire={false}>
          <LearnTutorThread
            key={activeTutorThreadId}
            threadRef={threadRef}
            embeddedHost={LEARN_EMBEDDED_CHAT_HOST}
            onOpenWorkspaceFile={onOpenWorkspaceFile}
            onPickAnother={() => tutor.selectTutorThread(null)}
            readLearnContext={readLearnContext}
            freshTutorChat={{
              busy: tutor.busy,
              start: () =>
                void tutor.startFreshTutorThread({
                  handoff: readSessionHandoff?.() ?? null,
                  learnContext: readLearnContext?.() ?? null,
                }),
            }}
          />
        </LearnLookBeaconActions>
      ) : (
        <LearnTutorStarter
          tutor={tutor}
          onExplainConcept={onExplainConcept}
          onGuideExercise={onGuideExercise}
          onExplainFailure={onExplainFailure}
          onGenerateCourse={onGenerateCourse}
        />
      )}
    </div>
  );
}

/** The tutor's agent edits course files outside React, so a finished run re-reads the course. */
export function useLearnTutorTurnSettled(
  threadRef: ScopedThreadRef | null,
  onSettled: () => void,
): void {
  const shell = useQuietThreadShell(threadRef);
  const threadId = threadRef?.threadId ?? null;
  const status = shell?.source.status ?? null;
  const lastStatusRef = useRef({ threadId, status });
  const notifySettled = useEffectEvent(onSettled);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the tutor's agent edits course files outside React, so a finished run tells the page to read the course again
  useEffect(() => {
    const previous = lastStatusRef.current;
    lastStatusRef.current = { threadId, status };
    if (previous.threadId === threadId && didLearnTutorTurnSettle(previous.status, status)) {
      notifySettled();
    }
  }, [threadId, status]);
}

/**
 * The tutor's ambient learn context, plus the Nudge me / Check this step actions while a snap sits
 * in the draft. A snap never sends itself; Check this step sends only because the learner asked.
 */
function useLearnAmbientContext(
  draftTarget: ComposerThreadTarget,
  composerRef: RefObject<ChatComposerHandle | null>,
  readLearnContext: (() => LearnContextRecord | null) | undefined,
  rotation: ComposerBannerStackItem | null,
): ComposerAmbientContextValue | null {
  const gt = useGT();
  const quickHelp = use(LearnQuickHelpContext);
  const browserSnaps = useLearnBrowserSnaps();
  const [snapping, setSnapping] = useState(false);
  const draftImages = useComposerDraftStore((store) => store.getComposerDraft(draftTarget)?.images);
  const hasDesktopSnap = draftImages?.some((image) => image.source?.kind === "snap-shot") ?? false;
  const hasBrowserSnap =
    draftImages?.some((image) => browserSnaps[image.id] !== undefined) ?? false;
  const hasSnap = readLearnContext !== undefined && (hasDesktopSnap || hasBrowserSnap);
  const hasMonitorSnap =
    draftImages?.some((image) => browserSnaps[image.id]?.isMonitorSurface === true) ?? false;
  const snapAvailable = canSnapWindow();

  const handleSnapWindow = async () => {
    if (snapping) return;
    setSnapping(true);
    const result = await snapBrowserWindow();
    setSnapping(false);
    if (result.kind === "cancelled") return;
    if (result.kind !== "captured") {
      toastManager.add({
        type: "error",
        title: gt`Snap failed`,
        description:
          result.kind === "error" ? result.message : gt`This browser cannot capture a window here.`,
      });
      return;
    }
    if (attachLearnWindowSnapToDraft(draftTarget, result) === null) {
      toastManager.add({
        type: "warning",
        title: gt`Snap not attached`,
        description: gt`Remove an attachment, then snap again.`,
      });
    }
  };

  const attachMenuItems: ReadonlyArray<ComposerAmbientMenuItem> | undefined = snapAvailable
    ? [
        {
          id: "learn-snap-window",
          label: gt`Snap window`,
          icon: <CameraIcon />,
          disabled: snapping,
          onSelect: () => void handleSnapWindow(),
        },
      ]
    : undefined;

  const bannerItems: ComposerBannerStackItem[] = rotation === null ? [] : [rotation];
  if (hasMonitorSnap) {
    bannerItems.push({
      id: "learn-snap-monitor",
      variant: "warning",
      icon: <MonitorIcon />,
      title: gt`Full monitor captured. Remove the image before sending if anything private is visible.`,
    });
  }

  if (readLearnContext === undefined) {
    return {
      readRecord: () => null,
      ...(bannerItems.length > 0 ? { bannerItems } : {}),
      ...(attachMenuItems !== undefined ? { attachMenuItems } : {}),
      dropImagesWhenUnsupported: true,
    };
  }
  const insert = (prompt: string) =>
    composerRef.current?.insertTextAtEnd(prompt, { ensureLeadingBoundary: true }) ?? false;
  if (quickHelp?.active === true) {
    bannerItems.push({
      id: "learn-quick-help",
      variant: "warning",
      icon: <LifeBuoyIcon />,
      title: gt`Quick Help · this step still counts as Assisted`,
      actions: (
        <Button size="xs" variant="ghost" onClick={quickHelp.stop}>
          <T>Back to Mastery</T>
        </Button>
      ),
    });
  }
  if (hasSnap) {
    bannerItems.push({
      id: "learn-snap",
      variant: "info",
      icon: <CameraIcon />,
      title: gt`Snap attached`,
      actions: (
        <>
          <Button size="xs" variant="ghost" onClick={() => insert(LEARN_SNAP_PROMPTS.nudge)}>
            <T>Nudge me</T>
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              // A Check from the session may have staged the request already.
              const staged = useComposerDraftStore
                .getState()
                .getComposerDraft(draftTarget)
                ?.prompt.includes(LEARN_SNAP_PROMPTS.check);
              if (staged === true || insert(LEARN_SNAP_PROMPTS.check)) {
                composerRef.current?.submit();
              }
            }}
          >
            <T>Check this step</T>
          </Button>
        </>
      ),
    });
  }
  return {
    readRecord: readLearnContext,
    menuItems: quickHelp === null ? [] : [quickHelpMenuItem(quickHelp, gt)],
    ...(attachMenuItems !== undefined ? { attachMenuItems } : {}),
    bannerItems,
    dropImagesWhenUnsupported: true,
  };
}

function quickHelpMenuItem(
  quickHelp: LearnQuickHelpControl,
  gt: ReturnType<typeof useGT>,
): ComposerAmbientMenuItem {
  if (quickHelp.active) {
    return {
      id: "learn-quick-help",
      label: gt`Back to Mastery`,
      icon: <GraduationCapIcon />,
      onSelect: quickHelp.stop,
    };
  }
  return {
    id: "learn-quick-help",
    label:
      quickHelp.blocked === "capstone"
        ? gt`Direct help is off on a capstone`
        : gt`Direct help · this step still counts as Assisted`,
    icon: <LifeBuoyIcon />,
    disabled: quickHelp.blocked !== null || quickHelp.pending,
    onSelect: () => void quickHelp.start(),
  };
}

/** Starts a fresh tutor chat from the session handoff; `busy` while one starts. */
export interface LearnFreshTutorChat {
  readonly busy: boolean;
  readonly start: () => void;
}

/**
 * The one-click "Fresh tutor chat, same progress" notice, once the shown chat holds enough snaps
 * or failed on the context limit. Dismissing it keeps this chat until the chat is shown again.
 */
function useLearnTutorRotationBanner(
  threadRef: ScopedThreadRef | null,
  freshTutorChat: LearnFreshTutorChat | undefined,
): ComposerBannerStackItem | null {
  const gt = useGT();
  const reason = useLearnTutorRotationReason(freshTutorChat === undefined ? null : threadRef);
  const [dismissed, setDismissed] = useState<LearnTutorRotationReason | null>(null);
  if (reason === null || freshTutorChat === undefined || dismissed === reason) return null;
  return {
    id: "learn-fresh-tutor-chat",
    variant: reason === "context-limit" ? "warning" : "info",
    icon: <RotateCcwIcon />,
    title:
      reason === "context-limit"
        ? gt`This tutor chat is too long for the model`
        : gt`This tutor chat is getting heavy with snaps`,
    description: gt`A fresh chat picks up from your saved progress.`,
    actions: (
      <Button
        size="xs"
        variant="ghost"
        disabled={freshTutorChat.busy}
        onClick={freshTutorChat.start}
      >
        <T>Fresh tutor chat, same progress</T>
      </Button>
    ),
    dismissLabel: gt`Keep this tutor chat`,
    onDismiss: () => setDismissed(reason),
  };
}

/** Heurel keeps tutor chats embedded rather than navigating out to standalone thread routes. */
const LEARN_EMBEDDED_CHAT_HOST: SideChatParentPanel = { hostRef: null };

/**
 * A project thread as an embedded chat: no thread header, details card, or panels of its own.
 * With `draftId` it is that thread's unsent draft; keyed alike, it stays mounted as the draft sends.
 */
export function LearnTutorThread({
  threadRef,
  draftId = null,
  readOnly = false,
  answersOnly = false,
  embeddedHost,
  onOpenWorkspaceFile,
  onPickAnother,
  readLearnContext,
  freshTutorChat,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly draftId?: DraftId | null;
  readonly readOnly?: boolean;
  readonly answersOnly?: boolean;
  readonly embeddedHost: SideChatParentPanel;
  readonly onOpenWorkspaceFile: WorkspaceFileOpenHandler | undefined;
  readonly onPickAnother: () => void;
  /** The module on screen, attached to every turn this chat sends. */
  readonly readLearnContext?: (() => LearnContextRecord | null) | undefined;
  /** Offers a fresh tutor chat once this one is too heavy to continue. */
  readonly freshTutorChat?: LearnFreshTutorChat | undefined;
}) {
  const composerRef = useRef<ChatComposerHandle | null>(null);
  const [dialogFile, setDialogFile] = useState<LearnOpenFile | null>(null);
  const host: SideChatParentPanel = {
    onOpenAttachment: (environmentId, attachment) =>
      setDialogFile(learnChatFile(environmentId, attachment)),
    ...embeddedHost,
  };
  const parentAmbient = use(ComposerAmbientContext);
  const isDraft = draftId !== null;
  const rotation = useLearnTutorRotationBanner(isDraft ? null : threadRef, freshTutorChat);
  const ambientContext = useLearnAmbientContext(
    draftId ?? threadRef,
    composerRef,
    readLearnContext,
    rotation,
  );
  const shell = useQuietThreadShell(isDraft ? null : threadRef);
  const bootstrapComplete = isThreadRouteSnapshotAuthoritative(
    useEnvironmentShellStatus(threadRef.environmentId),
  );
  // An idle thread can drop out of the shell list, so its own detail says whether it still exists.
  const unlistedDetail = useEnvironmentThread(
    !isDraft && shell === null ? threadRef.environmentId : null,
    !isDraft && shell === null ? threadRef.threadId : null,
  );
  useOpenThreadFamily(isDraft ? null : threadRef, !isDraft && bootstrapComplete && shell === null);
  const renderState = resolveThreadRouteRenderState({
    bootstrapComplete,
    serverThreadExists: shell !== null,
    serverThreadDeleted: shell?.deletedAt != null,
    unlistedThreadDetail: unlistedDetail,
    draftThreadExists: isDraft,
  });

  if (!isDraft && renderState === "missing") {
    return (
      <div className="flex flex-col items-start gap-2 p-3 text-xs text-muted-foreground">
        <p>
          <T>This chat is no longer available. Select or start another chat.</T>
        </p>
        <Button size="xs" variant="outline" onClick={onPickAnother}>
          <T>Select or start another chat</T>
        </Button>
      </div>
    );
  }
  if (!isDraft && renderState === "loading" && shell === null) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner size="sm" />
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {readOnly && parentAmbient?.bannerItems && (
        <div className="shrink-0 px-3 pt-2">
          <ComposerBannerStack items={parentAmbient.bannerItems} detached />
        </div>
      )}
      {dialogFile && <LearnFileDialog file={dialogFile} onClose={() => setDialogFile(null)} />}
      <BackgroundThreadContext value>
        <ComposerHandleContext value={composerRef}>
          <ComposerAmbientContext value={parentAmbient ?? ambientContext}>
            <WorkspaceFileOpenContext value={onOpenWorkspaceFile ?? null}>
              <NoSidePanelContext value>
                <FileLinkOpenerContext value={openInFileDialog}>
                  {isDraft ? (
                    <ChatView
                      environmentId={threadRef.environmentId}
                      threadId={threadRef.threadId}
                      routeKind="draft"
                      draftId={draftId}
                      embedded={host}
                    />
                  ) : (
                    <ChatView
                      environmentId={threadRef.environmentId}
                      threadId={threadRef.threadId}
                      routeKind="server"
                      readOnly={readOnly}
                      answersOnly={answersOnly}
                      embedded={host}
                    />
                  )}
                </FileLinkOpenerContext>
              </NoSidePanelContext>
            </WorkspaceFileOpenContext>
          </ComposerAmbientContext>
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}

function LearnTutorStarter({
  tutor,
  onExplainConcept,
  onGuideExercise,
  onExplainFailure,
  onGenerateCourse,
}: Pick<
  LearnTutorPaneProps,
  "tutor" | "onExplainConcept" | "onGuideExercise" | "onExplainFailure" | "onGenerateCourse"
>) {
  const gt = useGT();
  const disabled = !tutor.canUseTutor || tutor.busy;
  const quickActions = [
    onExplainConcept
      ? { key: "concept", label: gt`Explain this concept simply`, run: onExplainConcept }
      : null,
    onGuideExercise
      ? { key: "exercise", label: gt`Guide me on the exercise`, run: onGuideExercise }
      : null,
    onExplainFailure
      ? { key: "failure", label: gt`Explain failed check`, run: onExplainFailure }
      : null,
    onGenerateCourse
      ? { key: "generate", label: gt`Generate a course`, run: onGenerateCourse }
      : null,
  ].filter((action) => action !== null);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-foreground">
          <T>Your tutor for this course</T>
        </p>
        <p className="text-xs text-muted-foreground">
          <T>
            Ask about a passage, get help with an exercise, or ask for notes you can review. Your
            tutor can read and edit your course files.
          </T>
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <Button disabled={disabled} onClick={() => void tutor.startNewTutorThread()}>
          {tutor.busy ? <Spinner size="xs" /> : <GraduationCapIcon />}
          <T>Start Tutor Chat</T>
        </Button>
        {!tutor.canUseTutor ? (
          <p className="text-2xs text-muted-foreground">
            <T>This connection cannot start conversations for this course.</T>
          </p>
        ) : null}
      </div>

      {quickActions.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {quickActions.map((action) => (
            <Button
              key={action.key}
              size="xs"
              variant="outline"
              disabled={action.key === "generate" ? !tutor.canUseTutor : disabled}
              onClick={action.run}
            >
              {action.label}
            </Button>
          ))}
        </div>
      ) : null}

      {tutor.recentProjectThreads.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-2xs font-medium text-muted-foreground">
            <T>Or continue a course conversation</T>
          </p>
          <ul className="flex flex-col">
            {tutor.recentProjectThreads.map((thread) => (
              <li key={thread.id}>
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground hover:bg-control-hover"
                  onClick={() => tutor.selectTutorThread(thread.id)}
                >
                  <MessageSquareIcon
                    aria-hidden="true"
                    className="size-3.5 shrink-0 text-muted-foreground"
                  />
                  <span className="min-w-0 flex-1 truncate">{thread.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
