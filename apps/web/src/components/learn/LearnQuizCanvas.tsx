import type { EnvironmentId } from "@t3tools/contracts";
import {
  LEARN_MASTERY_QUIZ_THRESHOLD,
  type LearnCheckCriterion,
  type LearnQuizQuestion,
  type LearnQuizSpec,
} from "@t3tools/contracts/learn";
import { T, useGT, Var } from "gt-react";
import {
  CircleCheckIcon,
  CircleHelpIcon,
  CircleXIcon,
  EyeIcon,
  FastForwardIcon,
  RotateCcwIcon,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";

const DEFAULT_PASS_THRESHOLD = 0.8;
const CRITERION_LABEL_LIMIT = 200;
const CRITERION_DETAIL_LIMIT = 1_000;

export interface LearnQuizResult {
  readonly passed: boolean;
  readonly score: number;
  readonly total: number;
  readonly criteria: ReadonlyArray<LearnCheckCriterion>;
  readonly misconceptionTag: string | undefined;
  readonly summary: string;
}

interface QuizResponse {
  readonly picked: ReadonlyArray<number>;
  readonly text: string;
  readonly revealed: boolean;
  /** The learner's own verdict on a short answer, once they compare it with the sample. */
  readonly selfGrade: boolean | null;
}

const EMPTY_RESPONSE: QuizResponse = { picked: [], text: "", revealed: false, selfGrade: null };

const clip = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

function isAnswered(question: LearnQuizQuestion, response: QuizResponse): boolean {
  return question.kind === "short-answer"
    ? response.selfGrade !== null
    : response.picked.length > 0;
}

/** A choice question without an answer key cannot be wrong; a short answer is the learner's call. */
function isCorrect(question: LearnQuizQuestion, response: QuizResponse): boolean {
  if (question.kind === "short-answer") return response.selfGrade === true;
  const expected = question.correctIndices;
  if (expected === undefined) return true;
  const picked = new Set(response.picked);
  return picked.size === expected.length && expected.every((index) => picked.has(index));
}

/** The authored pass mark, never below `minThreshold` so the client and server gates agree. */
function resolvePassThreshold(quiz: LearnQuizSpec, minThreshold = 0): number {
  const threshold = quiz.passThreshold;
  const authored =
    threshold !== undefined && threshold > 0 && threshold <= 1 ? threshold : DEFAULT_PASS_THRESHOLD;
  return Math.max(authored, minThreshold);
}

function gradeLearnQuiz(
  quiz: LearnQuizSpec,
  responses: Readonly<Record<string, QuizResponse>>,
  minThreshold = 0,
): LearnQuizResult {
  const graded = quiz.questions.map((question) => ({
    question,
    correct: isCorrect(question, responses[question.id] ?? EMPTY_RESPONSE),
  }));
  const total = graded.length;
  const correctCount = graded.filter((entry) => entry.correct).length;
  const score = total === 0 ? 0 : correctCount / total;
  const threshold = resolvePassThreshold(quiz, minThreshold);
  const passed = score >= threshold;
  return {
    passed,
    score,
    total,
    criteria: graded.map(({ question, correct }) => ({
      label: clip(question.prompt, CRITERION_LABEL_LIMIT),
      passed: correct,
      ...(correct ? {} : { detail: clip(question.explanation, CRITERION_DETAIL_LIMIT) }),
    })),
    misconceptionTag: graded.find((entry) => !entry.correct)?.question.misconceptionTag,
    // oxlint-disable-next-line t3code/no-untranslated-copy -- recorded as the node's check output, which the Tutor reads in English
    summary: `Quiz: ${correctCount}/${total} correct (${Math.round(score * 100)}%), pass mark ${Math.round(threshold * 100)}%.`,
  };
}

export interface LearnQuizClusterTestOut {
  readonly clusterTitle: string;
  readonly eligibleCount: number;
  readonly excludedProcedureCount: number;
  /** Design nodes need an explain-back, so a quiz never tests them out either. */
  readonly excludedDesignCount: number;
  readonly canTestOut: boolean;
  readonly unassisted: boolean;
  readonly busy?: boolean;
  readonly onTestOut: (score: number) => void;
}

export interface LearnQuizCanvasProps {
  readonly quiz: LearnQuizSpec;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
  readonly submitting?: boolean;
  /** Floor under the authored pass mark (`0.9` for `memory` nodes, matching the server gate). */
  readonly minPassThreshold?: number | undefined;
  /** Optional cluster diagnostic test-out action when the score reaches 90% unassisted. */
  readonly clusterTestOut?: LearnQuizClusterTestOut | undefined;
  /** Records the graded attempt as the node's check; without it the quiz is practice only. */
  readonly onSubmitQuizResult?: ((result: LearnQuizResult) => void) | undefined;
}

/** Grades a node's `quiz:` block in the client and reports the attempt as its check. */
export function LearnQuizCanvas({
  quiz,
  cwd,
  environmentId,
  submitting = false,
  minPassThreshold = 0,
  clusterTestOut,
  onSubmitQuizResult,
}: LearnQuizCanvasProps) {
  const gt = useGT();
  const [responses, setResponses] = useState<Readonly<Record<string, QuizResponse>>>({});
  const [result, setResult] = useState<LearnQuizResult | null>(null);

  const responseOf = (id: string) => responses[id] ?? EMPTY_RESPONSE;
  const update = (id: string, patch: Partial<QuizResponse>) =>
    setResponses((current) => ({
      ...current,
      [id]: { ...(current[id] ?? EMPTY_RESPONSE), ...patch },
    }));
  const answeredCount = quiz.questions.filter((question) =>
    isAnswered(question, responseOf(question.id)),
  ).length;
  const total = quiz.questions.length;
  const graded = result !== null;

  const checkAnswers = () => {
    const next = gradeLearnQuiz(quiz, responses, minPassThreshold);
    setResult(next);
    onSubmitQuizResult?.(next);
  };

  const reset = () => {
    setResponses({});
    setResult(null);
  };

  const qualifiesForClusterTestOut =
    result !== null &&
    clusterTestOut !== undefined &&
    clusterTestOut.unassisted &&
    clusterTestOut.eligibleCount > 0 &&
    result.score >= LEARN_MASTERY_QUIZ_THRESHOLD;

  return (
    <section
      aria-label={gt("Quiz")}
      data-testid="learn-quiz"
      className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card/60 p-4"
    >
      <header className="flex items-center gap-2">
        <CircleHelpIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 text-sm font-semibold text-foreground">
          <T>Check your understanding</T>
        </h2>
        <span
          data-testid="learn-quiz-progress"
          className="text-xs text-muted-foreground tabular-nums"
        >
          {gt("{answered} of {total} answered", { answered: answeredCount, total })}
        </span>
      </header>

      <ol className="flex flex-col gap-4">
        {quiz.questions.map((question, index) => (
          <QuizQuestion
            key={question.id}
            question={question}
            number={index + 1}
            response={responseOf(question.id)}
            graded={graded}
            cwd={cwd}
            environmentId={environmentId}
            onChange={(patch) => update(question.id, patch)}
          />
        ))}
      </ol>

      <footer className="flex flex-wrap items-center gap-2 border-t border-border/70 pt-3">
        {result === null ? (
          <Button size="sm" disabled={answeredCount < total || submitting} onClick={checkAnswers}>
            <T>Check answers</T>
          </Button>
        ) : (
          <>
            <p
              data-testid="learn-quiz-score"
              data-passed={result.passed}
              className={cn(
                "min-w-0 flex-1 text-sm font-medium",
                result.passed ? "text-success-foreground" : "text-destructive",
              )}
            >
              {result.passed
                ? gt("Passed · {percent}% (pass mark {threshold}%)", {
                    percent: Math.round(result.score * 100),
                    threshold: Math.round(resolvePassThreshold(quiz, minPassThreshold) * 100),
                  })
                : gt("Not yet · {percent}% (pass mark {threshold}%)", {
                    percent: Math.round(result.score * 100),
                    threshold: Math.round(resolvePassThreshold(quiz, minPassThreshold) * 100),
                  })}
            </p>
            {qualifiesForClusterTestOut && clusterTestOut ? (
              <Button
                size="sm"
                variant="default"
                data-testid="learn-quiz-test-out-cluster"
                disabled={!clusterTestOut.canTestOut || clusterTestOut.busy || submitting}
                onClick={() => clusterTestOut.onTestOut(result.score)}
              >
                <FastForwardIcon />
                {gt("Test out {cluster}", { cluster: clusterTestOut.clusterTitle })}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" disabled={submitting} onClick={reset}>
              <RotateCcwIcon />
              <T>Try again</T>
            </Button>
          </>
        )}
      </footer>
      {qualifiesForClusterTestOut &&
      clusterTestOut &&
      clusterTestOut.excludedProcedureCount + clusterTestOut.excludedDesignCount > 0 ? (
        <div
          data-testid="learn-quiz-test-out-excluded"
          className="flex flex-col gap-0.5 text-xs text-muted-foreground"
        >
          <p>
            {gt(
              "{eligible, plural, one {{eligible} memory or concept node can test out.} other {{eligible} memory or concept nodes can test out.}}",
              { eligible: clusterTestOut.eligibleCount },
            )}
          </p>
          {clusterTestOut.excludedProcedureCount > 0 ? (
            <p>
              {gt(
                "{procedures, plural, one {{procedures} procedure node still needs a real check.} other {{procedures} procedure nodes still need a real check.}}",
                { procedures: clusterTestOut.excludedProcedureCount },
              )}
            </p>
          ) : null}
          {clusterTestOut.excludedDesignCount > 0 ? (
            <p>
              {gt(
                "{designs, plural, one {{designs} design node still needs an explain-back.} other {{designs} design nodes still need an explain-back.}}",
                { designs: clusterTestOut.excludedDesignCount },
              )}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function QuizQuestion({
  question,
  number,
  response,
  graded,
  cwd,
  environmentId,
  onChange,
}: {
  readonly question: LearnQuizQuestion;
  readonly number: number;
  readonly response: QuizResponse;
  readonly graded: boolean;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
  readonly onChange: (patch: Partial<QuizResponse>) => void;
}) {
  const gt = useGT();
  const promptId = useId();
  const options = question.options ?? [];
  const correct = graded ? isCorrect(question, response) : null;
  const expected = new Set(question.correctIndices ?? []);

  return (
    <li
      data-testid="learn-quiz-question"
      data-question={question.id}
      data-correct={correct ?? undefined}
      className="flex flex-col gap-2"
    >
      <div id={promptId} className="flex items-start gap-2 text-sm font-medium text-foreground">
        <span className="shrink-0 text-muted-foreground tabular-nums">{`${number}.`}</span>
        <ChatMarkdown
          inline
          text={question.prompt}
          cwd={cwd}
          environmentId={environmentId ?? undefined}
        />
      </div>

      {question.kind === "single-choice" ? (
        <RadioGroup
          aria-labelledby={promptId}
          disabled={graded}
          value={response.picked[0] === undefined ? "" : String(response.picked[0])}
          onValueChange={(value) => onChange({ picked: [Number(value)] })}
        >
          {options.map((option, index) => (
            <OptionRow
              // oxlint-disable-next-line react/no-array-index-key -- options are positional: the answer key names them by index
              key={index}
              graded={graded}
              picked={response.picked.includes(index)}
              expected={expected.has(index)}
            >
              <Radio value={String(index)} />
              <ChatMarkdown
                inline
                text={option}
                cwd={cwd}
                environmentId={environmentId ?? undefined}
              />
            </OptionRow>
          ))}
        </RadioGroup>
      ) : null}

      {question.kind === "multi-choice" ? (
        <div role="group" aria-labelledby={promptId} className="flex flex-col gap-1.5">
          {options.map((option, index) => (
            <OptionRow
              // oxlint-disable-next-line react/no-array-index-key -- options are positional: the answer key names them by index
              key={index}
              graded={graded}
              picked={response.picked.includes(index)}
              expected={expected.has(index)}
            >
              <Checkbox
                checked={response.picked.includes(index)}
                disabled={graded}
                onCheckedChange={(checked) =>
                  onChange({
                    picked: checked
                      ? [...response.picked, index].toSorted((a, b) => a - b)
                      : response.picked.filter((entry) => entry !== index),
                  })
                }
              />
              <ChatMarkdown
                inline
                text={option}
                cwd={cwd}
                environmentId={environmentId ?? undefined}
              />
            </OptionRow>
          ))}
        </div>
      ) : null}

      {question.kind === "short-answer" ? (
        <div className="flex flex-col gap-2">
          <Textarea
            aria-labelledby={promptId}
            placeholder={gt("Write your answer, then compare it with the sample.")}
            value={response.text}
            disabled={graded}
            onChange={(event) => onChange({ text: event.target.value })}
          />
          {response.revealed ? (
            <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background/60 px-3 py-2 text-sm">
              <span className="text-xs font-medium text-muted-foreground">
                <T>Sample answer</T>
              </span>
              <ChatMarkdown
                text={question.sampleAnswer?.trim() || question.explanation}
                cwd={cwd}
                environmentId={environmentId ?? undefined}
              />
              {graded ? null : (
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="xs"
                    variant={response.selfGrade === true ? "default" : "outline"}
                    aria-pressed={response.selfGrade === true}
                    onClick={() => onChange({ selfGrade: true })}
                  >
                    <T>Got it</T>
                  </Button>
                  <Button
                    size="xs"
                    variant={response.selfGrade === false ? "default" : "outline"}
                    aria-pressed={response.selfGrade === false}
                    onClick={() => onChange({ selfGrade: false })}
                  >
                    <T>Need review</T>
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              onClick={() => onChange({ revealed: true })}
            >
              <EyeIcon />
              <T>Reveal sample answer</T>
            </Button>
          )}
        </div>
      ) : null}

      {correct !== null ? (
        <div
          data-testid="learn-quiz-feedback"
          className={cn(
            "flex flex-col gap-1.5 rounded-lg border px-3 py-2 text-sm",
            correct ? "border-success/40 bg-success/6" : "border-destructive/40 bg-destructive/6",
          )}
        >
          <div className="flex flex-wrap items-center gap-1.5 font-medium">
            {correct ? (
              <>
                <CircleCheckIcon aria-hidden="true" className="size-4 text-success" />
                <span className="text-success-foreground">
                  <T>Correct</T>
                </span>
              </>
            ) : (
              <>
                <CircleXIcon aria-hidden="true" className="size-4 text-destructive" />
                <span className="text-destructive">
                  <T>Not quite</T>
                </span>
              </>
            )}
            {!correct && question.misconceptionTag ? (
              <Badge size="sm" variant="outline">
                <T>
                  Misconception: <Var>{question.misconceptionTag}</Var>
                </T>
              </Badge>
            ) : null}
          </div>
          <ChatMarkdown
            text={question.explanation}
            cwd={cwd}
            environmentId={environmentId ?? undefined}
            className="text-muted-foreground"
          />
        </div>
      ) : null}
    </li>
  );
}

function OptionRow({
  graded,
  picked,
  expected,
  children,
}: {
  readonly graded: boolean;
  readonly picked: boolean;
  readonly expected: boolean;
  readonly children: ReactNode;
}) {
  return (
    <label
      data-picked={picked || undefined}
      data-expected={graded && expected ? true : undefined}
      className={cn(
        "flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm has-data-disabled:cursor-default",
        !graded && (picked ? "border-primary/50 bg-primary/6" : "border-border hover:bg-accent/40"),
        graded && expected && "border-success/50 bg-success/6",
        graded && picked && !expected && "border-destructive/50 bg-destructive/6",
        graded && !picked && !expected && "border-border opacity-70",
      )}
    >
      {children}
    </label>
  );
}
