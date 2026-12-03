import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  GraduationCapIcon,
  MessageSquareIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";

import ChatView from "~/components/ChatView";
import { BackgroundThreadContext } from "~/components/chat/backgroundThread";
import {
  WorkspaceFileOpenContext,
  type WorkspaceFileOpenHandler,
} from "~/components/chat/workspaceFileOpenContext";
import { useOpenThreadFamily } from "~/components/ThreadRouteView";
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
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import type { DraftId } from "~/composerDraftStore";
import { ComposerHandleContext } from "~/composerHandleContext";
import type { SideChatParentPanel } from "~/lib/sideChatPane";
import { useQuietThreadShell } from "~/state/entities";
import { useEnvironmentShellStatus } from "~/state/shell";
import { useEnvironmentThread } from "~/state/threads";
import {
  buildThreadRouteParams,
  isThreadRouteSnapshotAuthoritative,
  resolveThreadRouteRenderState,
} from "~/threadRoutes";

import { didLearnTutorTurnSettle } from "./learnTutor.logic";
import type { LearnTutorController } from "./useLearnTutor";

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
  readonly onClose: () => void;
}

/** T3 Learn's docked tutor: a real project thread in an embedded chat, beside the lesson. */
export function LearnTutorPane({
  environmentId,
  tutor,
  onExplainConcept,
  onGuideExercise,
  onExplainFailure,
  onGenerateCourse,
  onTutorTurnSettled,
  onOpenWorkspaceFile,
  onClose,
}: LearnTutorPaneProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const { activeTutorThreadId, recentProjectThreads } = tutor;
  const threadRef =
    activeTutorThreadId === null ? null : scopeThreadRef(environmentId, activeTutorThreadId);
  const shell = useQuietThreadShell(threadRef);
  const title = shell?.title ?? gt("AI Tutor");
  useLearnTutorTurnSettled(threadRef, onTutorTurnSettled);

  const openInChat = () => {
    if (threadRef === null) return;
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  };
  const embeddedHost = learnEmbeddedChatHost(openInChat);

  return (
    <div
      data-side-chat-pane={activeTutorThreadId ?? "learn-tutor"}
      data-testid="learn-tutor-pane"
      aria-label={gt("AI Tutor")}
      role="complementary"
      className="flex h-full min-h-0 flex-col"
    >
      <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border/70 pr-1 pl-3">
        <GraduationCapIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 truncate text-xs font-medium">{title}</h2>
        {tutor.busy ? <Spinner size="xs" /> : null}
        <Menu>
          <MenuTrigger
            render={<Button size="icon-xs" variant="ghost" aria-label={gt("Switch tutor chat")} />}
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
                    <T>Workspace chats</T>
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
        {threadRef !== null ? (
          <SharedTooltipTrigger
            label={gt("Open in T3 Chat")}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Open in T3 Chat")}
                onClick={openInChat}
              >
                <ArrowUpRightIcon />
              </Button>
            }
          />
        ) : null}
        <Button size="icon-xs" variant="ghost" aria-label={gt("Close tutor")} onClick={onClose}>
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
                aria-label={gt("Dismiss tutor error")}
                onClick={tutor.clearError}
              >
                <XIcon />
              </Button>
            </AlertAction>
          </Alert>
        </div>
      ) : null}

      {threadRef !== null ? (
        <LearnTutorThread
          key={activeTutorThreadId}
          threadRef={threadRef}
          embeddedHost={embeddedHost}
          onOpenWorkspaceFile={onOpenWorkspaceFile}
          onPickAnother={() => tutor.selectTutorThread(null)}
        />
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the tutor's agent edits course files outside React, so a finished run tells the page to read the course again
  useEffect(() => {
    const previous = lastStatusRef.current;
    lastStatusRef.current = { threadId, status };
    if (previous.threadId === threadId && didLearnTutorTurnSettle(previous.status, status)) {
      notifySettled();
    }
  }, [threadId, status]);
}

/** The diff panel and terminal drawer belong to the full thread view, so both lead there. */
function learnEmbeddedChatHost(openInChat: () => void): SideChatParentPanel {
  return { hostRef: null, openToolDiff: openInChat, runShellCommand: openInChat };
}

/**
 * A project thread as an embedded chat: no thread header, details card, or panels of its own.
 * With `draftId` it is that thread's unsent draft; keyed alike, it stays mounted as the draft sends.
 */
export function LearnTutorThread({
  threadRef,
  draftId = null,
  embeddedHost,
  onOpenWorkspaceFile,
  onPickAnother,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly draftId?: DraftId | null;
  readonly embeddedHost: SideChatParentPanel;
  readonly onOpenWorkspaceFile: WorkspaceFileOpenHandler | undefined;
  readonly onPickAnother: () => void;
}) {
  const isDraft = draftId !== null;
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
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <WorkspaceFileOpenContext value={onOpenWorkspaceFile ?? null}>
            {isDraft ? (
              <ChatView
                environmentId={threadRef.environmentId}
                threadId={threadRef.threadId}
                routeKind="draft"
                draftId={draftId}
                embedded={embeddedHost}
              />
            ) : (
              <ChatView
                environmentId={threadRef.environmentId}
                threadId={threadRef.threadId}
                routeKind="server"
                embedded={embeddedHost}
              />
            )}
          </WorkspaceFileOpenContext>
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
      ? { key: "concept", label: gt("Explain this concept simply"), run: onExplainConcept }
      : null,
    onGuideExercise
      ? { key: "exercise", label: gt("Guide me on the exercise"), run: onGuideExercise }
      : null,
    onExplainFailure
      ? { key: "failure", label: gt("Explain failed check"), run: onExplainFailure }
      : null,
    onGenerateCourse
      ? { key: "generate", label: gt("Generate a course"), run: onGenerateCourse }
      : null,
  ].filter((action) => action !== null);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium text-foreground">
          <T>Your tutor for this workspace</T>
        </p>
        <p className="text-xs text-muted-foreground">
          <T>
            Ask about any passage you highlight, get help with a failing check, have it propose
            inline notes you can accept, or generate and expand a course. It is a regular chat in
            this project, so it can read and edit your workspace.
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
            <T>This connection cannot start chats in this project.</T>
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
            <T>Or continue a workspace chat</T>
          </p>
          <ul className="flex flex-col">
            {tutor.recentProjectThreads.map((thread) => (
              <li key={thread.id}>
                <button
                  type="button"
                  className="flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground hover:bg-accent"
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
