import { AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnDraft, LearnGenerationAttempt } from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { EnvironmentThreadShell } from "@heurel/client-runtime/state/shell";
import { learnDraftStatus } from "@heurel/client-runtime/state/learn";
import { T, useGT } from "gt-react";
import { ArrowUpRightIcon, ChevronDownIcon, SquareIcon } from "lucide-react";
import { type ReactNode, type Ref, useState } from "react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { LearnCreationLimit } from "./LearnCreationLimit";
import { learnDraftName } from "./learnLibrary.logic";
import { useLearnAgent } from "./useLearnAgent";

/** One line for one course: asked for in an empty library, then followed while it is made. */
export const LEARN_LINE_CLASS =
  "flex min-h-12 items-center gap-2.5 rounded-md border border-input/45 bg-(--surface-raised) py-1.5 ps-4 pe-2 text-sm shadow-xs surface-grain @max-[32rem]/creation:gap-1";

export type LearnCreationAttention = "approval" | "user_input" | null;

/** A tutor that never began reports the same reason as one whose connection broke while it wrote. */
export const lostTutorConnection = (attempt: LearnGenerationAttempt | undefined) =>
  attempt?.failureReason === "provider_unavailable" && attempt.outcome === "failed";

function FailedStatus({ attempt }: { attempt: LearnGenerationAttempt | undefined }) {
  if (lostTutorConnection(attempt)) return <T>Connection lost</T>;
  switch (attempt?.failureReason) {
    case "timeout":
      return <T>Took too long</T>;
    case "provider_unavailable":
      return <T>Tutor unavailable</T>;
    case "auth_required":
      return <T>Signed out</T>;
    case "invalid_course":
      return <T>Lessons incomplete</T>;
    default:
      return <T>Not finished</T>;
  }
}

/** In a few words, how the creation of a course is doing. */
export function LearnCreationStatus({
  draft,
  attention,
  isLimited,
  busy,
}: {
  draft: LearnDraft;
  attention: LearnCreationAttention;
  isLimited: boolean;
  busy: boolean;
}) {
  if (attention === "approval") return <T>Waiting for your permission</T>;
  if (attention === "user_input") return <T>Waiting for your answer</T>;
  switch (learnDraftStatus(draft)) {
    case "generating":
      return <T>Writing the lessons</T>;
    case "ready":
      return <T>Ready to learn</T>;
    case "paused":
      return isLimited ? <T>Paused at a usage limit</T> : <T>Paused</T>;
    case "stopped":
      // An old tutor can take a while to stop before the next one starts.
      return busy ? <T>Starting…</T> : <T>Stopped</T>;
    default:
      return busy ? <T>Starting…</T> : <FailedStatus attempt={draft.lastAttempt} />;
  }
}

/** The course that is being made on one line: how it is doing, who writes it, and what to do. */
export function LearnCreationLine({
  environmentId,
  draft,
  shell,
  status,
  attention,
  isLimited,
  busy,
  error,
  primary,
  onRetry,
  onChooseTutor,
  onStop,
  onPending,
  activity,
}: {
  environmentId: EnvironmentId;
  draft: LearnDraft;
  shell: EnvironmentThreadShell | null;
  status: ReactNode;
  attention: LearnCreationAttention;
  /** The chat waits for the tutor's usage limit to reset. */
  isLimited: boolean;
  busy: boolean;
  error: string | null;
  /** Answers the tutor, in place of Stop and Activity, or opens the ready course. */
  primary?: ReactNode;
  onRetry: (() => void) | null;
  onChooseTutor: ((tutor: ModelSelection) => void) | null;
  onStop: (() => void) | null;
  onPending: (pending: boolean) => void;
  /** Absent where the activity is already the page. */
  activity?:
    | {
        readonly isOpen: boolean;
        readonly onToggle: () => void;
        readonly ref: Ref<HTMLButtonElement>;
      }
    | undefined;
}) {
  const gt = useGT();
  const agentFor = useLearnAgent(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [next, setNext] = useState<ModelSelection | null>(null);
  const draftStatus = learnDraftStatus(draft);
  const selection = draft.modelSelection ?? shell?.modelSelection;
  const agent = agentFor(selection);
  const nextTutor = next && (agentFor(next)?.label ?? next.model);
  const isWriting = draftStatus === "generating";
  const title = learnDraftName(draft) ?? gt`Your course`;
  return (
    <div className="@container/creation w-full max-w-160 text-start">
      {error && (
        <p role="alert" className="mb-3 text-center text-sm text-destructive">
          {error}
        </p>
      )}
      {isLimited && shell && (
        <LearnCreationLimit
          key={shell.latestRun?.runId}
          shell={shell}
          tutor={agent?.label}
          busy={busy}
          onPending={onPending}
        />
      )}
      <div role="group" aria-label={gt`Course creation`} className={LEARN_LINE_CLASS}>
        <div className="flex min-w-0 flex-1 items-baseline gap-2.5 @max-[32rem]/creation:flex-col @max-[32rem]/creation:gap-0">
          <span dir="auto" className="min-w-0 max-w-full truncate font-medium">
            {title}
          </span>
          <span className="min-w-0 max-w-full shrink-[0.3] truncate text-xs text-muted-foreground">
            {status}
          </span>
        </div>
        {selection && draftStatus !== "ready" && (
          <div className="flex min-w-0 shrink-0 @max-[32rem]/creation:[&_[data-chat-provider-model-picker-label]]:hidden">
            {onChooseTutor && canOperate ? (
              <ProviderModelPicker
                environmentId={environmentId}
                activeInstanceId={selection.instanceId}
                model={selection.model}
                lockedProvider={null}
                instanceEntries={providerInstanceEntriesFor(
                  providers,
                  settings,
                  shell?.projectId ?? draft.destination?.projectId ?? null,
                )}
                modelOptionsByInstance={getCustomModelOptionsByInstance(settings, providers)}
                popupAlign="end"
                triggerSuffix={<ChevronDownIcon aria-hidden="true" className="size-3 shrink-0" />}
                disabled={busy}
                onInstanceModelChange={(instanceId, model) => {
                  if (instanceId !== selection.instanceId || model !== selection.model)
                    setNext({ instanceId, model });
                }}
              />
            ) : (
              agent && (
                <span className="flex min-w-0 items-center gap-1.5 px-2 font-medium">
                  {agent.icon}
                  <span className="truncate @max-[32rem]/creation:sr-only">{agent.label}</span>
                </span>
              )
            )}
          </div>
        )}
        {primary}
        {!(attention && primary) && (
          <>
            {onStop ? (
              <Button size="sm" variant="ghost-destructive" disabled={busy} onClick={onStop}>
                <SquareIcon aria-hidden="true" className="size-2.5 fill-current" />
                <T>Stop</T>
              </Button>
            ) : draft.phase === "drafting" && draftStatus !== "paused" ? (
              <Button size="sm" disabled={busy || !onRetry} onClick={() => onRetry?.()}>
                {draftStatus === "stopped" ? <T>Resume</T> : <T>Try again</T>}
              </Button>
            ) : null}
            {activity && (
              <Button
                ref={activity.ref}
                size="sm"
                variant="ghost-muted"
                aria-pressed={activity.isOpen}
                onClick={activity.onToggle}
              >
                <T>Activity</T>
                <ArrowUpRightIcon aria-hidden="true" />
              </Button>
            )}
          </>
        )}
      </div>
      {next && draftStatus !== "ready" && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setNext(null);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {isWriting && agent
                  ? gt`Stop ${{ current: agent.label }} and continue with ${{ next: nextTutor }}?`
                  : gt`Continue with ${{ next: nextTutor }}?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {gt`${{ next: nextTutor }} starts in a new chat. Your plan and the finished lessons are kept.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button variant="outline" onClick={() => setNext(null)}>
                <T>Cancel</T>
              </Button>
              <Button
                disabled={busy || !onChooseTutor}
                onClick={() => {
                  setNext(null);
                  onChooseTutor?.(next);
                }}
              >
                {isWriting ? <T>Stop and continue</T> : <T>Continue</T>}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </div>
  );
}
