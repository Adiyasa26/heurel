import { LEARN_PRETEST_MAX_SELECTIONS } from "@heurel/contracts/learn";
import type {
  LearnCluster,
  LearnCognitiveType,
  LearnDataFigureSpec,
  LearnNodeKind,
  LearnNodeReadiness,
  LearnNodeRole,
  LearnPretestAnswer,
  LearnPretestQuestion,
  LearnQuizQuestion,
  LearnQuizSpec,
  LearnVisualPrimitiveSpec,
} from "@heurel/contracts/learn";

import { canTestOutNodeByQuiz, LEARN_MASTERY_QUIZ_THRESHOLD } from "./learnMasteryGate.ts";

/** Courses with fewer than 2 eligible auto-gradable questions do not offer a pretest. */
const MIN_PRETEST_QUESTIONS = 2;
/** Maximum total questions sampled across chapters in one pretest. */
export const MAX_PRETEST_QUESTIONS = 10;
/** Maximum questions sampled from a single eligible node. */
const MAX_PRETEST_QUESTIONS_PER_NODE = 2;
const MAX_PRETEST_QUESTION_ID_LENGTH = 128;
const MAX_PRETEST_PROMPT_LENGTH = 2_000;
const MAX_PRETEST_OPTION_LENGTH = 500;

export interface LearnPretestCandidateNode {
  readonly slug: string;
  readonly title: string;
  readonly cluster?: string | undefined;
  readonly kind?: LearnNodeKind | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly cognitiveType?: LearnCognitiveType | undefined;
  readonly readiness?: LearnNodeReadiness | undefined;
  readonly hasCheck: boolean;
  readonly quiz?: LearnQuizSpec | undefined;
  readonly visualPrimitives?: ReadonlyArray<LearnVisualPrimitiveSpec> | undefined;
}

interface LearnPretestAnswerKeyEntry {
  readonly nodeSlug: string;
  readonly questionId: string;
  readonly correctIndices: ReadonlyArray<number>;
}

interface LearnPretestSample {
  readonly available: boolean;
  readonly questions: ReadonlyArray<LearnPretestQuestion>;
  readonly answerKey: ReadonlyArray<LearnPretestAnswerKeyEntry>;
  readonly eligibleNodeCount: number;
  readonly handsOnSlugs: ReadonlyArray<string>;
}

interface LearnPretestGrading {
  readonly score: number;
  readonly correctCount: number;
  readonly totalCount: number;
  readonly qualifiedNodeSlugs: ReadonlyArray<string>;
  readonly nodeScores: ReadonlyMap<string, number>;
}

interface CandidateQuestion {
  readonly question: LearnPretestQuestion;
  readonly correctIndices: ReadonlyArray<number>;
  readonly hasFigure: boolean;
}

interface NodeBucket {
  readonly clusterKey: string;
  readonly questions: ReadonlyArray<CandidateQuestion>;
  readonly hasFigureQuestion: boolean;
}

const normalizeIndices = (indices: ReadonlyArray<number>): ReadonlyArray<number> =>
  [...new Set(indices.filter((index) => Number.isInteger(index) && index >= 0))].toSorted(
    (a, b) => a - b,
  );

const sameIndexSet = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): boolean =>
  a.length === b.length && a.every((value, index) => value === b[index]);

const findLinkedFigure = (
  question: LearnQuizQuestion,
  primitives: ReadonlyArray<LearnVisualPrimitiveSpec> | undefined,
): LearnDataFigureSpec | undefined => {
  if (question.figureId === undefined || primitives === undefined) return undefined;
  const match = primitives.find(
    (primitive): primitive is LearnDataFigureSpec =>
      primitive.kind === "data-figure" && primitive.id === question.figureId,
  );
  if (match === undefined) return undefined;
  // The lesson's revealable explanation can give away the answer to the linked question.
  const { takeaway: _takeaway, ...figure } = match;
  return figure;
};

const toAutoGradableQuestion = (
  node: LearnPretestCandidateNode,
  question: LearnQuizQuestion,
): CandidateQuestion | undefined => {
  if (question.kind !== "single-choice" && question.kind !== "multi-choice") return undefined;
  const questionId = question.id.trim();
  const prompt = question.prompt.trim();
  if (
    questionId.length === 0 ||
    questionId.length > MAX_PRETEST_QUESTION_ID_LENGTH ||
    prompt.length === 0 ||
    prompt.length > MAX_PRETEST_PROMPT_LENGTH
  ) {
    return undefined;
  }
  const options = question.options;
  const rawCorrect = question.correctIndices;
  if (
    options === undefined ||
    options.length < 2 ||
    options.some(
      (option) => option.trim().length === 0 || option.length > MAX_PRETEST_OPTION_LENGTH,
    )
  ) {
    return undefined;
  }
  if (rawCorrect === undefined || rawCorrect.length === 0) return undefined;
  if (
    rawCorrect.some((index) => !Number.isInteger(index) || index < 0 || index >= options.length)
  ) {
    return undefined;
  }
  const correctIndices = normalizeIndices(rawCorrect);
  if (correctIndices.length > LEARN_PRETEST_MAX_SELECTIONS) return undefined;
  if (question.kind === "single-choice" && correctIndices.length !== 1) return undefined;
  const figure = findLinkedFigure(question, node.visualPrimitives);
  return {
    question: {
      nodeSlug: node.slug,
      nodeTitle: node.title.slice(0, 200),
      ...(node.cluster === undefined ? {} : { clusterId: node.cluster }),
      questionId,
      kind: question.kind,
      prompt,
      options,
      ...(figure === undefined ? {} : { figure }),
    },
    correctIndices,
    hasFigure: figure !== undefined,
  };
};

function splitAnswerKey(picked: ReadonlyArray<CandidateQuestion>) {
  return {
    questions: picked.map((entry) => entry.question),
    answerKey: picked.map((entry) => ({
      nodeSlug: entry.question.nodeSlug,
      questionId: entry.question.questionId,
      correctIndices: entry.correctIndices,
    })),
  };
}

function choiceQuestions(node: LearnPretestCandidateNode) {
  const seenQuestionIds = new Set<string>();
  const autoGradable: CandidateQuestion[] = [];
  for (const rawQuestion of node.quiz?.questions ?? []) {
    if (seenQuestionIds.has(rawQuestion.id)) continue;
    const candidate = toAutoGradableQuestion(node, rawQuestion);
    if (candidate === undefined) continue;
    seenQuestionIds.add(rawQuestion.id);
    autoGradable.push(candidate);
  }

  return autoGradable.sort((a, b) => Number(b.hasFigure) - Number(a.hasFigure));
}

export function sampleLearnUnlockCheck(nodes: ReadonlyArray<LearnPretestCandidateNode>) {
  const candidates = nodes.map((node) =>
    node.hasCheck && canTestOutNodeByQuiz(node) ? choiceQuestions(node)[0] : undefined,
  );
  const picked = candidates.filter((candidate) => candidate !== undefined);
  return {
    canUnlock: candidates.map((candidate) => candidate !== undefined),
    available: picked.length > 0 && picked.length === nodes.length,
    ...splitAnswerKey(picked),
  };
}

/** Every question of one check-in, unlike a sample. Undefined when it has too few to show a thing. */
export function wholeLearnCheckIn(node: LearnPretestCandidateNode) {
  if (!node.hasCheck || !canTestOutNodeByQuiz(node)) return undefined;
  const questions = choiceQuestions(node);
  return questions.length < MIN_PRETEST_QUESTIONS ? undefined : splitAnswerKey(questions);
}

const questionKey = (nodeSlug: string, questionId: string) => `${nodeSlug}\0${questionId}`;

/**
 * Deterministically samples 1-2 auto-gradable (`single-choice` / `multi-choice`) questions per
 * quiz-eligible (`memory` / `concept` / untyped `quiz`) node across chapters, capped at 10 total
 * and prioritizing questions linked to a `data-figure`. Returned questions never include answers.
 */
export function sampleLearnPretest(
  nodes: ReadonlyArray<LearnPretestCandidateNode>,
  clusters?: ReadonlyArray<Pick<LearnCluster, "id">>,
): LearnPretestSample {
  const handsOnSlugs: string[] = [];
  const buckets: NodeBucket[] = [];

  for (const node of nodes) {
    const eligible =
      node.hasCheck &&
      canTestOutNodeByQuiz({
        cognitiveType: node.cognitiveType,
        kind: node.kind,
        readiness: node.readiness,
      });
    if (eligible) {
      const ordered = choiceQuestions(node);
      if (ordered.length > 0) {
        buckets.push({
          clusterKey: node.cluster ?? "__default__",
          questions: ordered.slice(0, MAX_PRETEST_QUESTIONS_PER_NODE),
          hasFigureQuestion: ordered.some((entry) => entry.hasFigure),
        });
      }
    } else if (
      node.hasCheck &&
      node.role !== "side" &&
      (node.cognitiveType === "procedure" ||
        node.cognitiveType === "design" ||
        (node.cognitiveType === undefined && node.kind !== "quiz" && node.kind !== "article"))
    ) {
      handsOnSlugs.push(node.slug);
    }
  }

  // Group buckets by cluster in course cluster order so sampling spans chapters evenly.
  const byCluster = new Map<string, NodeBucket[]>();
  for (const cluster of clusters ?? []) byCluster.set(cluster.id, []);
  for (const bucket of buckets) {
    const group = byCluster.get(bucket.clusterKey);
    if (group) group.push(bucket);
    else byCluster.set(bucket.clusterKey, [bucket]);
  }
  for (const group of byCluster.values()) {
    group.sort((a, b) => Number(b.hasFigureQuestion) - Number(a.hasFigureQuestion));
  }
  const picked: CandidateQuestion[] = [];
  for (let pass = 0; pass < MAX_PRETEST_QUESTIONS_PER_NODE; pass += 1) {
    if (picked.length >= MAX_PRETEST_QUESTIONS) break;
    const maxNodesInCluster = Math.max(
      0,
      ...[...byCluster.values()].map((clusterBuckets) => clusterBuckets.length),
    );
    for (let nodeIndex = 0; nodeIndex < maxNodesInCluster; nodeIndex += 1) {
      if (picked.length >= MAX_PRETEST_QUESTIONS) break;
      for (const clusterBuckets of byCluster.values()) {
        if (picked.length >= MAX_PRETEST_QUESTIONS) break;
        const bucket = clusterBuckets[nodeIndex];
        const candidate = bucket?.questions[pass];
        if (candidate !== undefined) {
          picked.push(candidate);
        }
      }
    }
  }

  if (picked.length < MIN_PRETEST_QUESTIONS) {
    return {
      available: false,
      questions: [],
      answerKey: [],
      eligibleNodeCount: buckets.length,
      handsOnSlugs,
    };
  }

  return {
    available: true,
    ...splitAnswerKey(picked),
    eligibleNodeCount: buckets.length,
    handsOnSlugs,
  };
}

/**
 * Deterministically grades learner pretest answers against the server's sampled answer key.
 * A sampled node qualifies for test-out only when its sampled questions score >= 0.9 unassisted
 * (all sampled questions for that node answered correctly).
 */
export function gradeLearnPretest(
  sample: Pick<LearnPretestSample, "answerKey">,
  answers: ReadonlyArray<LearnPretestAnswer>,
): LearnPretestGrading {
  const answersByKey = new Map<string, ReadonlyArray<number>>();
  for (const answer of answers) {
    answersByKey.set(
      questionKey(answer.nodeSlug, answer.questionId),
      normalizeIndices(answer.selectedIndices),
    );
  }

  let correctCount = 0;
  const nodeOrder: string[] = [];
  const nodeTallies = new Map<string, { correct: number; total: number }>();

  for (const entry of sample.answerKey) {
    const selected = answersByKey.get(questionKey(entry.nodeSlug, entry.questionId)) ?? [];
    const correct = sameIndexSet(selected, entry.correctIndices);
    if (correct) correctCount += 1;
    const existing = nodeTallies.get(entry.nodeSlug);
    if (existing === undefined) {
      nodeOrder.push(entry.nodeSlug);
      nodeTallies.set(entry.nodeSlug, { correct: correct ? 1 : 0, total: 1 });
    } else {
      existing.total += 1;
      if (correct) existing.correct += 1;
    }
  }

  const totalCount = sample.answerKey.length;
  const score = totalCount === 0 ? 0 : correctCount / totalCount;
  const nodeScores = new Map<string, number>();
  const qualifiedNodeSlugs = nodeOrder.filter((slug) => {
    const tally = nodeTallies.get(slug);
    if (tally === undefined || tally.total === 0) return false;
    const nodeScore = tally.correct / tally.total;
    nodeScores.set(slug, nodeScore);
    return nodeScore >= LEARN_MASTERY_QUIZ_THRESHOLD;
  });

  return {
    score,
    correctCount,
    totalCount,
    qualifiedNodeSlugs,
    nodeScores,
  };
}
