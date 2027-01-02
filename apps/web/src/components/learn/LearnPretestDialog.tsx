import { LEARN_PRETEST_MAX_SELECTIONS } from "@heurel/contracts/learn";
import type {
  LearnGetUnlockCheckInput,
  LearnGetUnlockCheckResult,
  LearnTreeSnapshot,
  LearnPretestAnswer,
  LearnPretestQuestion,
  LearnSubmitPretestResult,
} from "@heurel/contracts/learn";
import { part, plural, T, useGT, Var } from "gt-react";
import { CheckCircle2Icon } from "lucide-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Spinner } from "~/components/ui/spinner";
import { cn } from "~/lib/utils";
import type { LearnStudioRpcClient } from "~/rpc/learn";

import { LearnDataFigureView } from "./LearnDataFigure";

export interface LearnPretestDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly workspaceRoot: string;
  readonly courseId: string;
  readonly resultsKey?: string | undefined;
  readonly client: Pick<LearnStudioRpcClient, "getPretest" | "submitPretest">;
  readonly canSubmit: boolean;
  readonly onCompleted: (result: LearnSubmitPretestResult) => void;
}

interface UnlockCheckProps {
  readonly input: LearnGetUnlockCheckInput;
  readonly commands: Pick<LearnStudioRpcClient, "getUnlockCheck" | "unlockByCheck">;
  readonly onUnlocked: (tree: LearnTreeSnapshot) => void;
}

export function LearnUnlockCheck({ input, commands, onUnlocked }: UnlockCheckProps) {
  const [open, setOpen] = useState(false);
  const mounted = useRef(false);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- ignore late unlock responses after leaving this lesson or progress record
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button onClick={() => setOpen(true)}>
        <T>Check now to unlock</T>
      </Button>
      <DialogPopup className="max-h-[min(44rem,calc(100dvh-4rem))] max-w-2xl">
        {open ? (
          <LearnPretestDialogBody
            input={input}
            commands={commands}
            onUnlocked={(tree) => {
              if (mounted.current) onUnlocked(tree);
            }}
            onOpenChange={setOpen}
            canSubmit
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

const questionKey = (question: Pick<LearnPretestQuestion, "nodeSlug" | "questionId">) =>
  `${question.nodeSlug}\0${question.questionId}`;

function LearnPretestDialogBody(
  props:
    | (Omit<LearnPretestDialogProps, "open" | "client"> & {
        readonly commands: LearnPretestDialogProps["client"];
      })
    | (UnlockCheckProps & Pick<LearnPretestDialogProps, "onOpenChange" | "canSubmit">),
) {
  const { onOpenChange, canSubmit } = props;
  const unlocking = "input" in props;
  const gt = useGT();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pretest, setPretest] = useState<LearnGetUnlockCheckResult | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<LearnSubmitPretestResult | null>(null);

  const fetchPretest = useEffectEvent(() =>
    unlocking
      ? props.commands.getUnlockCheck(props.input)
      : props.commands.getPretest({ workspaceRoot: props.workspaceRoot, courseId: props.courseId }),
  );

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- loads fresh redacted pretest questions from the server while the dialog is mounted
  useEffect(() => {
    let active = true;
    void fetchPretest().then((response) => {
      if (!active) return;
      setLoading(false);
      if (!response.ok) {
        setLoadError(response.message);
        return;
      }
      setLoadError(null);
      setPretest(response.data);
    });
    return () => {
      active = false;
    };
  }, []);

  const questions = pretest?.questions ?? [];
  const handleSubmit = async (answers: ReadonlyArray<LearnPretestAnswer>) => {
    if (submitting || !canSubmit || !pretest || questions.length === 0) return;
    setSubmitting(true);
    setSubmitError(null);
    if (unlocking) {
      const response = await props.commands.unlockByCheck({
        ...props.input,
        sampleRevision: pretest.sampleRevision,
        answers,
        unassisted: true,
      });
      setSubmitting(false);
      if (!response.ok) {
        setSubmitError(response.message);
        return;
      }
      onOpenChange(false);
      props.onUnlocked(response.data);
      return;
    }
    const { workspaceRoot, courseId, resultsKey, commands, onCompleted } = props;
    const response = await commands.submitPretest({
      workspaceRoot,
      courseId,
      resultsKey,
      sampleRevision: pretest.sampleRevision,
      answers,
    });
    setSubmitting(false);
    if (!response.ok) {
      setSubmitError(response.message);
      return;
    }
    setResult(response.data);
    onCompleted(response.data);
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {unlocking ? <T>Check now to unlock</T> : <T>Check what I know</T>}
        </DialogTitle>
        <DialogDescription>
          {unlocking ? (
            <T>Score at least 90% without help to unlock this lesson.</T>
          ) : (
            <T>Hands-on exercises still need a real check.</T>
          )}
        </DialogDescription>
      </DialogHeader>

      {pretest && questions.length > 0 && !result ? (
        <LearnCheckQuestions
          questions={questions}
          canSubmit={canSubmit}
          submitting={submitting}
          submitError={submitError}
          onEdit={() => setSubmitError(null)}
          onSubmit={handleSubmit}
        />
      ) : (
        <>
          <DialogPanel>
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                <Spinner size="sm" />
                <span>{unlocking ? <T>Loading questions...</T> : <T>Loading pretest...</T>}</span>
              </div>
            ) : loadError !== null ? (
              <div role="alert" className="text-sm text-destructive">
                {loadError}
              </div>
            ) : result !== null ? (
              <div data-testid="learn-pretest-summary" className="space-y-3 py-2">
                <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 p-4">
                  <CheckCircle2Icon
                    aria-hidden="true"
                    className="mt-0.5 size-5 shrink-0 text-success"
                  />
                  <div className="min-w-0 space-y-1.5">
                    <p className="text-sm font-medium text-foreground">
                      {gt`Skipped ${plural(
                        { skipped: result.testedOutSlugs.length },
                        {
                          "=1": "1 concept lesson",
                          other: part`${{ skipped: result.testedOutSlugs.length }} concept lessons`,
                        },
                      )}. ${plural(
                        { handsOn: result.handsOnSlugs.length },
                        {
                          "=1": "1 hands-on exercise stays open for real practice",
                          other: part`${{ handsOn: result.handsOnSlugs.length }} hands-on exercises stay open for real practice`,
                        },
                      )}.`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <T>
                        Answered <Var>{result.correctCount}</Var> of <Var>{result.totalCount}</Var>{" "}
                        questions correctly. You can still open and practice any skipped lesson
                        anytime.
                      </T>
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <p className="py-4 text-sm text-muted-foreground">
                <T>No pretest questions are available for this course.</T>
              </p>
            )}
          </DialogPanel>

          <DialogFooter>
            {result !== null ? (
              <Button data-testid="learn-pretest-back-to-map" onClick={() => onOpenChange(false)}>
                <T>Back to map</T>
              </Button>
            ) : (
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                <T>Close</T>
              </Button>
            )}
          </DialogFooter>
        </>
      )}
    </>
  );
}

export function LearnCheckQuestions({
  questions,
  submitting,
  canSubmit = true,
  submitError = null,
  onEdit,
  onSubmit,
}: {
  readonly questions: ReadonlyArray<LearnPretestQuestion>;
  readonly submitting: boolean;
  readonly canSubmit?: boolean;
  readonly submitError?: string | null;
  readonly onEdit?: () => void;
  readonly onSubmit: (answers: ReadonlyArray<LearnPretestAnswer>) => void;
}) {
  const gt = useGT();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selections, setSelections] = useState<Readonly<Record<string, ReadonlyArray<number>>>>({});
  const question = questions[currentIndex];
  const currentKey = question ? questionKey(question) : "";
  const currentSelection = question ? (selections[currentKey] ?? []) : [];

  const toggleSingleChoice = (index: number) => {
    if (!question) return;
    setSelections((prev) => ({ ...prev, [currentKey]: [index] }));
    onEdit?.();
  };

  const toggleMultiChoice = (index: number) => {
    if (!question) return;
    setSelections((prev) => {
      const existing = prev[currentKey] ?? [];
      const next = existing.includes(index)
        ? existing.filter((value) => value !== index)
        : [...existing, index].toSorted((a, b) => a - b);
      return { ...prev, [currentKey]: next };
    });
    onEdit?.();
  };

  const handleSubmit = () => {
    const answers: ReadonlyArray<LearnPretestAnswer> = questions.map((entry) => ({
      nodeSlug: entry.nodeSlug,
      questionId: entry.questionId,
      selectedIndices: selections[questionKey(entry)] ?? [],
    }));
    onSubmit(answers);
  };
  if (!question) return null;
  return (
    <>
      <DialogPanel>
        <div data-testid="learn-pretest-question" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span
              aria-live="polite"
              data-testid="learn-pretest-progress"
              className="font-medium text-foreground"
            >
              {gt`Question ${{ current: currentIndex + 1 }} of ${{ total: questions.length }}`}
            </span>
            <span className="truncate">{question.nodeTitle}</span>
          </div>

          {question.figure !== undefined ? (
            <LearnDataFigureView
              key={`${question.nodeSlug}:${question.questionId}:${question.figure.id}`}
              spec={question.figure}
            />
          ) : null}

          <fieldset className="min-w-0 space-y-2.5 wrap-anywhere">
            <legend className="text-sm leading-relaxed font-medium text-foreground">
              {question.prompt}
            </legend>
            {question.kind === "multi-choice" ? (
              <p className="text-xs text-muted-foreground">
                <T>Select all that apply.</T>
              </p>
            ) : null}
            <div className="space-y-2 pt-1">
              {(() => {
                const seenOptions = new Map<string, number>();
                return question.options.map((option, optionIndex) => {
                  const occurrence = (seenOptions.get(option) ?? 0) + 1;
                  seenOptions.set(option, occurrence);
                  const checked = currentSelection.includes(optionIndex);
                  const inputId = `learn-pretest-opt-${currentIndex}-${optionIndex}`;
                  return (
                    <label
                      key={`${currentKey}:${option}:${occurrence}`}
                      htmlFor={inputId}
                      className={cn(
                        "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors",
                        checked
                          ? "border-primary bg-primary/5 text-foreground"
                          : "border-border bg-card/50 text-foreground hover:bg-muted/40",
                      )}
                    >
                      <input
                        id={inputId}
                        type={question.kind === "multi-choice" ? "checkbox" : "radio"}
                        name={
                          question.kind === "single-choice" ? `pretest-${currentIndex}` : undefined
                        }
                        disabled={
                          !checked && currentSelection.length >= LEARN_PRETEST_MAX_SELECTIONS
                        }
                        checked={checked}
                        onChange={() =>
                          question.kind === "multi-choice"
                            ? toggleMultiChoice(optionIndex)
                            : toggleSingleChoice(optionIndex)
                        }
                        className="mt-0.5 shrink-0"
                      />
                      <span className="min-w-0 leading-snug wrap-anywhere">{option}</span>
                    </label>
                  );
                });
              })()}
            </div>
          </fieldset>

          {submitError !== null ? (
            <div role="alert" className="text-xs text-destructive">
              {submitError}
            </div>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        <div className="flex w-full flex-wrap items-center justify-between gap-2 [&>button]:max-w-full">
          <Button
            variant="outline"
            disabled={currentIndex === 0 || submitting}
            onClick={() => setCurrentIndex((index) => Math.max(0, index - 1))}
          >
            <T>Back</T>
          </Button>
          {currentIndex < questions.length - 1 ? (
            <Button
              data-testid="learn-pretest-next"
              disabled={submitting}
              onClick={() => setCurrentIndex((index) => Math.min(questions.length - 1, index + 1))}
            >
              <T>Next</T>
            </Button>
          ) : (
            <Button
              size="multiline"
              data-testid="learn-pretest-submit"
              disabled={submitting || !canSubmit}
              onClick={handleSubmit}
            >
              {submitting ? <T>Checking...</T> : <T>Finish and check</T>}
            </Button>
          )}
        </div>
      </DialogFooter>
    </>
  );
}

export function LearnPretestDialog({
  open,
  onOpenChange,
  workspaceRoot,
  courseId,
  resultsKey,
  client,
  canSubmit,
  onCompleted,
}: LearnPretestDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup
        data-testid="learn-pretest-dialog"
        className="max-h-[min(44rem,calc(100dvh-4rem))] max-w-2xl"
      >
        {open ? (
          <LearnPretestDialogBody
            key={`${workspaceRoot}:${courseId}:${resultsKey ?? ""}`}
            onOpenChange={onOpenChange}
            workspaceRoot={workspaceRoot}
            courseId={courseId}
            resultsKey={resultsKey}
            commands={client}
            canSubmit={canSubmit}
            onCompleted={onCompleted}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
