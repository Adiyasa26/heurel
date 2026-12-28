import type { EnvironmentId, RuntimeRequestId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ScopedThreadRef } from "@heurel/contracts/environment";
import { T, useGT, useMessages } from "gt-react";
import { type FormEvent, type KeyboardEvent } from "react";
import { type PendingUserInput } from "../../session-logic";
import { Textarea } from "../ui/textarea";
import { ComposerBanner } from "./ComposerBanner";
import { ComposerPendingUserInputPanel } from "./ComposerPendingUserInputPanel";
import {
  isPendingUserInputActionDisabled,
  pendingUserInputAnswerPlaceholder,
  PendingUserInputStepControls,
  type PendingActionState,
} from "./ComposerPrimaryActions";
import { usePendingUserInputDraft } from "./usePendingThreadRequests";

/**
 * Compact answer-only bar for read-only activity views: shows the open question panel,
 * Back / Next / Submit controls, and a custom-answer field when the question allows one.
 */
export function AnswersOnlyUserInputBar({
  environmentId,
  activeThreadId,
  routeThreadRef,
  cwd,
  pendingUserInputs,
  activePendingIsResponding,
  respondingRequestIds,
  canRespondToPendingRequests,
  isEnvironmentUnavailable,
  onSelectOption,
  onChangeCustomAnswer,
  onAdvance,
  onPrevious,
  onDismiss,
}: {
  readonly environmentId: EnvironmentId;
  readonly activeThreadId: ThreadId | null;
  readonly routeThreadRef: ScopedThreadRef;
  readonly cwd: string | undefined;
  readonly pendingUserInputs: PendingUserInput[];
  readonly activePendingIsResponding: boolean;
  readonly respondingRequestIds: RuntimeRequestId[];
  readonly canRespondToPendingRequests: boolean;
  readonly isEnvironmentUnavailable: boolean;
  readonly onSelectOption: (questionId: string, optionValue: string) => boolean;
  readonly onChangeCustomAnswer: (questionId: string, value: string) => void;
  readonly onAdvance: () => void;
  readonly onPrevious: () => void;
  readonly onDismiss: (requestId: RuntimeRequestId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const activePendingUserInput = pendingUserInputs[0] ?? null;
  const {
    activePendingDraftAnswers,
    activePendingQuestionIndex,
    activePendingProgress,
    activePendingResolvedAnswers,
  } = usePendingUserInputDraft({
    environmentId,
    activeThreadId,
    activePendingUserInput,
    supportsQuestionAttachments: false,
  });

  if (!activePendingUserInput || !activePendingProgress?.activeQuestion) return null;

  const { activeQuestion } = activePendingProgress;
  const allowsCustomAnswer = activeQuestion.allowCustomAnswer !== false;
  const notResumable = activePendingUserInput.responseCapability === "not_resumable";
  // Nothing can be sent once the provider is gone, but Previous and Dismiss still work.
  const canRespond = canRespondToPendingRequests && !notResumable;
  const inputDisabled = !canRespond || isEnvironmentUnavailable || activePendingIsResponding;
  const pendingAction: PendingActionState = {
    questionIndex: activePendingProgress.questionIndex,
    isLastQuestion: activePendingProgress.isLastQuestion,
    canAdvance: activePendingProgress.canAdvance,
    isResponding: activePendingIsResponding,
    isComplete: Boolean(activePendingResolvedAnswers),
  };
  const submitDisabled = isPendingUserInputActionDisabled({
    canRespond,
    isEnvironmentUnavailable,
    pendingAction,
  });
  const placeholder = pendingUserInputAnswerPlaceholder(activeQuestion, messages);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!submitDisabled) onAdvance();
  };

  const handleTextareaKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    event.preventDefault();
    if (!submitDisabled) onAdvance();
  };

  return (
    <form
      data-answers-only-user-input-bar="true"
      aria-label={gt`Answer tutor question`}
      onSubmit={handleSubmit}
      className="flex flex-col"
    >
      <ComposerBanner.Root variant="info">
        <ComposerPendingUserInputPanel
          pendingUserInputs={pendingUserInputs}
          cwd={cwd}
          threadRef={routeThreadRef}
          disabled={!canRespondToPendingRequests || isEnvironmentUnavailable}
          respondingRequestIds={
            activePendingIsResponding
              ? [...respondingRequestIds, activePendingUserInput.requestId]
              : respondingRequestIds
          }
          answers={activePendingDraftAnswers}
          questionIndex={activePendingQuestionIndex}
          onToggleOption={onSelectOption}
          onAdvance={onAdvance}
          onDismiss={onDismiss}
        />
      </ComposerBanner.Root>
      {notResumable ? (
        <p className="px-4 pt-2 text-xs text-warning-foreground">
          <T>Provider process is gone. Interrupt or restart the run to respond.</T>
        </p>
      ) : null}
      <div className="flex flex-wrap items-end gap-2 border-t border-border/60 bg-card px-3 py-2.5">
        {allowsCustomAnswer ? (
          <div className="min-w-0 flex-1">
            <Textarea
              size="sm"
              rows={1}
              aria-label={activeQuestion.options.length === 0 ? gt`Your answer` : gt`Custom answer`}
              placeholder={placeholder}
              value={activePendingProgress.customAnswer}
              disabled={inputDisabled}
              onChange={(event) =>
                onChangeCustomAnswer(activeQuestion.id, event.currentTarget.value)
              }
              onKeyDown={handleTextareaKeyDown}
            />
          </div>
        ) : (
          <p className="min-w-0 flex-1 self-center text-xs text-muted-foreground">{placeholder}</p>
        )}
        <PendingUserInputStepControls
          canRespond={canRespond}
          pendingAction={pendingAction}
          isEnvironmentUnavailable={isEnvironmentUnavailable}
          onPreviousPendingQuestion={onPrevious}
        />
      </div>
    </form>
  );
}
