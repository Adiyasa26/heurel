import { scopeProjectRef, scopeThreadRef } from "@heurel/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnContextRecord } from "@heurel/contracts/composerContext";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type { DesktopLearnCaptureTargetResult } from "@heurel/contracts/ipc";
import type { LearnSessionHandoff } from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { AlertCircleIcon, ArrowLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Alert, AlertAction, AlertDescription } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { EmbeddedSidebarProvider } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { toastManager } from "~/components/ui/toast";
import {
  composerDraftHasUserContent,
  type ComposerThreadTarget,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { useNewThreadHandler } from "~/hooks/useHandleNewThread";
import { useStableCallback } from "~/hooks/useStableCallback";
import { desktopLearnOverlay, subscribeDesktopLearnSnaps } from "~/lib/desktopLearnOverlay";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { useQuietThreadShell } from "~/state/entities";
import type { ThreadRouteTarget } from "~/threadRoutes";

import { FILE_SURFACE_SUBHEADER_CLASS } from "../../files/fileSurfaceChrome";
import Sidebar from "../../Sidebar";
import { useSidebarDraftPreview } from "../../sidebar/SidebarDraftBlock";
import type { SidebarRouteReveal } from "../../sidebar/routeReveal";
import { LearnTutorThread, useLearnTutorTurnSettled } from "../LearnTutorPane";
import {
  LEARN_SNAP_PROMPTS,
  learnCaptureToComposerImage,
  stageLearnCheckPrompt,
} from "../learnTutor.logic";
import { consumeBrowserSnapMetaForDataUrl, registerLearnBrowserSnap } from "../learnWindowSnap";
import type { LearnTutorController } from "../useLearnTutor";
import { useSyncHandsOnTutorThread } from "../useSyncHandsOnTutorThread";

/** The chat on screen: a thread, or the unsent draft of one. */
interface OverlayShownChat {
  readonly threadRef: ScopedThreadRef;
  readonly draftId: DraftId | null;
}

/**
 * The overlay tutor's two pages: the project's threads and drafts as the app sidebar lists them,
 * and one of them as a chat. Everything stays in this window; nothing opens the app's routes.
 */
export function LearnOverlayTutorChats({
  environmentId,
  projectId,
  tutor,
  onTutorTurnSettled,
  readLearnContext,
  readSessionHandoff,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly tutor: LearnTutorController;
  readonly onTutorTurnSettled: () => void;
  readonly readLearnContext: (() => LearnContextRecord | null) | undefined;
  /** Where the last session ended, which seeds a fresh tutor chat. */
  readonly readSessionHandoff: () => LearnSessionHandoff | null;
}) {
  const gt = useGT();
  const handleNewThread = useNewThreadHandler();
  // Until the learner picks a page, a remembered tutor chat opens straight to its chat.
  const [chosenView, setChosenView] = useState<"list" | "chat" | null>(null);
  const [activeDraftId, setActiveDraftId] = useState<DraftId | null>(null);
  const draftSession = useComposerDraftStore((store) =>
    activeDraftId === null ? null : store.getDraftSession(activeDraftId),
  );
  const draftRedirect = useComposerDraftStore((store) =>
    activeDraftId === null ? null : store.getPromotedDraftRedirect(activeDraftId),
  );
  const threadRef =
    tutor.activeTutorThreadId === null
      ? null
      : scopeThreadRef(environmentId, tutor.activeTutorThreadId);
  useLearnTutorTurnSettled(activeDraftId === null ? threadRef : draftRedirect, onTutorTurnSettled);
  const view = chosenView ?? (threadRef !== null ? "chat" : "list");

  // A sent draft shows its thread from the moment it finalizes.
  const chat: OverlayShownChat | null =
    view !== "chat"
      ? null
      : activeDraftId !== null
        ? draftSession !== null
          ? {
              threadRef: scopeThreadRef(draftSession.environmentId, draftSession.threadId),
              draftId: activeDraftId,
            }
          : draftRedirect !== null
            ? { threadRef: draftRedirect, draftId: null }
            : null
        : threadRef !== null
          ? { threadRef, draftId: null }
          : null;
  // A fresh draft already owns its thread id, so live observation follows it before turn 1.
  useSyncHandsOnTutorThread({
    environmentId,
    threadId: chat?.threadRef.threadId ?? tutor.activeTutorThreadId ?? null,
  });
  const chatShell = useQuietThreadShell(
    chat !== null && chat.draftId === null ? chat.threadRef : null,
  );
  const chatDraft = useComposerDraftStore((store) =>
    chat?.draftId == null ? null : (store.draftsByThreadKey[chat.draftId] ?? null),
  );
  const chatDraftPreview = useSidebarDraftPreview(chatDraft, null);
  const chatTitle =
    chat?.draftId != null
      ? composerDraftHasUserContent(chatDraft)
        ? chatDraftPreview
        : gt`New thread`
      : (chatShell?.title ?? gt`New thread`);

  const activeRedirectThreadId =
    activeDraftId !== null && draftSession === null ? (draftRedirect?.threadId ?? null) : null;
  const rememberPromotedThread = useEffectEvent((threadId: ThreadId) =>
    tutor.selectTutorThread(threadId),
  );
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a sent draft becomes a server thread inside composerDraftStore, outside React; the tutor's remembered thread (stored per workspace) follows once the store records the redirect
  useEffect(() => {
    if (activeRedirectThreadId !== null) rememberPromotedThread(activeRedirectThreadId);
  }, [activeRedirectThreadId]);
  // The draft gives way to its thread once the tutor shows that thread.
  if (activeRedirectThreadId !== null && tutor.activeTutorThreadId === activeRedirectThreadId) {
    setActiveDraftId(null);
  }

  // The ChatView that carried a draft keeps its key through the swap to its thread.
  const [handoffKey, setHandoffKey] = useState<{
    readonly threadId: ThreadId;
    readonly key: DraftId;
  } | null>(null);
  const nextHandoffKey =
    activeDraftId !== null && draftSession === null && draftRedirect !== null
      ? handoffKey?.key === activeDraftId
        ? handoffKey
        : { threadId: draftRedirect.threadId, key: activeDraftId }
      : activeDraftId === null && chat !== null && handoffKey?.threadId === chat.threadRef.threadId
        ? handoffKey
        : null;
  if (nextHandoffKey !== handoffKey) {
    setHandoffKey(nextHandoffKey);
  }
  const chatKey = chat?.draftId ?? nextHandoffKey?.key ?? chat?.threadRef.threadId ?? null;

  // Outlives the list while the chat replaces it, as the app sidebar's outlives its remounts.
  const [listReveal] = useState<SidebarRouteReveal>(() => ({
    observedKey: null,
    pendingKey: null,
  }));

  const openThread = (threadId: ThreadId) => {
    setActiveDraftId(null);
    tutor.selectTutorThread(threadId);
    setChosenView("chat");
  };
  const openDraft = (draftId: DraftId) => {
    setActiveDraftId(draftId);
    setChosenView("chat");
  };
  const showList = () => setChosenView("list");

  const startThread = () => {
    const currentTarget: ThreadRouteTarget | null =
      chat === null
        ? null
        : chat.draftId !== null
          ? { kind: "draft", draftId: chat.draftId }
          : { kind: "server", threadRef: chat.threadRef };
    void handleNewThread(scopeProjectRef(environmentId, projectId), {
      currentTarget,
      onOpenDraft: ({ draftId }) => openDraft(draftId),
    });
  };

  const landSnap = useEffectEvent((capture: DesktopLearnCaptureTargetResult) => {
    if (capture.reason === "cancelled") return;
    const image = learnCaptureToComposerImage(capture);
    const checkStep = capture.checkStep === true;
    if (image === null) {
      toastManager.add({
        type: "error",
        title: gt`Snap failed`,
        description: capture.error ?? gt`The window could not be captured.`,
      });
      // A Check still reaches the tutor, which asks for what it cannot see.
      if (!checkStep) return;
    }
    const attach = (target: ComposerThreadTarget) => {
      const store = useComposerDraftStore.getState();
      if (image !== null && !store.addImage(target, image)) {
        toastManager.add({
          type: "warning",
          title: gt`Snap not attached`,
          description: gt`Remove an attachment, then snap again.`,
        });
        return;
      }
      if (image !== null && capture.dataUrl !== undefined) {
        const browserMeta = consumeBrowserSnapMetaForDataUrl(capture.dataUrl);
        if (browserMeta !== undefined) {
          registerLearnBrowserSnap(image.id, browserMeta);
        }
      }
      if (!checkStep) return;
      const prompt =
        image === null ? LEARN_SNAP_PROMPTS.checkWithoutSnap : LEARN_SNAP_PROMPTS.check;
      store.setPrompt(
        target,
        stageLearnCheckPrompt(store.getComposerDraft(target)?.prompt ?? "", prompt),
      );
    };
    if (chat !== null) {
      attach(chat.draftId ?? chat.threadRef);
      return;
    }
    if (threadRef !== null) {
      openThread(threadRef.threadId);
      attach(threadRef);
      return;
    }
    void handleNewThread(scopeProjectRef(environmentId, projectId), {
      currentTarget: null,
      onOpenDraft: ({ draftId }) => {
        openDraft(draftId);
        attach(draftId);
      },
    });
  });
  // The host holds a snap until a tutor claims it, so one taken before this window mounts still lands.
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- claims the snaps the desktop host holds for this tutor window
  useEffect(() => {
    const claimSnap = () =>
      void desktopLearnOverlay.takeSnap().then((capture) => {
        if (capture !== null) landSnap(capture);
      });
    claimSnap();
    return subscribeDesktopLearnSnaps(claimSnap);
  }, []);

  const openDraftFromChat = useStableCallback(openDraft);
  const openThreadFromChat = useStableCallback(openThread);
  // Diffs and shell runs need the full thread view, which this window never shows, so neither is
  // offered; drafts and threads a chat starts open here.
  const embeddedHost: SideChatParentPanel = {
    hostRef: null,
    onOpenDraft: ({ draftId }) => openDraftFromChat(draftId),
    onOpenThread: (ref) => {
      if (ref.environmentId !== environmentId) return false;
      openThreadFromChat(ref.threadId);
      return true;
    },
  };

  return (
    <div
      data-side-chat-pane={chat?.threadRef.threadId ?? "learn-overlay-tutor"}
      data-testid="learn-overlay-tutor"
      className="flex min-h-0 flex-1 flex-col"
    >
      {chat !== null ? (
        <div className={FILE_SURFACE_SUBHEADER_CLASS} data-surface-subheader>
          <Button size="icon-xs" variant="ghost" aria-label={gt`Back`} onClick={showList}>
            <ArrowLeftIcon />
          </Button>
          <nav
            aria-label={gt`Thread breadcrumb`}
            className="flex h-full min-w-0 flex-1 items-center text-xs"
          >
            <ol className="flex min-w-0 items-center">
              <li className="flex shrink-0 items-center">
                <button
                  type="button"
                  onClick={showList}
                  className="relative block cursor-pointer rounded-sm px-0.5 text-left text-muted-foreground outline-none hover:bg-control-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <T>Threads</T>
                </button>
                <ChevronRightIcon
                  aria-hidden
                  className="mx-1 size-3.5 shrink-0 text-muted-foreground/60"
                />
              </li>
              <li className="flex min-w-0 items-center">
                <span
                  aria-current="page"
                  className="block truncate rounded-sm px-0.5 font-medium text-foreground"
                >
                  {chatTitle}
                </span>
              </li>
            </ol>
          </nav>
          {tutor.busy ? <Spinner size="xs" /> : null}
        </div>
      ) : null}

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

      {chat !== null ? (
        <LearnTutorThread
          key={chatKey}
          threadRef={chat.threadRef}
          draftId={chat.draftId}
          embeddedHost={embeddedHost}
          onOpenWorkspaceFile={undefined}
          onPickAnother={showList}
          readLearnContext={readLearnContext}
          freshTutorChat={{
            busy: tutor.busy,
            start: () =>
              void tutor.startFreshTutorThread({
                handoff: readSessionHandoff(),
                learnContext: readLearnContext?.() ?? null,
              }),
          }}
        />
      ) : (
        // The list is the app sidebar's own, so it sits on the sidebar's surface.
        <div
          data-app-sidebar=""
          className="flex min-h-0 flex-1 flex-col bg-sidebar surface-grain text-sidebar-foreground"
        >
          <EmbeddedSidebarProvider>
            <Sidebar
              routeReveal={listReveal}
              embedded={{
                projectRef: scopeProjectRef(environmentId, projectId),
                activeThreadRef: activeDraftId === null ? threadRef : null,
                activeDraftId,
                onSelectThread: (selected) => openThread(selected.threadId),
                onSelectDraft: openDraft,
                onNewThread: startThread,
                newThreadDisabled: !tutor.canUseTutor || tutor.busy,
              }}
            />
          </EmbeddedSidebarProvider>
        </div>
      )}
    </div>
  );
}
