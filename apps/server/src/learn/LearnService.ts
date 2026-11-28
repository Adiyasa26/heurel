import type {
  LearnCheckResult,
  LearnCheckSpec,
  LearnGetTreeInput,
  LearnInitStarterCourseInput,
  LearnNodeDocument,
  LearnNodeStatus,
  LearnPatchRecord,
  LearnProposePatchInput,
  LearnReadNodeInput,
  LearnRequestHintInput,
  LearnResolvePatchInput,
  LearnRunCheckInput,
  LearnTreeSnapshot,
  LearnTwinRep,
} from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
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
  parseLearnNodeMarkdown,
  parseLearnTreeJson,
  parseLearningTreeMarkdown,
  projectLearnNodeMaterial,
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
import { learnStarterCourseFiles } from "./LearnStarterCourse.ts";
import * as LearnVerifierRunner from "./LearnVerifierRunner.ts";

const CHECK_HISTORY_LIMIT = 20;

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
  }
>()("t3/learn/LearnService") {}

interface CourseNode {
  readonly slug: string;
  readonly title: string;
  readonly parentSlug?: string | undefined;
  readonly isOverlaySplit: boolean;
  readonly source: LearnNodeSource;
}

interface Course {
  readonly id: string;
  readonly title: string;
  readonly nodes: ReadonlyArray<CourseNode>;
}

interface AssembledNode extends CourseNode {
  readonly childrenSlugs: ReadonlyArray<string>;
  readonly projection: LearnProjection;
  readonly checkSpec?: LearnCheckSpec | undefined;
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
    return {
      ...node,
      childrenSlugs: childrenOf.get(node.slug) ?? [],
      projection,
      checkSpec: projection.attachedCheckSpec ?? node.source.checkSpec,
      patches: nodePatches,
    };
  });
  const statuses = deriveLearnTreeStatuses(
    partial.map((node) => {
      const state = nodeProgress(progress, node.slug);
      return {
        slug: node.slug,
        parentSlug: node.parentSlug,
        isOverlaySplit: node.isOverlaySplit,
        hasCheck: node.checkSpec !== undefined,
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

const toDocument = (state: Assembled, node: AssembledNode): LearnNodeDocument => {
  const progress = nodeProgress(state.progress, node.slug);
  const exercisePath = normalizeExercisePath(node.source.exercise);
  const applied = new Set(node.projection.appliedPatchIds);
  const orphaned = new Set(node.projection.orphanedPatchIds);
  return {
    courseId: state.course.id,
    slug: node.slug,
    title: node.title,
    ...(node.parentSlug === undefined ? {} : { parentSlug: node.parentSlug }),
    childrenSlugs: node.childrenSlugs,
    status: node.status,
    hasCheck: node.checkSpec !== undefined,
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
  };
};

const defaultActiveSlug = (state: Assembled) =>
  state.progress.activeNodeSlug !== undefined && state.bySlug.has(state.progress.activeNodeSlug)
    ? state.progress.activeNodeSlug
    : state.nodes.find((node) => node.status !== "owned" && node.status !== "locked")?.slug;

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
        return {
          slug: entry.slug,
          title: entry.title || source.title || entry.slug,
          parentSlug: entry.parentSlug,
          isOverlaySplit: false,
          source,
        } satisfies CourseNode;
      }),
      { concurrency: 8 },
    );
    return {
      id,
      title: tree.title ?? fromMarkdown?.title ?? id,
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
    const activeNodeSlug = defaultActiveSlug(state);
    return {
      courseId: state.course.id,
      title: state.course.title,
      workspaceRoot: state.workspace.root,
      courseDir: state.workspace.courseDir,
      ...(activeNodeSlug === undefined ? {} : { activeNodeSlug }),
      nodes: state.nodes.map((node) => {
        const document = toDocument(state, node);
        return {
          slug: node.slug,
          title: node.title,
          ...(node.parentSlug === undefined ? {} : { parentSlug: node.parentSlug }),
          childrenSlugs: node.childrenSlugs,
          status: node.status,
          hasCheck: document.hasCheck,
          isOverlaySplit: node.isOverlaySplit,
          pendingProposalCount: document.pendingProposals.length,
          orphanedPatchCount: document.orphanedPatches.length,
          hasPendingTwinRep: document.twinRep?.status === "pending",
        };
      }),
      updatedAt: yield* now,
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
      return toDocument(state, yield* requireNode(state, input.nodeSlug));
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
    return toDocument(final, yield* requireNode(final, patch.nodeSlug));
  }, locked);

  const writeNodeProgress = Effect.fn("LearnService.writeNodeProgress")(function* (
    state: Assembled,
    slug: string,
    update: (
      current: LearnOverlayService.LearnNodeProgress,
    ) => LearnOverlayService.LearnNodeProgress,
  ) {
    const progress: LearnOverlayService.LearnProgress = {
      ...state.progress,
      activeNodeSlug: slug,
      nodes: { ...state.progress.nodes, [slug]: update(nodeProgress(state.progress, slug)) },
    };
    yield* overlay.writeProgress(state.workspace, state.course.id, progress);
    const final = assemble(state.course, state.workspace, state.patches, progress);
    return toDocument(final, yield* requireNode(final, slug));
  });

  const requestHint: LearnService["Service"]["requestHint"] = Effect.fn("LearnService.requestHint")(
    function* (input) {
      const state = yield* load(input);
      const node = yield* requireNode(state, input.nodeSlug);
      const createdAt = yield* now;
      const twinId = `twin-${yield* random.uuidV4()}`;
      return yield* writeNodeProgress(state, node.slug, (current) => {
        const hintLevel = nextLearnHintLevel(current.hintLevel);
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
        return { ...current, hintLevel, ...(twinRep === undefined ? {} : { twinRep }) };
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
      const twinRep = nodeProgress(before.progress, slug).twinRep;
      const twinCheck =
        result.passed && twinRep?.status === "pending" && twinRep.checkSpec !== undefined
          ? yield* verifier.run({
              workspaceRoot: before.workspace.root,
              checkSpec: twinRep.checkSpec,
            })
          : undefined;
      // The check ran unlocked; progress is re-read under the lock so concurrent writes survive.
      return yield* locked(
        Effect.gen(function* () {
          const state = yield* load(input);
          yield* requireNode(state, slug);
          return yield* writeNodeProgress(state, slug, (current) => {
            const settled =
              current.twinRep === undefined
                ? undefined
                : settleLearnTwinRep(current.twinRep, {
                    nodeCheckPassed: result.passed,
                    twinCheckPassed: twinCheck?.passed,
                  });
            return {
              ...current,
              lastCheck: result,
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
            };
          });
        }),
      );
    },
  );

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
    for (const { filePath, contents } of targets) {
      const toWriteError = (cause: PlatformError.PlatformError) =>
        new LearnStorageError({ operation: "write", path: filePath, cause });
      yield* fileSystem
        .makeDirectory(path.dirname(filePath), { recursive: true })
        .pipe(Effect.catchTags({ PlatformError: (cause) => Effect.fail(toWriteError(cause)) }));
      yield* assertInsideRoot(workspace, path.dirname(filePath));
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
  });
});

export const layer = Layer.effect(LearnService, make).pipe(
  Layer.provide(Layer.merge(LearnOverlayService.layer, LearnVerifierRunner.layer)),
);
