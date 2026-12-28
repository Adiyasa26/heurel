import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { learnDraftStatus } from "@heurel/client-runtime/state/learn";
import type { EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { LearnDraft, LearnGenerationFailureReason } from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { T } from "gt-react";
import { createContext, lazy, Suspense, use, useState } from "react";
import { Spinner } from "../ui/spinner";
import { useQuietThreadShell } from "~/state/entities";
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

/** Set where the page header names and closes the activity; opens it for a course attempt. */
export const LearnActivityContext = createContext<((threadId: ThreadId) => void) | null>(null);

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

export function LearnCreationActivity({
  environmentId,
  threadId,
  destination,
  header = true,
  onClose,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  destination?: LearnDraft["destination"];
  /** Off where the page header already names and closes it. */
  header?: boolean;
  onClose: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header && (
        <header className="flex items-center justify-between border-b px-3 py-2 text-sm">
          <T>Creation activity</T>
          <Button size="sm" variant="ghost" onClick={onClose}>
            <T>Close</T>
          </Button>
        </header>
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
          readOnly
          threadRef={scopeThreadRef(environmentId, threadId)}
          embeddedHost={{ hostRef: null }}
          onPickAnother={onClose}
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
  const [activity, setActivity] = useState(false);
  const attempt = draft.lastAttempt;
  const threadRef = attempt ? scopeThreadRef(environmentId, attempt.threadId) : null;
  const shell = useQuietThreadShell(threadRef);
  const destination = draft.destination;
  const status = learnDraftStatus(draft);
  useOpenThreadFamily(status === "ready" ? null : threadRef, shell === null);
  const [pending, setPending] = useState(false);
  const [confirmStop, setConfirmStop] = useState<string | null>(null);
  const disabled = busy || pending;
  const paused = status === "paused";
  const canStop = (paused || status === "generating") && onStop && attempt;
  if (activity && attempt)
    return (
      <>
        <h1 className="sr-only">
          <T>Creation activity</T>
        </h1>
        <LearnCreationActivity
          environmentId={environmentId}
          threadId={attempt.threadId}
          destination={status === "ready" ? destination : undefined}
          onClose={() => setActivity(false)}
        />
      </>
    );
  return (
    <section className="m-auto flex w-full max-w-xl flex-col items-center gap-5 overflow-y-auto scrollbar-gutter-both p-6 text-center">
      <LearnBindingScene
        seed={draft.id}
        bookSeed={destination?.courseUid ?? draft.id}
        title={name}
        total={courseEstimates[draft.brief?.depth ?? "standard"].steps}
        agent={agentFor(draft.modelSelection)}
        status={
          status === "ready" || status === "paused" || status === "stopped"
            ? status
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
      {status === "generating" && (
        <p className="text-sm text-muted-foreground">
          <T>
            You can leave this page and return to your draft while your tutor prepares the lessons.
          </T>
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
        {attempt && (shell || attempt.outcome !== "launch-failed") && (
          <Button
            variant={status === "generating" ? "default" : "outline"}
            onClick={() => (openActivity ? openActivity(attempt.threadId) : setActivity(true))}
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
