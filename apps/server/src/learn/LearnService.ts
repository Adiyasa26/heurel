import type {
  LearnCheckResult,
  LearnCheckSpec,
  LearnFsrsState,
  LearnGetTreeInput,
  LearnInitStarterCourseInput,
  LearnMistakeCategory,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnNodeRole,
  LearnNodeStatus,
  LearnPatchRecord,
  LearnProposePatchInput,
  LearnReadNodeInput,
  LearnRecordExternalCheckInput,
  LearnRecordMistakeInput,
  LearnRecordReviewInput,
  LearnRequestHintInput,
  LearnResolveMistakeInput,
  LearnResolvePatchInput,
  LearnRunCheckInput,
  LearnSessionHandoff,
  LearnSetDepthInput,
  LearnTreeSnapshot,
  LearnTwinRep,
  LearnVerifierKind,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { computeFsrsRetrievability, isFsrsDue, reviewFsrsCard } from "@t3tools/shared/learnFsrs";
import {
  buildLearnHintLadder,
  deriveLearnCourseId,
  deriveLearnCue,
  deriveLearnSheet,
  deriveLearnTreeStatuses,
  learnHintCreatesTwinRep,
  type LearnNodeSource,
  type LearnProjection,
  nextLearnHintLevel,
  nextLearnSlug,
  parseLearnNodeMarkdown,
  parseLearnTreeJson,
  parseLearningTreeMarkdown,
  projectLearnNodeMaterial,
  resolveLearnRecommendedGoal,
  settleLearnTwinRep,
} from "@t3tools/shared/learnTree";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import {
  LearnCourseExistsError,
  LearnCourseIdMismatchError,
  LearnCourseNotFoundError,
  type LearnError,
  LearnInvalidRequestError,
  LearnNodeNotFoundError,
  LearnPatchConflictError,
  LearnPatchNotFoundError,
  LearnPathEscapeError,
  LearnStorageError,
} from "./LearnErrors.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import { learnStarterCourseFiles, learnStarterWorkspaceFiles } from "./LearnStarterCourse.ts";
import * as LearnVerifierRunner from "./LearnVerifierRunner.ts";

const CHECK_HISTORY_LIMIT = 20;
const DEFAULT_REQUIRED_CLEAN_REPS = 2;
const REVEAL_HINT_LEVEL = 4;
const REVEAL_MISTAKE_TAG = "hint-reveal";

export class LearnService extends Context.Service<
  LearnService,
  {
    readonly getTree: (input: LearnGetTreeInput) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    readonly readNode: (input: LearnReadNodeInput) => Effect.Effect<LearnNodeDocument, LearnError>;
    /** Records a pending proposal; nothing changes until someone accepts it. */
    readonly proposePatch: (
      input: LearnProposePatchInput,
    ) => Effect.Effect<LearnPatchRecord, LearnError>;
    readonly resolvePatch: (
      input: LearnResolvePatchInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    /** Reveals one more rung; the fragment rung also issues the node's twin rep. */
    readonly requestHint: (
      input: LearnRequestHintInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    readonly runCheck: (input: LearnRunCheckInput) => Effect.Effect<LearnNodeDocument, LearnError>;
    /** Writes the starter course into a workspace with no `course/` yet. */
    readonly initStarterCourse: (
      input: LearnInitStarterCourseInput,
    ) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    readonly setDepth: (input: LearnSetDepthInput) => Effect.Effect<LearnTreeSnapshot, LearnError>;
    readonly recordReview: (
      input: LearnRecordReviewInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    readonly recordMistake: (
      input: LearnRecordMistakeInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    readonly resolveMistake: (
      input: LearnResolveMistakeInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
    readonly recordExternalCheck: (
      input: LearnRecordExternalCheckInput,
    ) => Effect.Effect<LearnNodeDocument, LearnError>;
  }
>()("t3/learn/LearnService") {}

interface CourseNode {
  readonly slug: string;
  readonly title: string;
  readonly parentSlug?: string | undefined;
  readonly prerequisites?: ReadonlyArray<string> | undefined;
  readonly role?: LearnNodeRole | undefined;
  readonly tier?: number | undefined;
  readonly targetApp?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly isOverlaySplit: boolean;
  readonly source: LearnNodeSource;
}

interface Course {
  readonly id: string;
  readonly title: string;
  readonly goal?: string | undefined;
  readonly recommendedGoal?: string | undefined;
  readonly targetApp?: string | undefined;
  readonly verifierKind?: LearnVerifierKind | undefined;
  readonly nodes: ReadonlyArray<CourseNode>;
}

interface AssembledNode extends CourseNode {
  readonly childrenSlugs: ReadonlyArray<string>;
  readonly projection: LearnProjection;
  readonly checkSpec?: LearnCheckSpec | undefined;
  readonly hasCheck: boolean;
  readonly patches: ReadonlyArray<LearnPatchRecord>;
  readonly status: LearnNodeStatus;
}

interface Assembled {
  readonly course: Course;
  readonly workspace: LearnOverlayService.LearnWorkspace;
  readonly patches: ReadonlyArray<LearnPatchRecord>;
  readonly progress: LearnOverlayService.LearnProgress;
  readonly nodes: ReadonlyArray<AssembledNode>;
  readonly bySlug: ReadonlyMap<string, AssembledNode>;
}

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";
const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));

const nodeProgress = (progress: LearnOverlayService.LearnProgress, slug: string) =>
  progress.nodes[slug] ?? { hintLevel: 0 as const, checkHistory: [] };

const splitChildren = (
  upstream: ReadonlyArray<CourseNode>,
  patches: ReadonlyArray<LearnPatchRecord>,
): ReadonlyArray<CourseNode> => {
  const known = new Set(upstream.map((node) => node.slug));
  const children: CourseNode[] = [];
  for (const patch of patches) {
    if (patch.status !== "accepted" || patch.op.op !== "split") continue;
    const op = patch.op;
    if (known.has(op.childSlug) || !known.has(patch.nodeSlug)) continue;
    known.add(op.childSlug);
    children.push({
      slug: op.childSlug,
      title: op.childTitle,
      parentSlug: patch.nodeSlug,
      role: "side",
      isOverlaySplit: true,
      source: {
        title: op.childTitle,
        material: op.childMaterial,
        sheet: op.childSheet ?? deriveLearnSheet(op.childMaterial),
        cue: op.childCue ?? deriveLearnCue(op.childMaterial, op.childTitle),
        hints: [],
        checkSpec: op.checkSpec,
      },
    });
  }
  return children;
};

const liveFsrs = (fsrs: LearnFsrsState | undefined, nowIso: string): LearnFsrsState | undefined =>
  fsrs === undefined
    ? undefined
    : {
        ...fsrs,
        retrievability: computeFsrsRetrievability(fsrs, nowIso),
        isDue: isFsrsDue(fsrs, nowIso),
      };

const upsertActiveMistake = (
  mistakes: ReadonlyArray<LearnMistakeEntry>,
  entry: {
    readonly id: string;
    readonly nodeSlug: string;
    readonly category: LearnMistakeCategory;
    readonly summary: string;
    readonly detail?: string | undefined;
    readonly matchTag?: string | undefined;
    readonly requiredCleanReps?: number | undefined;
    readonly nowIso: string;
  },
): ReadonlyArray<LearnMistakeEntry> => {
  const summary = entry.summary.trim().slice(0, 500) || `Mistake on ${entry.nodeSlug}`;
  const detail = entry.detail?.trim() ? entry.detail.trim().slice(0, 4_000) : undefined;
  const tagMarker = entry.matchTag === undefined ? undefined : `tag:${entry.matchTag}`;
  const existingIndex = mistakes.findIndex(
    (candidate) =>
      candidate.nodeSlug === entry.nodeSlug &&
      candidate.status !== "resolved" &&
      (candidate.summary === summary ||
        (tagMarker !== undefined && candidate.detail?.startsWith(tagMarker) === true)),
  );
  if (existingIndex !== -1) {
    const existing = mistakes[existingIndex]!;
    const next: LearnMistakeEntry = {
      ...existing,
      category: entry.category,
      summary,
      ...(detail !== undefined
        ? { detail }
        : existing.detail === undefined
          ? {}
          : { detail: existing.detail }),
      status: "active",
      cleanReps: 0,
      requiredCleanReps: entry.requiredCleanReps ?? existing.requiredCleanReps,
      updatedAt: entry.nowIso,
    };
    return mistakes.map((item, idx) => (idx === existingIndex ? next : item));
  }
  return [
    ...mistakes,
    {
      id: entry.id,
      nodeSlug: entry.nodeSlug,
      category: entry.category,
      summary,
      ...(detail === undefined ? {} : { detail }),
      status: "active",
      cleanReps: 0,
      requiredCleanReps: entry.requiredCleanReps ?? DEFAULT_REQUIRED_CLEAN_REPS,
      createdAt: entry.nowIso,
      updatedAt: entry.nowIso,
    },
  ];
};

const advanceNodeMistakesOnCleanPass = (
  mistakes: ReadonlyArray<LearnMistakeEntry>,
  nodeSlug: string,
  nowIso: string,
): ReadonlyArray<LearnMistakeEntry> =>
  mistakes.map((mistake) => {
    if (mistake.nodeSlug !== nodeSlug || mistake.status === "resolved") return mistake;
    const cleanReps = mistake.cleanReps + 1;
    const status = cleanReps >= mistake.requiredCleanReps ? "resolved" : "retrying";
    return { ...mistake, cleanReps, status, updatedAt: nowIso };
  });

const assemble = (
  course: Course,
  workspace: LearnOverlayService.LearnWorkspace,
  patches: ReadonlyArray<LearnPatchRecord>,
  progress: LearnOverlayService.LearnProgress,
): Assembled => {
  const all = [...course.nodes, ...splitChildren(course.nodes, patches)];
  const childrenOf = new Map<string, string[]>();
  for (const node of all) {
    if (node.parentSlug === undefined) continue;
    childrenOf.set(node.parentSlug, [...(childrenOf.get(node.parentSlug) ?? []), node.slug]);
  }
  const partial = all.map((node) => {
    const nodePatches = patches.filter((patch) => patch.nodeSlug === node.slug);
    const projection = projectLearnNodeMaterial(
      node.source.material,
      nodePatches.filter((patch) => patch.status === "accepted"),
    );
    const checkSpec = projection.attachedCheckSpec ?? node.source.checkSpec;
    const verifierKind =
      node.verifierKind ?? (checkSpec !== undefined ? ("shell" as const) : undefined);
    const hasCheck =
      checkSpec !== undefined ||
      verifierKind === "visual-uia" ||
      verifierKind === "file" ||
      verifierKind === "hybrid";
    return {
      ...node,
      verifierKind,
      childrenSlugs: childrenOf.get(node.slug) ?? [],
      projection,
      checkSpec,
      hasCheck,
      patches: nodePatches,
    };
  });
  const statuses = deriveLearnTreeStatuses(
    partial.map((node) => {
      const state = nodeProgress(progress, node.slug);
      return {
        slug: node.slug,
        parentSlug: node.parentSlug,
        prerequisites: node.prerequisites,
        role: node.role,
        isOverlaySplit: node.isOverlaySplit,
        hasCheck: node.hasCheck,
        checkPassed: state.lastCheck?.passed === true,
        hintLevel: state.hintLevel,
        twinRep: state.twinRep,
      };
    }),
  );
  const nodes = partial.map((node): AssembledNode => ({
    ...node,
    status: statuses.get(node.slug) ?? "active",
  }));
  return {
    course,
    workspace,
    patches,
    progress,
    nodes,
    bySlug: new Map(nodes.map((node) => [node.slug, node])),
  };
};

export const normalizeExercisePath = (raw: string | undefined): string | undefined => {
  const normalized = raw
    ?.trim()
    .replaceAll("\\", "/")
    .replace(/^(?:\.\/)+/, "");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) return undefined;
  const segments = normalized.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.length === 0 || segments.includes("..")) return undefined;
  return segments.join("/");
};

const toDocument = (state: Assembled, node: AssembledNode, nowIso: string): LearnNodeDocument => {
  const progress = nodeProgress(state.progress, node.slug);
  const exercisePath = normalizeExercisePath(node.source.exercise);
  const applied = new Set(node.projection.appliedPatchIds);
  const orphaned = new Set(node.projection.orphanedPatchIds);
  const fsrs = liveFsrs(progress.fsrs, nowIso);
  const completedStepIds = new Set(progress.completedStepIds ?? []);
  const steps = node.source.steps?.map((step) => ({
    ...step,
    done: step.done || completedStepIds.has(step.id),
  }));
  const nodeMistakes = (state.progress.mistakes ?? []).filter(
    (mistake) => mistake.nodeSlug === node.slug,
  );
  return {
    courseId: state.course.id,
    slug: node.slug,
    title: node.title,
    ...(node.parentSlug === undefined ? {} : { parentSlug: node.parentSlug }),
    childrenSlugs: node.childrenSlugs,
    status: node.status,
    ...(node.role === undefined ? {} : { role: node.role }),
    hasCheck: node.hasCheck,
    zoomContent: {
      material: node.projection.material,
      sheet: node.source.sheet,
      cue: node.source.cue,
    },
    baseMaterial: node.source.material,
    activePatches: node.patches.filter((patch) => applied.has(patch.id)),
    pendingProposals: node.patches.filter((patch) => patch.status === "pending"),
    orphanedPatches: node.patches.filter(
      (patch) => patch.status === "orphaned" || orphaned.has(patch.id),
    ),
    ...(node.checkSpec === undefined ? {} : { checkSpec: node.checkSpec }),
    hintLevel: progress.hintLevel,
    hints: buildLearnHintLadder(node.source).slice(0, progress.hintLevel),
    ...(progress.twinRep === undefined ? {} : { twinRep: progress.twinRep }),
    ...(progress.lastCheck === undefined ? {} : { lastCheck: progress.lastCheck }),
    ...(exercisePath === undefined ? {} : { exercisePath }),
    ...(node.prerequisites === undefined || node.prerequisites.length === 0
      ? {}
      : { prerequisites: node.prerequisites }),
    ...(steps === undefined || steps.length === 0 ? {} : { steps }),
    ...(node.targetApp === undefined ? {} : { targetApp: node.targetApp }),
    ...(node.verifierKind === undefined ? {} : { verifierKind: node.verifierKind }),
    ...(fsrs === undefined ? {} : { fsrs }),
    ...(nodeMistakes.length === 0 ? {} : { mistakes: nodeMistakes }),
    ...(progress.lastCheckCriteria === undefined
      ? {}
      : { lastCheckCriteria: progress.lastCheckCriteria }),
  };
};

const defaultActiveSlug = (state: Assembled) =>
  state.progress.activeNodeSlug !== undefined && state.bySlug.has(state.progress.activeNodeSlug)
    ? state.progress.activeNodeSlug
    : (nextLearnSlug(state.nodes, { recommendedGoal: state.course.recommendedGoal }) ?? undefined);

/** Accepted patches whose anchor no longer resolves become orphaned, so they stay visible. */
const markOrphans = (state: Assembled): ReadonlyArray<LearnPatchRecord> => {
  const orphaned = new Set(state.nodes.flatMap((node) => node.projection.orphanedPatchIds));
  return orphaned.size === 0
    ? state.patches
    : state.patches.map((patch) =>
        orphaned.has(patch.id) && patch.status === "accepted"
          ? { ...patch, status: "orphaned" as const }
          : patch,
      );
};

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const verifier = yield* LearnVerifierRunner.LearnVerifierRunner;
  // One writer at a time keeps read-modify-write of the overlay files whole across clients.
  const writes = yield* Semaphore.make(1);
  const locked = writes.withPermits(1);

  const random = yield* SecureRandom.SecureRandom;
  const now = Effect.map(DateTime.now, DateTime.formatIso);

  const readOptional = (filePath: string) =>
    fileSystem.readFileString(filePath).pipe(
      Effect.map((text): string | undefined => text),
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause)
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: filePath, cause })),
      }),
    );

  const loadCourse = Effect.fn("LearnService.loadCourse")(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    requestedCourseId: string | undefined,
  ) {
    const treeJson = yield* readOptional(path.join(workspace.courseDir, "tree.json"));
    const treeMarkdown = yield* readOptional(path.join(workspace.courseDir, "LEARNING_TREE.md"));
    const fromJson =
      treeJson === undefined
        ? null
        : parseLearnTreeJson(Option.getOrUndefined(decodeJson(treeJson)));
    const fromMarkdown =
      treeMarkdown === undefined ? undefined : parseLearningTreeMarkdown(treeMarkdown);
    const tree = fromJson ?? fromMarkdown;
    if (tree === undefined) {
      return yield* new LearnCourseNotFoundError({ courseDir: workspace.courseDir });
    }
    const id = deriveLearnCourseId({ workspaceRoot: workspace.root, metadataId: tree.courseId });
    if (requestedCourseId !== undefined && requestedCourseId !== id) {
      return yield* new LearnCourseIdMismatchError({ requested: requestedCourseId, actual: id });
    }
    const courseGoal = tree.goal ?? fromMarkdown?.goal;
    const courseRecommendedGoal = tree.recommendedGoal ?? fromMarkdown?.recommendedGoal;
    const courseTargetApp = tree.targetApp ?? fromMarkdown?.targetApp;
    const courseVerifierKind = tree.verifierKind ?? fromMarkdown?.verifierKind;
    const nodes = yield* Effect.forEach(
      tree.entries,
      Effect.fnUntraced(function* (entry) {
        // Slugs are validated by the parser, so each one names a folder directly under nodes/.
        const nodeDir = path.join(workspace.courseDir, "nodes", entry.slug);
        const material = (yield* readOptional(path.join(nodeDir, "material.md"))) ?? "";
        const source = parseLearnNodeMarkdown(material, {
          sheet: yield* readOptional(path.join(nodeDir, "sheet.md")),
          cue: yield* readOptional(path.join(nodeDir, "cue.md")),
        });
        const mergedPrerequisites = [
          ...new Set([...(entry.prerequisites ?? []), ...(source.prerequisites ?? [])]),
        ].filter((prereq) => prereq !== entry.slug);
        const role = source.role ?? entry.role;
        const tier = source.tier ?? entry.tier;
        const targetApp = source.targetApp ?? entry.targetApp ?? courseTargetApp;
        const verifierKind = source.verifierKind ?? entry.verifierKind ?? courseVerifierKind;
        return {
          slug: entry.slug,
          title: entry.title || source.title || entry.slug,
          parentSlug: entry.parentSlug,
          ...(mergedPrerequisites.length === 0 ? {} : { prerequisites: mergedPrerequisites }),
          ...(role === undefined ? {} : { role }),
          ...(tier === undefined ? {} : { tier }),
          ...(targetApp === undefined ? {} : { targetApp }),
          ...(verifierKind === undefined ? {} : { verifierKind }),
          isOverlaySplit: false,
          source,
        } satisfies CourseNode;
      }),
      { concurrency: 8 },
    );
    return {
      id,
      title: tree.title ?? fromMarkdown?.title ?? id,
      ...(courseGoal === undefined ? {} : { goal: courseGoal }),
      ...(courseRecommendedGoal === undefined ? {} : { recommendedGoal: courseRecommendedGoal }),
      ...(courseTargetApp === undefined ? {} : { targetApp: courseTargetApp }),
      ...(courseVerifierKind === undefined ? {} : { verifierKind: courseVerifierKind }),
      nodes,
    } satisfies Course;
  });

  const load = Effect.fn("LearnService.load")(function* (input: {
    readonly workspaceRoot: string;
    readonly courseId?: string | undefined;
  }) {
    const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot);
    const course = yield* loadCourse(workspace, input.courseId);
    const patches = yield* overlay.readPatches(workspace, course.id);
    const progress = yield* overlay.readProgress(workspace, course.id);
    return assemble(course, workspace, patches, progress);
  });

  const requireNode = (state: Assembled, nodeSlug: string) => {
    const node = state.bySlug.get(nodeSlug);
    return node === undefined
      ? Effect.fail(new LearnNodeNotFoundError({ courseId: state.course.id, nodeSlug }))
      : Effect.succeed(node);
  };

  const snapshot = Effect.fn("LearnService.snapshot")(function* (state: Assembled) {
    const updatedAt = yield* now;
    const activeNodeSlug = defaultActiveSlug(state);
    const recommendedGoal =
      resolveLearnRecommendedGoal(state.nodes, state.course.recommendedGoal) ?? undefined;
    const docs = state.nodes.map((node) => ({ node, doc: toDocument(state, node, updatedAt) }));
    const dueReviewSlugs = docs
      .filter(({ node, doc }) => node.status === "owned" && doc.fsrs?.isDue === true)
      .toSorted((a, b) => (a.doc.fsrs?.retrievability ?? 1) - (b.doc.fsrs?.retrievability ?? 1))
      .map(({ node }) => node.slug);
    return {
      courseId: state.course.id,
      title: state.course.title,
      workspaceRoot: state.workspace.root,
      courseDir: state.workspace.courseDir,
      ...(activeNodeSlug === undefined ? {} : { activeNodeSlug }),
      nodes: docs.map(({ node, doc }) => ({
        slug: node.slug,
        title: node.title,
        ...(node.parentSlug === undefined ? {} : { parentSlug: node.parentSlug }),
        childrenSlugs: node.childrenSlugs,
        status: node.status,
        ...(node.role === undefined ? {} : { role: node.role }),
        hasCheck: doc.hasCheck,
        isOverlaySplit: node.isOverlaySplit,
        pendingProposalCount: doc.pendingProposals.length,
        orphanedPatchCount: doc.orphanedPatches.length,
        hasPendingTwinRep: doc.twinRep?.status === "pending",
        ...(doc.zoomContent.cue ? { cue: doc.zoomContent.cue } : {}),
        ...(node.prerequisites === undefined || node.prerequisites.length === 0
          ? {}
          : { prerequisites: node.prerequisites }),
        // Only an authored tier pins a row; clients derive the rest from prerequisites.
        ...(node.tier === undefined ? {} : { tier: node.tier }),
        ...(doc.fsrs === undefined ? {} : { fsrs: doc.fsrs }),
        mistakeCount: (doc.mistakes ?? []).filter((mistake) => mistake.status !== "resolved")
          .length,
        ...(node.verifierKind === undefined ? {} : { verifierKind: node.verifierKind }),
        ...(node.targetApp === undefined ? {} : { targetApp: node.targetApp }),
        ...(doc.steps === undefined
          ? {}
          : {
              stepCount: doc.steps.length,
              completedStepCount: doc.steps.filter((step) => step.done).length,
            }),
      })),
      updatedAt,
      ...(state.course.goal === undefined ? {} : { goal: state.course.goal }),
      ...(recommendedGoal === undefined ? {} : { recommendedGoal }),
      ...(state.course.targetApp === undefined ? {} : { targetApp: state.course.targetApp }),
      ...(state.progress.depth === undefined ? {} : { depth: state.progress.depth }),
      ...(state.course.verifierKind === undefined
        ? {}
        : { verifierKind: state.course.verifierKind }),
      mistakes: state.progress.mistakes ?? [],
      dueReviewSlugs,
      ...(state.progress.lastSessionHandoff === undefined
        ? {}
        : { lastSessionHandoff: state.progress.lastSessionHandoff }),
    } satisfies LearnTreeSnapshot;
  });

  const getTree: LearnService["Service"]["getTree"] = Effect.fn("LearnService.getTree")(
    function* (input) {
      return yield* snapshot(yield* load(input));
    },
  );

  const readNode: LearnService["Service"]["readNode"] = Effect.fn("LearnService.readNode")(
    function* (input) {
      const state = yield* load(input);
      return toDocument(state, yield* requireNode(state, input.nodeSlug), yield* now);
    },
  );

  const proposePatch: LearnService["Service"]["proposePatch"] = Effect.fn(
    "LearnService.proposePatch",
  )(function* (input) {
    const state = yield* load(input);
    yield* requireNode(state, input.nodeSlug);
    if (input.op.op === "split" && state.bySlug.has(input.op.childSlug)) {
      return yield* new LearnInvalidRequestError({
        reason: "split-slug-taken",
        nodeSlug: input.op.childSlug,
      });
    }
    const createdAt = yield* now;
    const record: LearnPatchRecord = {
      id: `patch-${yield* random.uuidV4()}`,
      courseId: state.course.id,
      nodeSlug: input.nodeSlug,
      op: input.op,
      ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
      status: "pending",
      summary: input.summary,
      createdAt,
      updatedAt: createdAt,
    };
    yield* overlay.writePatches(state.workspace, state.course.id, [...state.patches, record]);
    return record;
  }, locked);

  const resolvePatch: LearnService["Service"]["resolvePatch"] = Effect.fn(
    "LearnService.resolvePatch",
  )(function* (input) {
    const state = yield* load(input);
    const patch = state.patches.find((candidate) => candidate.id === input.patchId);
    if (patch === undefined) {
      return yield* new LearnPatchNotFoundError({
        courseId: state.course.id,
        patchId: input.patchId,
      });
    }
    const conflict = new LearnPatchConflictError({
      patchId: patch.id,
      status: patch.status,
      action: input.action,
    });
    const updatedAt = yield* now;
    let next: LearnPatchRecord;
    switch (input.action) {
      case "accept":
        if (patch.status !== "pending") return yield* conflict;
        if (patch.op.op === "split" && state.bySlug.has(patch.op.childSlug)) {
          return yield* new LearnInvalidRequestError({
            reason: "split-slug-taken",
            nodeSlug: patch.op.childSlug,
          });
        }
        next = { ...patch, status: "accepted", updatedAt };
        break;
      case "discard":
        if (patch.status !== "pending") return yield* conflict;
        next = { ...patch, status: "discarded", updatedAt };
        break;
      case "revert":
        if (patch.status !== "accepted" && patch.status !== "orphaned") return yield* conflict;
        next = { ...patch, status: "reverted", updatedAt };
        break;
      case "reanchor":
        if (
          patch.status !== "pending" &&
          patch.status !== "accepted" &&
          patch.status !== "orphaned"
        )
          return yield* conflict;
        if (input.anchor === undefined) {
          return yield* new LearnInvalidRequestError({ reason: "anchor-required" });
        }
        next = {
          ...patch,
          anchor: input.anchor,
          status: patch.status === "orphaned" ? "accepted" : patch.status,
          updatedAt,
        };
        break;
    }
    const patches = state.patches.map((candidate) => (candidate.id === next.id ? next : candidate));
    const updated = assemble(state.course, state.workspace, patches, state.progress);
    const settled = markOrphans(updated);
    yield* overlay.writePatches(state.workspace, state.course.id, settled);
    const final = assemble(state.course, state.workspace, settled, state.progress);
    return toDocument(final, yield* requireNode(final, patch.nodeSlug), updatedAt);
  }, locked);

  const writeProgressAndRead = Effect.fn("LearnService.writeProgressAndRead")(function* (
    state: Assembled,
    progress: LearnOverlayService.LearnProgress,
    slug: string,
    nowIso: string,
  ) {
    yield* overlay.writeProgress(state.workspace, state.course.id, progress);
    const final = assemble(state.course, state.workspace, state.patches, progress);
    return toDocument(final, yield* requireNode(final, slug), nowIso);
  });

  const writeNodeProgress = Effect.fn("LearnService.writeNodeProgress")(function* (
    state: Assembled,
    slug: string,
    nowIso: string,
    update: (current: LearnOverlayService.LearnNodeProgress) => {
      readonly node: LearnOverlayService.LearnNodeProgress;
      readonly mistakes?: ReadonlyArray<LearnMistakeEntry> | undefined;
      readonly lastSessionHandoff?: LearnSessionHandoff | undefined;
    },
  ) {
    const next = update(nodeProgress(state.progress, slug));
    const progress: LearnOverlayService.LearnProgress = {
      ...state.progress,
      activeNodeSlug: slug,
      ...(next.mistakes === undefined ? {} : { mistakes: next.mistakes }),
      ...(next.lastSessionHandoff === undefined
        ? {}
        : { lastSessionHandoff: next.lastSessionHandoff }),
      nodes: { ...state.progress.nodes, [slug]: next.node },
    };
    return yield* writeProgressAndRead(state, progress, slug, nowIso);
  });

  const requestHint: LearnService["Service"]["requestHint"] = Effect.fn("LearnService.requestHint")(
    function* (input) {
      const state = yield* load(input);
      const node = yield* requireNode(state, input.nodeSlug);
      const createdAt = yield* now;
      const twinId = `twin-${yield* random.uuidV4()}`;
      const mistakeId = `mistake-${yield* random.uuidV4()}`;
      return yield* writeNodeProgress(state, node.slug, createdAt, (current) => {
        const hintLevel = nextLearnHintLevel(current.hintLevel);
        const revealed = hintLevel === REVEAL_HINT_LEVEL && current.hintLevel < REVEAL_HINT_LEVEL;
        const twinRep: LearnTwinRep | undefined =
          current.twinRep ??
          (learnHintCreatesTwinRep(hintLevel)
            ? {
                id: twinId,
                nodeSlug: node.slug,
                conceptTag: node.source.twinRep?.conceptTag ?? node.slug,
                prompt:
                  node.source.twinRep?.prompt ??
                  `Close any solution you were shown and solve "${node.title}" again from memory, then run its check.`,
                ...(node.source.twinRep?.checkSpec === undefined
                  ? {}
                  : { checkSpec: node.source.twinRep.checkSpec }),
                status: "pending",
                createdAt,
              }
            : undefined);
        return {
          node: { ...current, hintLevel, ...(twinRep === undefined ? {} : { twinRep }) },
          ...(revealed
            ? {
                mistakes: upsertActiveMistake(state.progress.mistakes ?? [], {
                  id: mistakeId,
                  nodeSlug: node.slug,
                  category: "application",
                  summary: `Needed the full reveal on ${node.title}.`,
                  detail: `tag:${REVEAL_MISTAKE_TAG}`,
                  matchTag: REVEAL_MISTAKE_TAG,
                  nowIso: createdAt,
                }),
              }
            : {}),
          lastSessionHandoff: {
            nodeSlug: node.slug,
            summary: `Revealed hint ${hintLevel}/4 on ${node.title}.`.slice(0, 500),
            updatedAt: createdAt,
          },
        };
      });
    },
    locked,
  );

  const isExerciseFile = (
    workspace: LearnOverlayService.LearnWorkspace,
    exercise: string | undefined,
    filePath: string,
  ) => {
    if (exercise === undefined) return false;
    const relative = path.relative(
      path.resolve(workspace.root, exercise),
      path.resolve(workspace.root, filePath),
    );
    return relative === "";
  };

  const runCheck: LearnService["Service"]["runCheck"] = Effect.fn("LearnService.runCheck")(
    function* (input) {
      const before = yield* load(input);
      const filePath = input.filePath;
      const slug =
        input.nodeSlug ??
        (filePath === undefined
          ? undefined
          : before.nodes.find((node) =>
              isExerciseFile(before.workspace, node.source.exercise, filePath),
            )?.slug) ??
        before.progress.activeNodeSlug;
      if (slug === undefined) {
        return yield* new LearnInvalidRequestError({ reason: "no-node-to-check" });
      }
      const node = yield* requireNode(before, slug);
      const recordProgress = input.recordProgress !== false;
      if (recordProgress && node.status === "locked") {
        return yield* new LearnInvalidRequestError({ reason: "node-locked", nodeSlug: slug });
      }
      const result: LearnCheckResult =
        node.checkSpec === undefined
          ? {
              passed: false,
              exitCode: null,
              output: "",
              truncated: false,
              reasonCode: "no_check",
              usedDirenv: false,
              ranAt: yield* now,
            }
          : yield* verifier.run({
              workspaceRoot: before.workspace.root,
              checkSpec: node.checkSpec,
            });
      if (!recordProgress) return { ...toDocument(before, node, result.ranAt), lastCheck: result };
      const twinRep = nodeProgress(before.progress, slug).twinRep;
      // Rep 2 runs beside every node check so the learner sees its state, passing or not.
      const twinCheck =
        twinRep?.status === "pending" && twinRep.checkSpec !== undefined
          ? yield* verifier.run({
              workspaceRoot: before.workspace.root,
              checkSpec: twinRep.checkSpec,
            })
          : undefined;
      const mistakeId = `mistake-${yield* random.uuidV4()}`;
      // The check ran unlocked; progress is re-read under the lock so concurrent writes survive.
      return yield* locked(
        Effect.gen(function* () {
          const state = yield* load(input);
          const lockedNode = yield* requireNode(state, slug);
          return yield* writeNodeProgress(state, slug, result.ranAt, (current) => {
            const settled =
              current.twinRep === undefined
                ? undefined
                : settleLearnTwinRep(current.twinRep, {
                    nodeCheckPassed: result.passed,
                    twinCheck,
                  });
            const twinFailure =
              settled?.status === "pending" && twinCheck?.passed === false ? twinCheck : undefined;
            const isCleanUnassistedPass =
              result.passed && (current.hintLevel <= 2 || settled?.status === "passed");
            const fsrs = isCleanUnassistedPass
              ? reviewFsrsCard(current.fsrs, 3, result.ranAt)
              : current.fsrs;
            const existingMistakes = state.progress.mistakes ?? [];
            const misconception =
              !result.passed && result.misconceptionTag !== undefined
                ? { run: result, tag: result.misconceptionTag }
                : twinFailure?.misconceptionTag === undefined
                  ? undefined
                  : { run: twinFailure, tag: twinFailure.misconceptionTag };
            const mistakes =
              misconception !== undefined
                ? upsertActiveMistake(existingMistakes, {
                    id: mistakeId,
                    nodeSlug: slug,
                    category: "concept",
                    summary: misconception.run.feedback ?? `Misconception: ${misconception.tag}`,
                    detail: `tag:${misconception.tag}${
                      misconception.run.output.trim() ? `\n${misconception.run.output.trim()}` : ""
                    }`,
                    matchTag: misconception.tag,
                    nowIso: result.ranAt,
                  })
                : isCleanUnassistedPass
                  ? advanceNodeMistakesOnCleanPass(existingMistakes, slug, result.ranAt)
                  : existingMistakes;
            const handoffSummary = !result.passed
              ? `Check failed on ${lockedNode.title}${
                  result.misconceptionTag === undefined ? "" : ` (${result.misconceptionTag})`
                }.`
              : twinFailure !== undefined
                ? `Passed check on ${lockedNode.title}, but Rep 2 (Twin-Rep) failed${
                    twinFailure.misconceptionTag === undefined
                      ? ""
                      : ` (${twinFailure.misconceptionTag})`
                  }.`
                : `Passed check on ${lockedNode.title}.`;
            return {
              node: {
                ...current,
                lastCheck: result,
                ...(fsrs === undefined ? {} : { fsrs }),
                checkHistory: [
                  ...current.checkHistory,
                  {
                    ranAt: result.ranAt,
                    passed: result.passed,
                    ...(result.reasonCode === undefined ? {} : { reasonCode: result.reasonCode }),
                    ...(result.misconceptionTag === undefined
                      ? {}
                      : { misconceptionTag: result.misconceptionTag }),
                  },
                ].slice(-CHECK_HISTORY_LIMIT),
                ...(settled === undefined ? {} : { twinRep: settled }),
              },
              mistakes,
              lastSessionHandoff: {
                nodeSlug: slug,
                summary: handoffSummary.slice(0, 500),
                updatedAt: result.ranAt,
              },
            };
          });
        }),
      );
    },
  );

  const setDepth: LearnService["Service"]["setDepth"] = Effect.fn("LearnService.setDepth")(
    function* (input) {
      const state = yield* load(input);
      const progress: LearnOverlayService.LearnProgress = {
        ...state.progress,
        depth: input.depth,
      };
      yield* overlay.writeProgress(state.workspace, state.course.id, progress);
      return yield* snapshot(assemble(state.course, state.workspace, state.patches, progress));
    },
    locked,
  );

  const recordReview: LearnService["Service"]["recordReview"] = Effect.fn(
    "LearnService.recordReview",
  )(function* (input) {
    const state = yield* load(input);
    const node = yield* requireNode(state, input.nodeSlug);
    if (node.status !== "owned") {
      return yield* new LearnInvalidRequestError({ reason: "node-not-owned", nodeSlug: node.slug });
    }
    const nowIso = yield* now;
    return yield* writeNodeProgress(state, node.slug, nowIso, (current) => ({
      node: {
        ...current,
        fsrs: reviewFsrsCard(current.fsrs, input.rating, nowIso),
      },
      lastSessionHandoff: {
        nodeSlug: node.slug,
        summary: `Reviewed ${node.title} (rating ${input.rating}/4).`.slice(0, 500),
        updatedAt: nowIso,
      },
    }));
  }, locked);

  const recordMistake: LearnService["Service"]["recordMistake"] = Effect.fn(
    "LearnService.recordMistake",
  )(function* (input) {
    const state = yield* load(input);
    const node = yield* requireNode(state, input.nodeSlug);
    const nowIso = yield* now;
    const mistakeId = `mistake-${yield* random.uuidV4()}`;
    const mistakes = upsertActiveMistake(state.progress.mistakes ?? [], {
      id: mistakeId,
      nodeSlug: node.slug,
      category: input.category,
      summary: input.summary,
      detail: input.detail,
      requiredCleanReps: input.requiredCleanReps,
      nowIso,
    });
    const progress: LearnOverlayService.LearnProgress = {
      ...state.progress,
      activeNodeSlug: node.slug,
      mistakes,
    };
    return yield* writeProgressAndRead(state, progress, node.slug, nowIso);
  }, locked);

  const resolveMistake: LearnService["Service"]["resolveMistake"] = Effect.fn(
    "LearnService.resolveMistake",
  )(function* (input) {
    const state = yield* load(input);
    const existing = state.progress.mistakes ?? [];
    const target = existing.find((candidate) => candidate.id === input.mistakeId);
    if (target === undefined) {
      return yield* new LearnPatchNotFoundError({
        courseId: state.course.id,
        patchId: input.mistakeId,
      });
    }
    const nowIso = yield* now;
    const updated: LearnMistakeEntry =
      input.action === "resolve"
        ? {
            ...target,
            status: "resolved",
            cleanReps: Math.max(target.cleanReps, target.requiredCleanReps),
            updatedAt: nowIso,
          }
        : {
            ...target,
            status: "active",
            cleanReps: 0,
            updatedAt: nowIso,
          };
    const mistakes = existing.map((candidate) =>
      candidate.id === input.mistakeId ? updated : candidate,
    );
    const progress: LearnOverlayService.LearnProgress = {
      ...state.progress,
      mistakes,
    };
    return yield* writeProgressAndRead(state, progress, target.nodeSlug, nowIso);
  }, locked);

  const recordExternalCheck: LearnService["Service"]["recordExternalCheck"] = Effect.fn(
    "LearnService.recordExternalCheck",
  )(function* (input) {
    const state = yield* load(input);
    const node = yield* requireNode(state, input.nodeSlug);
    if (node.status === "locked") {
      return yield* new LearnInvalidRequestError({ reason: "node-locked", nodeSlug: node.slug });
    }
    const ranAt = yield* now;
    const mistakeId = `mistake-${yield* random.uuidV4()}`;
    const result: LearnCheckResult = {
      passed: input.passed,
      exitCode: input.passed ? 0 : 1,
      output: input.summary,
      truncated: false,
      ...(input.passed ? {} : { reasonCode: "exit_nonzero" as const }),
      ...(input.misconceptionTag === undefined ? {} : { misconceptionTag: input.misconceptionTag }),
      ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
      usedDirenv: false,
      ranAt,
    };
    return yield* writeNodeProgress(state, node.slug, ranAt, (current) => {
      const settled =
        current.twinRep === undefined
          ? undefined
          : // An external verifier judges the work as it stands, Rep 2 included, in one verdict.
            settleLearnTwinRep(current.twinRep, {
              nodeCheckPassed: input.passed,
              twinCheck: result,
            });
      const isCleanUnassistedPass =
        input.passed && (current.hintLevel <= 2 || settled?.status === "passed");
      const fsrs = isCleanUnassistedPass ? reviewFsrsCard(current.fsrs, 3, ranAt) : current.fsrs;
      const existingMistakes = state.progress.mistakes ?? [];
      const failedCriteria = (input.criteria ?? [])
        .filter((criterion) => !criterion.passed)
        .map((criterion) =>
          criterion.detail ? `${criterion.label}: ${criterion.detail}` : criterion.label,
        );
      const detailParts = [
        ...(input.misconceptionTag === undefined ? [] : [`tag:${input.misconceptionTag}`]),
        ...failedCriteria,
        ...(input.summary.trim() ? [input.summary.trim()] : []),
      ];
      const mistakes =
        !input.passed &&
        (input.misconceptionTag !== undefined || input.mistakeCategory !== undefined)
          ? upsertActiveMistake(existingMistakes, {
              id: mistakeId,
              nodeSlug: node.slug,
              category: input.mistakeCategory ?? "concept",
              summary:
                input.feedback?.trim() ||
                input.summary.trim() ||
                (input.misconceptionTag
                  ? `Misconception: ${input.misconceptionTag}`
                  : `Check failed on ${node.title}`),
              detail: detailParts.length > 0 ? detailParts.join("\n") : undefined,
              matchTag: input.misconceptionTag,
              nowIso: ranAt,
            })
          : isCleanUnassistedPass
            ? advanceNodeMistakesOnCleanPass(existingMistakes, node.slug, ranAt)
            : existingMistakes;
      const handoffSummary =
        input.summary.trim() ||
        (input.passed
          ? `Passed external check on ${node.title}.`
          : `External check failed on ${node.title}.`);
      return {
        node: {
          ...current,
          lastCheck: result,
          ...(fsrs === undefined ? {} : { fsrs }),
          ...(input.criteria === undefined ? {} : { lastCheckCriteria: input.criteria }),
          checkHistory: [
            ...current.checkHistory,
            {
              ranAt,
              passed: input.passed,
              ...(result.reasonCode === undefined ? {} : { reasonCode: result.reasonCode }),
              ...(result.misconceptionTag === undefined
                ? {}
                : { misconceptionTag: result.misconceptionTag }),
            },
          ].slice(-CHECK_HISTORY_LIMIT),
          ...(settled === undefined ? {} : { twinRep: settled }),
        },
        mistakes,
        lastSessionHandoff: {
          nodeSlug: node.slug,
          summary: handoffSummary.slice(0, 500),
          updatedAt: ranAt,
        },
      };
    });
  }, locked);

  const assertInsideRoot = Effect.fn("LearnService.assertInsideRoot")(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    candidate: string,
  ) {
    const real = yield* fileSystem.realPath(candidate).pipe(
      Effect.map((value): string | undefined => value),
      Effect.catchTags({
        PlatformError: (cause) =>
          isNotFound(cause)
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: candidate, cause })),
      }),
    );
    if (real === undefined) return false;
    const relative = path.relative(workspace.root, real);
    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) {
      return yield* new LearnPathEscapeError({ path: candidate, boundary: "workspace" });
    }
    return true;
  });

  const initStarterCourse: LearnService["Service"]["initStarterCourse"] = Effect.fn(
    "LearnService.initStarterCourse",
  )(function* (input) {
    const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot);
    if (yield* assertInsideRoot(workspace, workspace.courseDir)) {
      const entries = yield* fileSystem.readDirectory(workspace.courseDir).pipe(
        Effect.catchTags({
          PlatformError: (cause) =>
            Effect.fail(
              new LearnStorageError({ operation: "read", path: workspace.courseDir, cause }),
            ),
        }),
      );
      if (entries.length > 0) {
        return yield* new LearnCourseExistsError({ path: workspace.courseDir });
      }
    }
    const targets = learnStarterCourseFiles.map(([relative, contents]) => ({
      filePath: path.join(workspace.root, ...relative.split("/")),
      contents,
    }));
    // Every folder a file lands in is checked before the first write, so nothing is half-written.
    for (const directory of new Set(targets.map(({ filePath }) => path.dirname(filePath)))) {
      yield* assertInsideRoot(workspace, directory);
    }
    for (const { filePath } of targets) {
      if (yield* assertInsideRoot(workspace, filePath)) {
        return yield* new LearnCourseExistsError({ path: filePath });
      }
    }
    for (const [relative, contents] of learnStarterWorkspaceFiles) {
      const filePath = path.join(workspace.root, relative);
      // A project's own root config, even an unreadable one, is never replaced.
      const exists = yield* fileSystem.exists(filePath).pipe(Effect.orElseSucceed(() => true));
      if (!exists) targets.push({ filePath, contents });
    }
    for (const { filePath, contents } of targets) {
      const toWriteError = (cause: PlatformError.PlatformError) =>
        new LearnStorageError({ operation: "write", path: filePath, cause });
      yield* fileSystem
        .makeDirectory(path.dirname(filePath), { recursive: true })
        .pipe(Effect.catchTags({ PlatformError: (cause) => Effect.fail(toWriteError(cause)) }));
      if (path.dirname(filePath) !== workspace.root) {
        yield* assertInsideRoot(workspace, path.dirname(filePath));
      }
      yield* writeFileStringAtomically({ filePath, contents }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.catchTags({ PlatformError: (cause) => Effect.fail(toWriteError(cause)) }),
      );
    }
    return yield* snapshot(yield* load(input));
  }, locked);

  return LearnService.of({
    getTree,
    readNode,
    proposePatch,
    resolvePatch,
    requestHint,
    runCheck,
    initStarterCourse,
    setDepth,
    recordReview,
    recordMistake,
    resolveMistake,
    recordExternalCheck,
  });
});

export const layer = Layer.effect(LearnService, make).pipe(
  Layer.provide(Layer.merge(LearnOverlayService.layer, LearnVerifierRunner.layer)),
);
