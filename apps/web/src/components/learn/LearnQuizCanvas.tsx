import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import {
  LEARN_MASTERY_QUIZ_THRESHOLD,
  LEARN_QUIZ_ANSWER_MAX_LENGTH,
  LEARN_QUIZ_ATTEMPT_MAX_QUESTIONS,
  type LearnCheckCriterion,
  type LearnNodeStatus,
  type LearnQuizAttempt,
  type LearnQuizAttemptAnswer,
  type LearnQuizQuestion,
  type LearnQuizSpec,
  type LearnTreeNodeSummary,
} from "@heurel/contracts/learn";
import { stripLearnGlossaryRefs } from "@heurel/shared/learnGlossaryRefs";
import { part, plural, T, useGT, Var } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleXIcon,
  FastForwardIcon,
  MessageCircleQuestionMarkIcon,
  RotateCcwIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Kbd } from "~/components/ui/kbd";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { Textarea } from "~/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { useClientSettings } from "~/hooks/useSettings";
import { isEditableFocused } from "~/lib/editableFocus";
import { cn } from "~/lib/utils";
import { formatDateTimeTimestamp } from "~/timestampFormat";

import { LearnMarkdown } from "./LearnMarkdown";
import { LearnUnlockedChips } from "./LearnUnlockedChips";

const DEFAULT_PASS_THRESHOLD = 0.8;
const CRITERION_LABEL_LIMIT = 200;
const CRITERION_DETAIL_LIMIT = 1_000;
const QUESTION_ID_LIMIT = 200;
/** Number keys pick options; past five, options take a click. */
const KEYCAP_LIMIT = 5;

export interface LearnQuizResult {
  readonly passed: boolean;
  readonly score: number;
  readonly total: number;
  readonly criteria: ReadonlyArray<LearnCheckCriterion>;
  readonly misconceptionTag: string | undefined;
  readonly summary: string;
  /** Attempts after the first follow an answer reveal and count as assisted. */
  readonly assisted: boolean;
  /** How each question went, kept as the node's attempt history. */
  readonly answers: ReadonlyArray<LearnQuizAttemptAnswer>;
}

/** A missed question, handed to the Tutor with what the learner answered. */
export interface LearnQuizMiss {
  readonly question: LearnQuizQuestion;
  /** The picked options, or the learner's own words for a short answer. */
  readonly answer: string;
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

/** The pass mark as a question count, so "3 of 4" reads at a glance. */
function passMarkCount(total: number, threshold: number): number {
  return Math.ceil(total * threshold - 1e-9);
}

/**
 * A retry's option order, the same for the same seed: an order the learner already saw would let
 * position stand in for the answer. Never the authored order when there is a choice to make.
 */
function shuffledOrder(count: number, seed: string): ReadonlyArray<number> {
  let state = 2166136261;
  for (const char of seed) state = Math.imul(state ^ char.charCodeAt(0), 16777619);
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const order = Array.from({ length: count }, (_, index) => index);
  for (let index = count - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [order[index], order[swap]] = [order[swap]!, order[index]!];
  }
  return order.every((value, index) => value === index) ? [...order.slice(1), 0] : order;
}

function answerText(question: LearnQuizQuestion, response: QuizResponse): string {
  if (question.kind === "short-answer") return response.text;
  const options = question.options ?? [];
  return response.picked
    .map((index) => stripLearnGlossaryRefs(options[index] ?? `#${index + 1}`))
    .join("; ");
}

function gradeLearnQuiz(
  quiz: LearnQuizSpec,
  responses: Readonly<Record<string, QuizResponse>>,
  minThreshold: number,
  assisted: boolean,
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
      label: clip(stripLearnGlossaryRefs(question.prompt), CRITERION_LABEL_LIMIT),
      passed: correct,
      ...(correct
        ? {}
        : { detail: clip(stripLearnGlossaryRefs(question.explanation), CRITERION_DETAIL_LIMIT) }),
    })),
    misconceptionTag: graded.find((entry) => !entry.correct)?.question.misconceptionTag,
    // oxlint-disable-next-line heurel/no-untranslated-copy -- recorded as the node's check output, which the Tutor reads in English
    summary: `Quiz: ${correctCount}/${total} correct (${Math.round(score * 100)}%), pass mark ${Math.round(threshold * 100)}%.${assisted ? " Retried after the answers were shown." : ""}`,
    assisted,
    answers: graded
      .filter(({ question }) => question.id.length <= QUESTION_ID_LIMIT)
      .slice(0, LEARN_QUIZ_ATTEMPT_MAX_QUESTIONS)
      .map(({ question, correct }) => {
        const answer = answerText(question, responses[question.id] ?? EMPTY_RESPONSE).trim();
        return {
          questionId: question.id,
          passed: correct,
          ...(answer ? { answer: clip(answer, LEARN_QUIZ_ANSWER_MAX_LENGTH) } : {}),
        };
      }),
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
  /** Offers "Ask Tutor why" on a missed question when a tutor is docked. */
  readonly onAskTutor?: ((miss: LearnQuizMiss) => void) | undefined;
  /** Where the receipt's Continue leads. */
  readonly continueTo?: { readonly title: string; readonly onContinue: () => void } | undefined;
  /** Takes keyboard focus on arrival, so number keys work before any click. */
  readonly autoFocus?: boolean;
  /** The receipt shows mastery only when the recorded status confirms it. */
  readonly status?: LearnNodeStatus | undefined;
  /** What still blocks a locked quiz; its attempt is a practice run until then. */
  readonly practiceRunAfter?: string | undefined;
  /** Nodes this pass opened, offered on the receipt. */
  readonly unlocked?: ReadonlyArray<Pick<LearnTreeNodeSummary, "slug" | "title">>;
  readonly onOpenNode?: ((slug: string) => void) | undefined;
  /** The node's recorded attempts, oldest first. */
  readonly attempts?: ReadonlyArray<LearnQuizAttempt> | undefined;
  /** Brings the quiz into view on a past attempt or the Quiz tab; each new `seq` acts again. */
  readonly openRequest?: LearnQuizOpenRequest | undefined;
  /** Called once a request is open, so the host can drop it. */
  readonly onOpenRequestHandled?: ((seq: number) => void) | undefined;
}

export interface LearnQuizOpenRequest {
  /** The attempt to open; without one the request opens the Quiz tab. */
  readonly ranAt?: string | undefined;
  readonly seq: number;
}

type QuizTab = "quiz" | "attempts";

/**
 * Grades a node's `quiz:` block one question at a time in the client, then reports the whole
 * attempt as its check. Number keys pick options and Enter checks or continues while focus is in
 * the quiz and not in a text field.
 */
export function LearnQuizCanvas({
  quiz,
  cwd,
  environmentId,
  submitting = false,
  minPassThreshold = 0,
  clusterTestOut,
  onSubmitQuizResult,
  onAskTutor,
  continueTo,
  autoFocus = false,
  status,
  practiceRunAfter,
  unlocked = [],
  onOpenNode,
  attempts = [],
  openRequest,
  onOpenRequestHandled,
}: LearnQuizCanvasProps) {
  const gt = useGT();
  const stageRef = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<QuizTab>("quiz");
  const [openAttemptAt, setOpenAttemptAt] = useState<string | null>(null);
  // Revealing answers makes subsequent rounds assisted.
  const [attempt, setAttempt] = useState(0);
  const [responses, setResponses] = useState<Readonly<Record<string, QuizResponse>>>({});
  const [checked, setChecked] = useState<ReadonlySet<string>>(() => new Set());
  // The question ids in play: every question, or only the missed ones on a retry.
  const [round, setRound] = useState<ReadonlyArray<string> | null>(null);
  const [positionState, setPosition] = useState(0);
  const [result, setResult] = useState<LearnQuizResult | null>(null);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- moves DOM focus into the quiz on arrival so its number keys work without a click
  useEffect(() => {
    if (autoFocus) stageRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Only the view moves: an unfinished quiz keeps its answers, and a shown result stays until the
  // learner starts over, which grades as a retry.
  const [openedRequestSeq, setOpenedRequestSeq] = useState<number | null>(null);
  if (openRequest !== undefined && openRequest.seq !== openedRequestSeq) {
    setOpenedRequestSeq(openRequest.seq);
    if (openRequest.ranAt === undefined) {
      setTab("quiz");
    } else {
      setTab("attempts");
      setOpenAttemptAt(openRequest.ranAt);
    }
  }
  const revealRequestedAttempt = useEffectEvent((seq: number) => {
    stageRef.current?.scrollIntoView({ block: "start" });
    stageRef.current?.focus({ preventScroll: true });
    onOpenRequestHandled?.(seq);
  });
  const requestedSeq = openRequest?.seq;
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- an evidence row outside the quiz asked for an attempt; the stage must be mounted to scroll to it and take focus
  useEffect(() => {
    if (requestedSeq !== undefined) revealRequestedAttempt(requestedSeq);
  }, [requestedSeq]);

  // An edited quiz can drop questions mid-attempt, so fall back to every question still there.
  const retryQuestions =
    round === null ? [] : quiz.questions.filter((question) => round.includes(question.id));
  const roundQuestions = retryQuestions.length > 0 ? retryQuestions : quiz.questions;
  const position = Math.min(positionState, Math.max(0, roundQuestions.length - 1));
  const current = tab === "quiz" && result === null ? roundQuestions[position] : undefined;
  const openAttempt =
    tab === "attempts" ? attempts.find((entry) => entry.ranAt === openAttemptAt) : undefined;
  const passMark = (total: number) =>
    passMarkCount(total, resolvePassThreshold(quiz, minPassThreshold));
  const responseOf = (id: string) => responses[id] ?? EMPTY_RESPONSE;
  const update = (id: string, patch: Partial<QuizResponse>) =>
    setResponses((previous) => ({
      ...previous,
      [id]: { ...(previous[id] ?? EMPTY_RESPONSE), ...patch },
    }));
  const isChecked = (id: string) => checked.has(id);
  const focusStage = () => stageRef.current?.focus({ preventScroll: true });
  const optionOrder = (question: LearnQuizQuestion): ReadonlyArray<number> => {
    const count = question.options?.length ?? 0;
    return attempt === 0
      ? Array.from({ length: count }, (_, index) => index)
      : shuffledOrder(count, `${question.id}:${attempt}`);
  };

  const pick = (question: LearnQuizQuestion, index: number) => {
    if (isChecked(question.id) || index >= (question.options?.length ?? 0)) return;
    const picked = responseOf(question.id).picked;
    update(question.id, {
      picked:
        question.kind === "multi-choice"
          ? picked.includes(index)
            ? picked.filter((entry) => entry !== index)
            : [...picked, index].toSorted((a, b) => a - b)
          : [index],
    });
  };

  const markChecked = (id: string) => {
    setChecked((previous) => new Set([...previous, id]));
    focusStage();
  };

  const check = () => {
    if (current === undefined || isChecked(current.id)) return;
    if (!isAnswered(current, responseOf(current.id))) return;
    markChecked(current.id);
  };

  const selfGrade = (question: LearnQuizQuestion, gotIt: boolean) => {
    if (isChecked(question.id) || !responseOf(question.id).revealed) return;
    update(question.id, { selfGrade: gotIt });
    markChecked(question.id);
  };

  const compare = (question: LearnQuizQuestion) => {
    if (responseOf(question.id).text.trim().length === 0) return;
    update(question.id, { revealed: true });
    // Compare unmounts itself and the textarea locks, so the 1/2 self-grade keys need a home.
    focusStage();
  };

  const advance = () => {
    if (current === undefined || !isChecked(current.id)) return;
    if (position + 1 < roundQuestions.length) {
      setPosition(position + 1);
    } else {
      const next = gradeLearnQuiz(quiz, responses, minPassThreshold, attempt > 0);
      setResult(next);
      onSubmitQuizResult?.(next);
    }
    focusStage();
  };

  const retryMissed = () => {
    const missed = quiz.questions
      .filter((question) => !isCorrect(question, responseOf(question.id)))
      .map((question) => question.id);
    if (missed.length === 0) return;
    setResponses((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([id]) => !missed.includes(id))),
    );
    setChecked((previous) => new Set([...previous].filter((id) => !missed.includes(id))));
    setRound(missed);
    setPosition(0);
    setAttempt(attempt + 1);
    setResult(null);
    focusStage();
  };

  const reset = () => {
    setResponses({});
    setChecked(new Set());
    setRound(null);
    setPosition(0);
    setAttempt(attempt + 1);
    setResult(null);
    focusStage();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    if (current === undefined || isEditableFocused(event.target)) return;
    const target = event.target instanceof Element ? event.target : null;
    // Option controls hand their keys to the quiz (a radio swallows Enter itself); any other
    // button keeps its own Enter.
    const onOption = target?.closest("[role=radio], [role=checkbox]") != null;
    if (!onOption && (event.defaultPrevented || target?.closest("button, a, [role=button]"))) {
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (isChecked(current.id)) advance();
      else check();
      return;
    }
    if (!/^[1-9]$/.test(event.key)) return;
    const index = Number(event.key) - 1;
    if (current.kind === "short-answer") {
      if (index > 1) return;
      event.preventDefault();
      selfGrade(current, index === 0);
      return;
    }
    const option = optionOrder(current)[index];
    if (index >= KEYCAP_LIMIT || option === undefined) return;
    event.preventDefault();
    pick(current, option);
  };

  const missedCount = result === null ? 0 : result.criteria.filter((entry) => !entry.passed).length;
  const openAttemptView = (ranAt: string | null) => {
    setOpenAttemptAt(ranAt);
    focusStage();
  };
  const qualifiesForClusterTestOut =
    result !== null &&
    !result.assisted &&
    clusterTestOut !== undefined &&
    clusterTestOut.unassisted &&
    clusterTestOut.eligibleCount > 0 &&
    result.score >= LEARN_MASTERY_QUIZ_THRESHOLD;

  return (
    <section
      ref={stageRef}
      aria-label={gt`Quiz`}
      data-testid="learn-quiz"
      // Focusable so number keys and Enter keep working after a question swaps out.
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      className="flex flex-col gap-5 rounded-2xl border border-border/80 bg-card/60 p-5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset sm:p-6"
    >
      <ToggleGroup
        aria-label={gt`Quiz view`}
        value={[tab]}
        onValueChange={(values) => {
          const next = values[0];
          if (next === "quiz" || next === "attempts") setTab(next);
          // Pressing Attempts again from an open attempt goes back to the list.
          setOpenAttemptAt(null);
        }}
      >
        <ToggleGroupItem value="quiz" data-testid="learn-quiz-tab-quiz">
          <T>Quiz</T>
        </ToggleGroupItem>
        <ToggleGroupItem value="attempts" data-testid="learn-quiz-tab-attempts">
          <T>Attempts</T>
          {attempts.length > 0 ? (
            <span className="text-muted-foreground tabular-nums">{attempts.length}</span>
          ) : null}
        </ToggleGroupItem>
      </ToggleGroup>

      {tab === "attempts" ? (
        openAttempt === undefined ? (
          <QuizAttemptList attempts={attempts} onOpen={(ranAt) => openAttemptView(ranAt)} />
        ) : (
          <QuizAttemptResult
            attempt={openAttempt}
            quiz={quiz}
            passMark={passMark(openAttempt.answers.length)}
            cwd={cwd}
            environmentId={environmentId}
            onBack={() => openAttemptView(null)}
          />
        )
      ) : null}

      {current !== undefined ? (
        <>
          <header className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2">
              <span
                data-testid="learn-quiz-progress"
                className="text-xs font-medium text-muted-foreground tabular-nums"
              >
                {gt`Question ${{ current: position + 1 }} of ${{ total: roundQuestions.length }}`}
              </span>
              {round !== null ? (
                <Badge size="sm" variant="outline">
                  <T>Missed questions</T>
                </Badge>
              ) : null}
              {current.kind === "short-answer" ? null : (
                <span className="ms-auto flex items-center gap-1 text-xs text-muted-foreground max-sm:hidden">
                  <T>
                    <Kbd variant="outline">1</Kbd>–
                    <Kbd variant="outline">
                      <Var>{Math.min(current.options?.length ?? 1, KEYCAP_LIMIT)}</Var>
                    </Kbd>{" "}
                    to choose, <Kbd variant="outline">Enter</Kbd> to check
                  </T>
                </span>
              )}
            </div>
            <ol aria-hidden="true" className="flex gap-1">
              {roundQuestions.map((question, index) => {
                const state = isChecked(question.id)
                  ? isCorrect(question, responseOf(question.id))
                    ? "correct"
                    : "missed"
                  : index === position
                    ? "current"
                    : "upcoming";
                return (
                  <li
                    key={question.id}
                    data-testid="learn-quiz-pill"
                    data-state={state}
                    className={cn(
                      "h-1.5 flex-1 rounded-full",
                      state === "correct" && "bg-success",
                      state === "missed" && "bg-destructive",
                      state === "current" && "bg-primary",
                      state === "upcoming" && "bg-muted-foreground/20",
                    )}
                  />
                );
              })}
            </ol>
          </header>

          <QuizQuestion
            key={current.id}
            question={current}
            response={responseOf(current.id)}
            order={optionOrder(current)}
            graded={isChecked(current.id)}
            cwd={cwd}
            environmentId={environmentId}
            onPick={(index) => pick(current, index)}
            onText={(text) => update(current.id, { text })}
            onCompare={() => compare(current)}
            onSelfGrade={(gotIt) => selfGrade(current, gotIt)}
            onAskTutor={
              onAskTutor
                ? () =>
                    onAskTutor({
                      question: current,
                      answer: answerText(current, responseOf(current.id)),
                    })
                : undefined
            }
          />

          <footer className="flex flex-wrap items-center justify-end gap-2">
            {isChecked(current.id) ? (
              <Button size="sm" disabled={submitting} onClick={advance}>
                {position + 1 < roundQuestions.length ? <T>Continue</T> : <T>See results</T>}
                <ArrowRightIcon />
              </Button>
            ) : current.kind === "short-answer" ? (
              responseOf(current.id).revealed ? null : (
                <Button
                  size="sm"
                  disabled={responseOf(current.id).text.trim().length === 0}
                  onClick={() => compare(current)}
                >
                  <T>Compare</T>
                </Button>
              )
            ) : (
              <Button
                size="sm"
                disabled={!isAnswered(current, responseOf(current.id))}
                onClick={check}
              >
                <T>Check answer</T>
              </Button>
            )}
          </footer>
        </>
      ) : null}

      {tab === "quiz" && result !== null ? (
        <div
          data-testid="learn-quiz-receipt"
          className="flex flex-col items-center gap-3 text-center"
        >
          <QuizScoreHeader
            eyebrow={<T>Quiz complete</T>}
            outcomes={result.criteria.map((criterion) => criterion.passed)}
            passed={result.passed}
            assisted={result.assisted}
            mastered={status === "owned" && practiceRunAfter === undefined}
            passMark={passMark(result.total)}
          >
            {result.passed && result.assisted ? (
              <p className="text-xs text-muted-foreground">
                <T>Retake it cold tomorrow for Mastery.</T>
              </p>
            ) : null}
            {practiceRunAfter !== undefined ? (
              <p data-testid="learn-quiz-practice-run" className="text-xs text-muted-foreground">
                {gt`Practice run. It counts once ${{ prereq: practiceRunAfter }} is done.`}
              </p>
            ) : null}
          </QuizScoreHeader>
          {result.passed && onOpenNode ? (
            <LearnUnlockedChips nodes={unlocked} onOpenNode={onOpenNode} />
          ) : null}
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            {result.passed ? (
              <>
                {continueTo ? (
                  <Button size="sm" disabled={submitting} onClick={continueTo.onContinue}>
                    {gt`Continue: ${{ title: continueTo.title }}`}
                    <ArrowRightIcon className="rtl:rotate-180" />
                  </Button>
                ) : null}
                {missedCount > 0 ? (
                  <Button size="sm" variant="outline" disabled={submitting} onClick={retryMissed}>
                    <RotateCcwIcon />
                    <T>Retry missed</T>
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                <Button size="sm" disabled={submitting} onClick={retryMissed}>
                  <RotateCcwIcon />
                  <T>Retry missed questions</T>
                </Button>
                {continueTo ? (
                  <Button size="sm" variant="ghost" onClick={continueTo.onContinue}>
                    <T>Skip for now</T>
                  </Button>
                ) : null}
              </>
            )}
            {qualifiesForClusterTestOut && clusterTestOut ? (
              <Button
                size="sm"
                variant="outline"
                data-testid="learn-quiz-test-out-cluster"
                disabled={!clusterTestOut.canTestOut || clusterTestOut.busy || submitting}
                onClick={() => clusterTestOut.onTestOut(result.score)}
              >
                <FastForwardIcon />
                {gt`Test out ${{ cluster: clusterTestOut.clusterTitle }}`}
              </Button>
            ) : null}
          </div>
          <Button size="xs" variant="ghost-muted" disabled={submitting} onClick={reset}>
            <T>Start over</T>
          </Button>
          {qualifiesForClusterTestOut &&
          clusterTestOut &&
          clusterTestOut.excludedProcedureCount + clusterTestOut.excludedDesignCount > 0 ? (
            <div
              data-testid="learn-quiz-test-out-excluded"
              className="flex flex-col gap-0.5 text-xs text-muted-foreground"
            >
              <p>
                {gt`${plural({ eligible: clusterTestOut.eligibleCount }, { one: part`${{ eligible: clusterTestOut.eligibleCount }} memory or concept node can test out.`, other: part`${{ eligible: clusterTestOut.eligibleCount }} memory or concept nodes can test out.` })}`}
              </p>
              {clusterTestOut.excludedProcedureCount > 0 ? (
                <p>
                  {gt`${plural({ procedures: clusterTestOut.excludedProcedureCount }, { one: part`${{ procedures: clusterTestOut.excludedProcedureCount }} procedure node still needs a real check.`, other: part`${{ procedures: clusterTestOut.excludedProcedureCount }} procedure nodes still need a real check.` })}`}
                </p>
              ) : null}
              {clusterTestOut.excludedDesignCount > 0 ? (
                <p>
                  {gt`${plural({ designs: clusterTestOut.excludedDesignCount }, { one: part`${{ designs: clusterTestOut.excludedDesignCount }} design node still needs an explain-back.`, other: part`${{ designs: clusterTestOut.excludedDesignCount }} design nodes still need an explain-back.` })}`}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function QuizVerdict({
  passed,
  assisted,
  mastered,
  missed,
}: {
  readonly passed: boolean;
  readonly assisted: boolean;
  readonly mastered: boolean;
  readonly missed: number;
}) {
  const gt = useGT();
  return !passed
    ? gt`${plural({ count: missed }, { "=1": "One idea to revisit", other: part`${{ count: missed }} ideas to revisit` })}`
    : assisted
      ? gt`Assisted · with a retry`
      : mastered
        ? gt`Mastered · first try`
        : gt({ context: "quiz result" })`Passed`;
}

/** The score, verdict, pass mark, and one dot per question, for a fresh or a past attempt. */
function QuizScoreHeader({
  eyebrow,
  outcomes,
  passed,
  assisted,
  mastered,
  passMark,
  children,
}: {
  readonly eyebrow: ReactNode;
  readonly outcomes: ReadonlyArray<boolean>;
  readonly passed: boolean;
  readonly assisted: boolean;
  readonly mastered: boolean;
  readonly passMark: number;
  /** Lines under the pass mark. */
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const total = outcomes.length;
  const missed = outcomes.filter((correct) => !correct).length;
  return (
    <>
      <span className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
        {eyebrow}
      </span>
      <span className="text-4xl font-semibold tracking-tight text-foreground tabular-nums">
        {`${total - missed}/${total}`}
      </span>
      <div className="flex flex-col gap-0.5">
        <p
          data-testid="learn-quiz-score"
          data-passed={passed}
          data-assisted={assisted || undefined}
          className="text-sm font-medium text-foreground"
        >
          <QuizVerdict passed={passed} assisted={assisted} mastered={mastered} missed={missed} />
        </p>
        <p data-testid="learn-quiz-pass-mark" className="text-xs text-muted-foreground">
          {gt`Pass mark: ${{ required: passMark }} of ${{ total }}`}
        </p>
        {children}
      </div>
      <ol aria-label={gt`Questions`} className="flex flex-wrap justify-center gap-1.5">
        {outcomes.map((correct, index) => (
          <li
            // oxlint-disable-next-line react/no-array-index-key -- outcomes follow the quiz's question order
            key={index}
            data-testid="learn-quiz-receipt-dot"
            data-correct={correct}
            aria-label={
              correct
                ? gt`Question ${{ number: index + 1 }}: correct`
                : gt`Question ${{ number: index + 1 }}: missed`
            }
            className={cn(
              "size-2.5 rounded-full",
              correct ? "bg-success" : "bg-muted-foreground/30",
            )}
          />
        ))}
      </ol>
    </>
  );
}

function QuizAttemptList({
  attempts,
  onOpen,
}: {
  readonly attempts: ReadonlyArray<LearnQuizAttempt>;
  readonly onOpen: (ranAt: string) => void;
}) {
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  if (attempts.length === 0) {
    return (
      <p
        data-testid="learn-quiz-attempts-empty"
        className="py-6 text-center text-sm text-muted-foreground"
      >
        <T>No attempts yet. Finish the quiz and it shows up here.</T>
      </p>
    );
  }
  return (
    <ol className="flex flex-col gap-1.5">
      {attempts.toReversed().map((attempt) => {
        const correct = attempt.answers.filter((entry) => entry.passed).length;
        const total = attempt.answers.length;
        return (
          <li key={attempt.ranAt}>
            <button
              type="button"
              data-testid="learn-quiz-attempt-row"
              data-passed={attempt.passed}
              onClick={() => onOpen(attempt.ranAt)}
              className="flex w-full cursor-pointer items-center gap-3 rounded-xl border border-border bg-background/40 px-3.5 py-3 text-start text-sm outline-none hover:border-foreground/20 hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
            >
              {attempt.passed ? (
                <CircleCheckIcon aria-hidden="true" className="size-4 shrink-0 text-success" />
              ) : (
                <CircleXIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span className="w-10 shrink-0 font-semibold text-foreground tabular-nums">
                {`${correct}/${total}`}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium text-foreground">
                  <QuizVerdict
                    passed={attempt.passed}
                    assisted={attempt.assisted === true}
                    mastered={false}
                    missed={total - correct}
                  />
                </span>
                <span className="text-xs text-muted-foreground">
                  {formatDateTimeTimestamp(attempt.ranAt, timestampFormat)}
                </span>
              </span>
              <ChevronRightIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground rtl:rotate-180"
              />
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** A past attempt in place of the quiz: its score, then how each question went. */
function QuizAttemptResult({
  attempt,
  quiz,
  passMark,
  cwd,
  environmentId,
  onBack,
}: {
  readonly attempt: LearnQuizAttempt;
  readonly quiz: LearnQuizSpec;
  readonly passMark: number;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (
    <div data-testid="learn-quiz-attempt" className="flex flex-col gap-5">
      <Button size="xs" variant="ghost" className="self-start" onClick={onBack}>
        <ArrowLeftIcon className="rtl:rotate-180" />
        <T>All attempts</T>
      </Button>
      <div className="flex flex-col items-center gap-3 text-center">
        <QuizScoreHeader
          eyebrow={formatDateTimeTimestamp(attempt.ranAt, timestampFormat)}
          outcomes={attempt.answers.map((entry) => entry.passed)}
          passed={attempt.passed}
          assisted={attempt.assisted === true}
          mastered={false}
          passMark={passMark}
        />
      </div>
      <ol className="flex flex-col gap-2">
        {attempt.answers.map((entry) => {
          const question = quiz.questions.find((candidate) => candidate.id === entry.questionId);
          return (
            <li
              key={entry.questionId}
              data-testid="learn-quiz-attempt-question"
              data-correct={entry.passed}
              className={cn(
                "flex gap-2.5 rounded-xl border px-3.5 py-3 text-sm",
                entry.passed
                  ? "border-success/40 bg-success/6"
                  : "border-destructive/40 bg-destructive/6",
              )}
            >
              {entry.passed ? (
                <CircleCheckIcon
                  aria-label={gt`Correct`}
                  className="mt-0.5 size-4 shrink-0 text-success"
                />
              ) : (
                <CircleXIcon
                  aria-label={gt`Not quite`}
                  className="mt-0.5 size-4 shrink-0 text-destructive"
                />
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="font-medium text-foreground">
                  {question ? (
                    <LearnMarkdown
                      inline
                      text={question.prompt}
                      cwd={cwd}
                      environmentId={environmentId ?? undefined}
                    />
                  ) : (
                    <T>This question is no longer in the quiz.</T>
                  )}
                </div>
                {entry.answer ? (
                  <p className="text-xs text-muted-foreground">
                    {gt`Your answer: ${{ answer: stripLearnGlossaryRefs(entry.answer) }}`}
                  </p>
                ) : null}
                {question ? (
                  <LearnMarkdown
                    text={question.explanation}
                    cwd={cwd}
                    environmentId={environmentId ?? undefined}
                    className="text-muted-foreground"
                  />
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function QuizQuestion({
  question,
  response,
  order,
  graded,
  cwd,
  environmentId,
  onPick,
  onText,
  onCompare,
  onSelfGrade,
  onAskTutor,
}: {
  readonly question: LearnQuizQuestion;
  readonly response: QuizResponse;
  /** Authored option indices in display order. */
  readonly order: ReadonlyArray<number>;
  readonly graded: boolean;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
  readonly onPick: (index: number) => void;
  readonly onText: (text: string) => void;
  readonly onCompare: () => void;
  readonly onSelfGrade: (gotIt: boolean) => void;
  readonly onAskTutor: (() => void) | undefined;
}) {
  const gt = useGT();
  const promptId = useId();
  const options = question.options ?? [];
  const correct = graded ? isCorrect(question, response) : null;
  const expected = new Set(question.correctIndices ?? []);
  const optionRow = (option: string, index: number, position: number, control: ReactNode) => (
    <OptionRow
      key={index}
      keycap={position < KEYCAP_LIMIT ? position + 1 : null}
      graded={graded}
      picked={response.picked.includes(index)}
      expected={expected.has(index)}
    >
      <LearnMarkdown
        inline
        text={option}
        cwd={cwd}
        environmentId={environmentId ?? undefined}
        className="min-w-0 flex-1"
      />
      {control}
    </OptionRow>
  );

  return (
    <div
      data-testid="learn-quiz-question"
      data-question={question.id}
      data-correct={correct ?? undefined}
      className="flex flex-col gap-3.5"
    >
      <div id={promptId} className="text-base leading-snug font-medium text-foreground">
        <LearnMarkdown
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
          onValueChange={(value) => onPick(Number(value))}
        >
          <div className="flex flex-col gap-1.5">
            {order.map((index, position) =>
              optionRow(options[index] ?? "", index, position, <Radio value={String(index)} />),
            )}
          </div>
        </RadioGroup>
      ) : null}

      {question.kind === "multi-choice" ? (
        <div role="group" aria-labelledby={promptId} className="flex flex-col gap-1.5">
          <span className="mb-0.5 text-xs text-muted-foreground">
            <T>Pick every answer that applies.</T>
          </span>
          {order.map((index, position) =>
            optionRow(
              options[index] ?? "",
              index,
              position,
              <Checkbox
                checked={response.picked.includes(index)}
                disabled={graded}
                onCheckedChange={() => onPick(index)}
              />,
            ),
          )}
        </div>
      ) : null}

      {question.kind === "short-answer" ? (
        <div className="flex flex-col gap-3">
          <Textarea
            aria-labelledby={promptId}
            placeholder={gt`Answer in your own words, then compare it with the sample.`}
            value={response.text}
            disabled={response.revealed}
            onChange={(event) => onText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                onCompare();
              }
            }}
          />
          {response.revealed ? (
            <div
              data-testid="learn-quiz-sample"
              className="flex flex-col gap-1.5 rounded-xl border border-border/70 bg-background/60 px-4 py-3 text-sm"
            >
              <span className="text-2xs font-semibold tracking-wider text-muted-foreground uppercase">
                <T>Sample answer</T>
              </span>
              <LearnMarkdown
                text={question.sampleAnswer?.trim() || question.explanation}
                cwd={cwd}
                environmentId={environmentId ?? undefined}
              />
            </div>
          ) : null}
          {response.revealed && !graded ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">
                <T>Did your answer cover it?</T>
              </span>
              <Button size="sm" variant="outline" onClick={() => onSelfGrade(true)}>
                <Kbd aria-hidden="true">1</Kbd>
                <T>Got it</T>
              </Button>
              <Button size="sm" variant="outline" onClick={() => onSelfGrade(false)}>
                <Kbd aria-hidden="true">2</Kbd>
                <T>Not yet</T>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {correct === true ? (
        <div
          role="status"
          data-testid="learn-quiz-feedback"
          data-correct="true"
          className="flex flex-col gap-1 rounded-xl border border-success/40 bg-success/6 px-4 py-3 text-sm"
        >
          <span className="flex items-center gap-1.5 font-medium text-success-foreground">
            <CircleCheckIcon aria-hidden="true" className="size-4 text-success" />
            <T>Correct</T>
          </span>
          <LearnMarkdown
            text={question.explanation}
            cwd={cwd}
            environmentId={environmentId ?? undefined}
            className="text-muted-foreground"
          />
        </div>
      ) : null}

      {correct === false ? (
        <div
          role="status"
          data-testid="learn-quiz-feedback"
          data-correct="false"
          className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/6 px-4 py-3 text-sm"
        >
          <div className="flex flex-wrap items-center gap-1.5 font-medium">
            <CircleXIcon aria-hidden="true" className="size-4 text-destructive" />
            <span className="text-destructive">
              <T>Not quite</T>
            </span>
            {question.misconceptionTag ? (
              <Badge size="sm" variant="outline">
                <T>
                  Misconception: <Var>{question.misconceptionTag}</Var>
                </T>
              </Badge>
            ) : null}
          </div>
          <LearnMarkdown
            text={question.explanation}
            cwd={cwd}
            environmentId={environmentId ?? undefined}
            className="text-foreground"
          />
          {onAskTutor ? (
            <Button size="xs" variant="outline" className="self-start" onClick={onAskTutor}>
              <MessageCircleQuestionMarkIcon />
              <T>Ask Tutor why</T>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function OptionRow({
  keycap,
  graded,
  picked,
  expected,
  children,
}: {
  readonly keycap: number | null;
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
        "flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-3 text-sm has-data-disabled:cursor-default",
        !graded &&
          (picked
            ? "border-primary/60 bg-primary/8"
            : "border-border bg-background/40 hover:border-foreground/20 hover:bg-control-hover"),
        graded && expected && "border-success/60 bg-success/8",
        graded && picked && !expected && "border-destructive/60 bg-destructive/8",
        graded && !picked && !expected && "border-border opacity-60",
      )}
    >
      {keycap === null ? null : (
        <Kbd variant="outline" aria-hidden="true">
          {keycap}
        </Kbd>
      )}
      {children}
    </label>
  );
}
