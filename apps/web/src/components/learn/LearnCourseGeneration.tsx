import { scopedThreadKey, scopeThreadRef } from "@heurel/client-runtime/environment";
import { learnDraftStatus } from "@heurel/client-runtime/state/learn";
import { resolvePendingThreadAttention } from "@heurel/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { LearnDraft, LearnGenerationAttempt } from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { isLearnDraftEditable } from "@heurel/shared/learnPlanning";
import { T, useGT } from "gt-react";
import { ArrowLeftIcon, ArrowUpRightIcon, SquareIcon, XIcon } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Spinner } from "../ui/spinner";
import { useChildThreadInputs, useQuietThreadShell } from "~/state/entities";
import { readEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { useOpenThreadFamily } from "~/hooks/useOpenThreadFamily";
import { AgentElapsed } from "../chat/AgentElapsed";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { LearnBindingScene } from "./LearnBindingScene";
import { LearnCreationLine, LearnCreationStatus, lostTutorConnection } from "./LearnCreationLine";
import { courseEstimates } from "./LearnCoursePreview";
import { learnDraftName } from "./learnLibrary.logic";
import { useLearnAgent } from "./useLearnAgent";

// Markdown renders planning cards in lightweight reading windows. Load the chat only for activity.
const LearnTutorThread = lazy(() =>
  import("./LearnTutorPane").then((module) => ({ default: module.LearnTutorThread })),
);

export interface LearnActivityTarget {
  readonly threadId: ThreadId;
  readonly initialThreadRef?: ScopedThreadRef | undefined;
  readonly focusRequest?: "approval" | "user_input" | undefined;
  /** Counts the answers asked for, so asking again goes back to the request in an open activity. */
  readonly requestId?: number | undefined;
}

/** The activity of a course's creation on a page whose own header names it. */
export interface LearnActivityHost {
  readonly opened: LearnActivityTarget | null;
  /** Beside the page. Without room for that, or once expanded, it takes the page's place. */
  readonly isPanel: boolean;
  readonly open: (target: LearnActivityTarget) => void;
  readonly expand: () => void;
  readonly close: () => void;
}

export const LearnActivityContext = createContext<LearnActivityHost | null>(null);

function CreationFailure({ attempt }: { attempt: LearnGenerationAttempt | undefined }) {
  if (lostTutorConnection(attempt))
    return <T>Lost the connection to your tutor. Your finished lessons are kept.</T>;
  switch (attempt?.failureReason) {
    case "timeout":
      return <T>Course creation took too long. Try again with the same plan.</T>;
    case "provider_unavailable":
      return <T>Your tutor is unavailable. Check your tutor connection and try again.</T>;
    case "auth_required":
      return <T>Sign in again in Tutor connections, then try again.</T>;
    case "invalid_course":
      return <T>Some lessons were incomplete. Try creating the course again.</T>;
    default:
      return attempt?.outcome === "launch-failed" ? (
        <T>Your tutor could not start. Your course plan is saved.</T>
      ) : (
        <T>Your tutor stopped before the course was finished. Your finished lessons are kept.</T>
      );
  }
}

function OpenCourse({
  environmentId,
  destination,
}: {
  environmentId: EnvironmentId;
  destination: NonNullable<LearnDraft["destination"]>;
}) {
  const navigate = useNavigate();
  return (
    <Button
      size="sm"
      onClick={() =>
        void navigate({
          to: "/learn",
          search: {
            env: environmentId,
            course: destination.courseUid,
            workspace: destination.workspaceRoot,
            view: "map",
          },
        })
      }
    >
      <T>Open course</T>
    </Button>
  );
}

function requestFocusTarget(
  container: HTMLElement,
  kind: "approval" | "user_input",
): HTMLElement | null {
  if (kind === "user_input") {
    return (
      container.querySelector<HTMLElement>(
        '[data-answers-only-user-input-bar] [role="group"] button:not([disabled]), [data-answers-only-user-input-bar] textarea:not([disabled]), [data-answers-only-user-input-bar] button[type="submit"]:not([disabled])',
      ) ??
      container.querySelector<HTMLElement>(
        '[data-child-thread-question="true"] button:not([disabled])',
      )
    );
  }
  return container.querySelector<HTMLElement>(
    '[data-v2-item-type="approval_request"] button:not([disabled]), [data-child-thread-approval="true"] button:not([disabled])',
  );
}

export function LearnCreationActivity({
  environmentId,
  threadId,
  initialThreadRef,
  focusRequest,
  header = true,
  onClose,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  initialThreadRef?: ScopedThreadRef | undefined;
  focusRequest?: "approval" | "user_input" | undefined;
  /** Off where something else already names and closes it. */
  header?: boolean;
  onClose: () => void;
}) {
  const rootThreadRef = scopeThreadRef(environmentId, threadId);
  const initialHelper =
    initialThreadRef && scopedThreadKey(initialThreadRef) !== scopedThreadKey(rootThreadRef)
      ? initialThreadRef
      : null;
  const [helperThread, setHelperThread] = useState<ScopedThreadRef | null>(initialHelper);
  const activeThreadRef = helperThread ?? rootThreadRef;
  const activeThreadKey = scopedThreadKey(activeThreadRef);
  const initialActiveThreadKey = scopedThreadKey(initialHelper ?? rootThreadRef);
  const helperShell = useQuietThreadShell(helperThread);
  const containerRef = useRef<HTMLDivElement>(null);
  const focusArmRef = useRef<{ request: typeof focusRequest; armed: boolean }>({
    request: undefined,
    armed: false,
  });

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- moves focus to the opened approval or question as soon as it renders
  useEffect(() => {
    const arm = focusArmRef.current;
    if (arm.request !== focusRequest) {
      arm.request = focusRequest;
      arm.armed = focusRequest !== undefined;
    }
    if (!focusRequest || !arm.armed) return;
    // Opening another chat gives the request up, so coming back later does not take focus.
    if (activeThreadKey !== initialActiveThreadKey) {
      arm.armed = false;
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const focusIfReady = () => {
      if (!container.contains(container.ownerDocument.activeElement)) {
        const target = requestFocusTarget(container, focusRequest);
        if (!target) return false;
        target.focus();
      }
      arm.armed = false;
      return true;
    };
    if (focusIfReady()) return;
    const observer = new MutationObserver(() => {
      if (focusIfReady()) observer.disconnect();
    });
    // Controls can render disabled first and turn on in place.
    observer.observe(container, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["disabled"],
    });
    return () => observer.disconnect();
  }, [focusRequest, activeThreadKey, initialActiveThreadKey]);

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col">
      {header && (
        <header className="flex items-center justify-between border-b px-3 py-2 text-sm">
          <T>Creation activity</T>
          <Button size="sm" variant="ghost" onClick={onClose}>
            <T>Close</T>
          </Button>
        </header>
      )}
      {helperThread && (
        <div className="flex items-center gap-2 border-b bg-card/60 px-3 py-1.5 text-xs">
          <Button size="xs" variant="ghost" onClick={() => setHelperThread(null)}>
            <ArrowLeftIcon />
            <T>Back to creation activity</T>
          </Button>
          {helperShell?.title ? (
            <span dir="auto" className="min-w-0 truncate text-muted-foreground">
              {helperShell.title}
            </span>
          ) : null}
        </div>
      )}
      <Suspense
        fallback={
          <div className="m-auto">
            <Spinner />
          </div>
        }
      >
        <LearnTutorThread
          key={activeThreadKey}
          readOnly
          answersOnly
          threadRef={activeThreadRef}
          embeddedHost={{
            hostRef: null,
            onOpenRelatedThread: (nextRef) => {
              // A thread only reachable through a peer link needs the read-only linked view.
              if (
                nextRef.environmentId !== environmentId &&
                readEnvironment(nextRef.environmentId)?.connection.phase !== "connected"
              ) {
                return false;
              }
              setHelperThread(
                scopedThreadKey(nextRef) === scopedThreadKey(rootThreadRef) ? null : nextRef,
              );
              return true;
            },
          }}
          onPickAnother={helperThread ? () => setHelperThread(null) : onClose}
          onOpenWorkspaceFile={undefined}
        />
      </Suspense>
    </div>
  );
}

function CreationNote({ children }: { children: ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}

/** The page of a course that is being made: its books, how it goes, and its activity beside them. */
export function LearnCourseGeneration({
  environmentId,
  draft,
  busy,
  onRetry,
  onChooseTutor,
  onStop,
  onReturn,
  error,
}: {
  environmentId: EnvironmentId;
  draft: LearnDraft;
  /** A request of this page is on its way. */
  busy: boolean;
  onRetry: (() => void) | null;
  /** Goes on in a new chat with this tutor; the chat of the old one is stopped and closed. */
  onChooseTutor: ((tutor: ModelSelection) => void) | null;
  onStop: (() => void) | null;
  onReturn: () => void;
  error: string | null;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const agentFor = useLearnAgent(environmentId);
  const host = use(LearnActivityContext);
  const [local, setLocal] = useState<LearnActivityTarget | null>(null);
  const requestButtonRef = useRef<HTMLButtonElement>(null);
  const activityButtonRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<"request" | "activity" | null>(null);
  const attempt = draft.lastAttempt;
  const threadRef = attempt ? scopeThreadRef(environmentId, attempt.threadId) : null;
  const shell = useQuietThreadShell(threadRef);
  const destination = draft.destination;
  const status = learnDraftStatus(draft);
  const childInputs = useChildThreadInputs(status === "ready" ? null : threadRef);
  const attention =
    status === "generating" || (status === "paused" && !attempt?.closedAt)
      ? resolvePendingThreadAttention(shell, childInputs)
      : null;
  // A helper chat can run on another environment, where the learner needs its own permission.
  const canOperate = useEnvironmentScope(
    attention?.thread.environmentId ?? environmentId,
    AuthOrchestrationOperateScope,
  );
  useOpenThreadFamily(status === "ready" ? null : threadRef, shell === null);
  const [pending, setPending] = useState(false);
  const isLimited =
    status === "paused" &&
    shell?.runtime?.lastErrorClass === "usage_limit" &&
    shell.runtime.status === "failed";
  const stop = status === "paused" || status === "generating" ? onStop : null;
  const requested = host ? host.opened : local;
  const hasActivity =
    attempt !== undefined && (shell !== null || attempt.outcome !== "launch-failed");
  const opened: LearnActivityTarget | null =
    requested === null || !hasActivity
      ? null
      : requested.threadId === attempt.threadId
        ? requested
        : { threadId: attempt.threadId };
  const isOpen = opened !== null;
  // Changing the tutor ends the old attempt first, which is not a failure to show.
  const isStarting = busy && (status === "failed" || status === "interrupted");
  const isPage = isOpen && !host?.isPanel;

  const wasOpenRef = useRef(false);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- brings keyboard focus back to the button that opened the activity when it closes
  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;
    if (!wasOpen || isOpen) return;
    const preferred =
      openerRef.current === "request"
        ? (requestButtonRef.current ?? activityButtonRef.current)
        : (activityButtonRef.current ?? requestButtonRef.current);
    preferred?.focus();
    openerRef.current = null;
  }, [isOpen]);

  const open = (target: LearnActivityTarget, opener: "request" | "activity") => {
    openerRef.current = opener;
    if (host) host.open(target);
    else setLocal(target);
  };
  const close = () => {
    if (host) host.close();
    else setLocal(null);
  };
  const creationStatus = (
    <LearnCreationStatus
      draft={draft}
      attention={attention?.kind ?? null}
      isLimited={isLimited}
      busy={busy}
    />
  );
  const line = (
    <LearnCreationLine
      environmentId={environmentId}
      draft={draft}
      shell={shell}
      status={creationStatus}
      attention={attention?.kind ?? null}
      isLimited={isLimited}
      busy={busy || pending}
      error={error}
      primary={
        status === "ready" && destination ? (
          <OpenCourse environmentId={environmentId} destination={destination} />
        ) : attempt && attention && canOperate && !isPage ? (
          <Button
            ref={requestButtonRef}
            size="sm"
            onClick={() =>
              open(
                {
                  threadId: attempt.threadId,
                  initialThreadRef: attention.thread,
                  focusRequest: attention.kind,
                  requestId: (requested?.requestId ?? 0) + 1,
                },
                "request",
              )
            }
          >
            {attention.kind === "approval" ? <T>Review request</T> : <T>Answer question</T>}
          </Button>
        ) : undefined
      }
      onRetry={onRetry}
      // An older server cannot stop the tutor who writes, so another one cannot take over.
      onChooseTutor={status === "generating" && !onStop ? null : onChooseTutor}
      onStop={stop}
      onPending={setPending}
      activity={
        hasActivity && !isPage
          ? {
              isOpen,
              ref: activityButtonRef,
              onToggle: () => (isOpen ? close() : open({ threadId: attempt.threadId }, "activity")),
            }
          : undefined
      }
    />
  );
  const activity = opened && (
    <LearnCreationActivity
      key={`${opened.threadId}:${opened.requestId ?? 0}`}
      header={host === null}
      environmentId={environmentId}
      threadId={opened.threadId}
      initialThreadRef={opened.initialThreadRef}
      focusRequest={opened.focusRequest}
      onClose={close}
    />
  );
  if (isPage)
    return (
      <>
        <h1 className="sr-only">
          <T>Creation activity</T>
        </h1>
        <p role="status" className="sr-only">
          {status === "ready" && <T>Your course is ready</T>}
        </p>
        {activity}
        <div className="flex shrink-0 justify-center px-4 pt-2 pb-3">{line}</div>
      </>
    );

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col overflow-y-auto scrollbar-gutter-both p-6">
        <div className="m-auto flex w-full flex-col items-center gap-5 text-center">
          <LearnBindingScene
            seed={draft.id}
            bookSeed={destination?.courseUid ?? draft.id}
            title={learnDraftName(draft)}
            total={courseEstimates[draft.brief?.depth ?? "standard"].steps}
            agent={agentFor(draft.modelSelection)}
            courses={draft.linkedCourses}
            status={
              status === "ready" || status === "stopped"
                ? status
                : attention?.kind === "approval"
                  ? "approval"
                  : attention?.kind === "user_input"
                    ? "question"
                    : status === "paused"
                      ? "paused"
                      : status === "generating" || isStarting
                        ? "working"
                        : "failed"
            }
          />
          <div className="grid max-w-xl gap-2 wrap-anywhere">
            <div role="status">
              <h1
                data-slot="learn-welcome-title"
                className="font-serif text-2xl font-semibold tracking-tight"
              >
                {status === "ready" ? (
                  <T>Your course is ready</T>
                ) : attention?.kind === "approval" ? (
                  <T>Needs your OK</T>
                ) : attention?.kind === "user_input" ? (
                  <T>Your tutor has a question</T>
                ) : status === "generating" || isStarting ? (
                  <T>Creating your course</T>
                ) : status === "paused" ? (
                  <T>Course creation is paused</T>
                ) : status === "stopped" ? (
                  <T>Course creation stopped</T>
                ) : status === "interrupted" ? (
                  <T>Course creation was interrupted</T>
                ) : (
                  <T>Course creation failed</T>
                )}
              </h1>
            </div>
            {status === "generating" && !attention ? (
              <CreationNote>
                <T>You can leave this page. Your tutor keeps writing.</T>
              </CreationNote>
            ) : status === "paused" && !isLimited ? (
              <CreationNote>
                <T>Your course plan is saved.</T>
              </CreationNote>
            ) : status === "stopped" ? (
              <CreationNote>
                <T>Your finished lessons are kept.</T>
              </CreationNote>
            ) : !isStarting && (status === "failed" || status === "interrupted") ? (
              <CreationNote>
                <CreationFailure attempt={attempt} />
              </CreationNote>
            ) : null}
            {!isStarting &&
              (status === "failed" || status === "interrupted") &&
              attempt?.message && (
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">
                    <T>Technical details</T>
                  </summary>
                  <p className="mt-2">{attempt.message}</p>
                </details>
              )}
          </div>
          <div className="flex w-full flex-col items-center gap-1.5">
            {line}
            <div className="flex w-full max-w-160 flex-wrap justify-between gap-1">
              <Button
                size="sm"
                variant="ghost-muted"
                onClick={() => void navigate({ to: "/learn", search: { env: environmentId } })}
              >
                <ArrowLeftIcon aria-hidden="true" />
                <T>Back to Library</T>
              </Button>
              <Button
                size="sm"
                variant="ghost-muted"
                onClick={() => {
                  close();
                  onReturn();
                }}
              >
                {isLearnDraftEditable(draft) ? <T>Edit course plan</T> : <T>View course plan</T>}
              </Button>
            </div>
          </div>
        </div>
      </section>
      {isOpen && (
        <aside
          aria-label={gt`Creation activity`}
          className="flex min-h-0 w-100 shrink-0 flex-col border-s"
        >
          <header className="flex h-10 shrink-0 items-center gap-1 border-b ps-3 pe-1.5 text-sm">
            {agentFor(draft.modelSelection)?.icon}
            <h2 className="ms-1 min-w-0 flex-1 truncate font-medium">
              <T>Creation activity</T>
            </h2>
            <span className="flex min-w-0 gap-1 truncate pe-1 text-xs text-muted-foreground">
              {status === "generating" && !attention && shell?.latestRun ? (
                <>
                  <T>Working</T>
                  <span aria-hidden="true">·</span>
                  <AgentElapsed
                    environmentId={environmentId}
                    agent={{
                      status: "running",
                      startedAt: shell.latestRun.startedAt ?? shell.latestRun.requestedAt,
                      completedAt: null,
                    }}
                  />
                </>
              ) : (
                creationStatus
              )}
            </span>
            {stop && (
              <PanelButton label={gt`Stop`} disabled={busy || pending} onClick={stop}>
                <SquareIcon className="size-2.5 fill-current" />
              </PanelButton>
            )}
            <PanelButton label={gt`Open as a page`} onClick={() => host?.expand()}>
              <ArrowUpRightIcon />
            </PanelButton>
            <PanelButton label={gt`Close`} onClick={close}>
              <XIcon />
            </PanelButton>
          </header>
          {activity}
        </aside>
      )}
    </div>
  );
}

function PanelButton({
  label,
  ...props
}: Pick<ComponentProps<typeof Button>, "children" | "disabled" | "onClick"> & { label: string }) {
  return (
    <SharedTooltipTrigger
      label={label}
      side="bottom"
      render={<Button size="icon-xs" variant="ghost-muted" aria-label={label} {...props} />}
    />
  );
}
