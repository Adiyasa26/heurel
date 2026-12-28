import { scopedThreadKey, scopeThreadRef } from "@heurel/client-runtime/environment";
import { learnDraftStatus } from "@heurel/client-runtime/state/learn";
import { resolvePendingThreadAttention } from "@heurel/client-runtime/state/thread-requests";
import { AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { LearnDraft, LearnGenerationFailureReason } from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { T } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import {
  createContext,
  lazy,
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
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { LearnBindingScene } from "./LearnBindingScene";
import { LearnCreationPause } from "./LearnCreationPause";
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
}

/** Set where the page header names and closes the activity; opens it for a course attempt. */
export const LearnActivityContext = createContext<
  ((target: ThreadId | LearnActivityTarget) => void) | null
>(null);

function CreationFailure({ reason }: { reason: LearnGenerationFailureReason | undefined }) {
  switch (reason) {
    case "timeout":
      return <T>Course creation took too long. Try again with the same plan.</T>;
    case "provider_unavailable":
      return <T>Your tutor is unavailable. Check your tutor connection and try again.</T>;
    case "auth_required":
      return <T>Sign in again in Tutor connections, then try again.</T>;
    case "invalid_course":
      return <T>Some lessons were incomplete. Try creating the course again.</T>;
    default:
      return (
        <T>Check your tutor connection. You can try again with the same plan and course folder.</T>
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
  destination,
  header = true,
  onClose,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  initialThreadRef?: ScopedThreadRef | undefined;
  focusRequest?: "approval" | "user_input" | undefined;
  destination?: LearnDraft["destination"];
  /** Off where the page header already names and closes it. */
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
      {destination && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b bg-card p-3"
        >
          <T>Your course is ready</T>
          <OpenCourse environmentId={environmentId} destination={destination} />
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
  /** Starts again in a new chat with this tutor; a paused chat is closed for it. */
  onChooseTutor: ((tutor: ModelSelection) => void) | null;
  onStop: (() => void) | null;
  onReturn: () => void;
  error: string | null;
}) {
  const navigate = useNavigate();
  const agentFor = useLearnAgent(environmentId);
  const name = learnDraftName(draft);
  const openActivity = use(LearnActivityContext);
  const [activityTarget, setActivityTarget] = useState<LearnActivityTarget | null>(null);
  const lastOpenSourceRef = useRef<"request" | "activity" | null>(null);
  const requestButtonRef = useRef<HTMLButtonElement>(null);
  const activityButtonRef = useRef<HTMLButtonElement>(null);
  const wasLocalActivityOpenRef = useRef(false);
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
  const [confirmStop, setConfirmStop] = useState<string | null>(null);
  const disabled = busy || pending;
  const paused = status === "paused";
  const canStop = (paused || status === "generating") && onStop && attempt;
  const localActivityOpen = activityTarget !== null && attempt !== undefined;

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- restores keyboard focus to the trigger when closing inline creation activity
  useLayoutEffect(() => {
    const wasOpen = wasLocalActivityOpenRef.current;
    wasLocalActivityOpenRef.current = localActivityOpen;
    if (!wasOpen || localActivityOpen) return;
    const preferred =
      lastOpenSourceRef.current === "request"
        ? (requestButtonRef.current ?? activityButtonRef.current)
        : (activityButtonRef.current ?? requestButtonRef.current);
    preferred?.focus();
    lastOpenSourceRef.current = null;
  }, [localActivityOpen]);

  const openCreationActivity = (target: LearnActivityTarget, source: "request" | "activity") => {
    lastOpenSourceRef.current = source;
    if (openActivity) openActivity(target);
    else setActivityTarget(target);
  };

  if (localActivityOpen && attempt)
    return (
      <>
        <h1 className="sr-only">
          <T>Creation activity</T>
        </h1>
        <LearnCreationActivity
          key={
            activityTarget.initialThreadRef
              ? `${activityTarget.threadId}:${scopedThreadKey(activityTarget.initialThreadRef)}`
              : activityTarget.threadId
          }
          environmentId={environmentId}
          threadId={activityTarget.threadId}
          initialThreadRef={activityTarget.initialThreadRef}
          focusRequest={activityTarget.focusRequest}
          destination={status === "ready" ? destination : undefined}
          onClose={() => setActivityTarget(null)}
        />
      </>
    );
  const showRequestAction = Boolean(attempt && attention && canOperate);
  const requestIsOnRoot =
    attention !== null &&
    attempt !== undefined &&
    attention.thread.environmentId === environmentId &&
    attention.thread.threadId === attempt.threadId;
  return (
    <section className="m-auto flex w-full max-w-xl flex-col items-center gap-5 overflow-y-auto scrollbar-gutter-both p-6 text-center">
      <LearnBindingScene
        seed={draft.id}
        bookSeed={destination?.courseUid ?? draft.id}
        title={name}
        total={courseEstimates[draft.brief?.depth ?? "standard"].steps}
        agent={agentFor(draft.modelSelection)}
        status={
          status === "ready" || status === "stopped"
            ? status
            : attention?.kind === "approval"
              ? "approval"
              : attention?.kind === "user_input"
                ? "question"
                : status === "paused"
                  ? "paused"
                  : status === "generating"
                    ? "working"
                    : "failed"
        }
      />
      {name && (
        <p dir="auto" className="max-w-full wrap-anywhere text-sm text-muted-foreground">
          {name}
        </p>
      )}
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
          ) : status === "generating" ? (
            <T>Creating your course</T>
          ) : paused ? (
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
      {(status === "generating" || attention !== null) && (
        <p className="text-sm text-muted-foreground">
          {attention?.kind === "approval" ? (
            <T>Your tutor needs your permission before continuing.</T>
          ) : attention?.kind === "user_input" ? (
            <T>Answer your tutor's question to continue creating your course.</T>
          ) : (
            <T>
              You can leave this page and return to your draft while your tutor prepares the
              lessons.
            </T>
          )}
        </p>
      )}
      {paused &&
        (shell?.runtime?.lastErrorClass === "usage_limit" && shell.runtime.status === "failed" ? (
          <LearnCreationPause
            key={shell.latestRun?.runId}
            shell={shell}
            busy={disabled}
            onPending={setPending}
            onChooseTutor={onChooseTutor}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            <T>Your course plan is saved.</T>
          </p>
        ))}
      {(status === "failed" || status === "interrupted") && (
        <>
          <p className="text-sm text-muted-foreground">
            <CreationFailure reason={attempt?.failureReason} />
          </p>
          {attempt?.message && (
            <details className="max-w-full text-left text-xs text-muted-foreground">
              <summary className="cursor-pointer">
                <T>Technical details</T>
              </summary>
              <p className="mt-2 wrap-anywhere">{attempt.message}</p>
            </details>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        {status === "ready" && destination && (
          <OpenCourse environmentId={environmentId} destination={destination} />
        )}
        {draft.phase === "drafting" && !paused && (
          <Button disabled={disabled || !onRetry} onClick={() => onRetry?.()}>
            <T>Try again</T>
          </Button>
        )}
        {showRequestAction && attempt && attention && (
          <Button
            ref={requestButtonRef}
            data-learn-generation-primary-action="true"
            variant="default"
            onClick={() =>
              openCreationActivity(
                {
                  threadId: attempt.threadId,
                  initialThreadRef: attention.thread,
                  focusRequest: attention.kind,
                },
                "request",
              )
            }
          >
            {attention.kind === "approval" ? <T>Review request</T> : <T>Answer question</T>}
          </Button>
        )}
        {attempt &&
          (shell || attempt.outcome !== "launch-failed") &&
          !(showRequestAction && requestIsOnRoot) && (
            <Button
              ref={activityButtonRef}
              data-learn-generation-primary-action={showRequestAction ? undefined : "true"}
              variant={status === "generating" && !showRequestAction ? "default" : "outline"}
              onClick={() => openCreationActivity({ threadId: attempt.threadId }, "activity")}
            >
              <T>View creation activity</T>
            </Button>
          )}
        {canStop && (
          <Button
            variant="ghost"
            disabled={disabled}
            onClick={() => setConfirmStop(canStop.attemptId)}
          >
            <T>Stop creation</T>
          </Button>
        )}
        {!paused && (
          <Button variant="ghost" onClick={onReturn}>
            <T>Return to draft</T>
          </Button>
        )}
        <Button
          variant="ghost"
          onClick={() => void navigate({ to: "/learn", search: { env: environmentId } })}
        >
          <T>Back to Library</T>
        </Button>
      </div>
      {canStop && confirmStop === canStop.attemptId && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setConfirmStop(null);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <T>Stop creation?</T>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>
                  Your plan is kept. Lessons that are already written are used when you try again.
                </T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button variant="outline" onClick={() => setConfirmStop(null)}>
                <T>Cancel</T>
              </Button>
              <Button
                disabled={disabled}
                onClick={() => {
                  setConfirmStop(null);
                  onStop();
                }}
              >
                <T>Stop creation</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </section>
  );
}
