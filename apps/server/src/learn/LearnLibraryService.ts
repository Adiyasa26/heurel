import {
  CommandId,
  isProviderAvailable,
  isProviderTextGenerationCapable,
  LEARN_SLUG_PATTERN,
  type LearnDeleteCourseInput,
  type LearnDraft,
  type LearnLibraryCourse,
  type LearnLibraryCourseIssue,
  type LearnLibraryResumeTarget,
  type LearnLibrarySnapshot,
  type LearnListLibraryInput,
  type LearnRecordCourseOpenedInput,
  type LearnRegenerateTitleInput,
  type LearnRegenerateTitleResult,
  type LearnRenameCourseInput,
  type LearnSeparateDuplicateCourseInput,
  type LearnSetCourseArchivedInput,
  type LearnShelf,
  type LearnTreeSnapshot,
  type LearnUpdateShelfInput,
  type ModelSelection,
  type ProjectId,
  resolveProjectProviderInstanceEnabled,
  type ServerSettings as ServerSettingsValue,
  type ThreadId,
} from "@heurel/contracts";
import { timeoutResponse } from "@heurel/provider-core/server/textGenerationOperations";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import { mergeLearnDraftBrief } from "@heurel/shared/learnPlanning";
import { deriveLearnCourseId, learnContinueSlug } from "@heurel/shared/learnTree";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  classifyLearnCourseFolder,
  isStrictlyInside,
  removeLearnCourseStorage,
} from "./learnCourseCleanup.ts";
import { updateLearningTreeMarkdownTitle, updateLearnTreeJsonTitle } from "./learnCourseTitle.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import { isTerminalLearnRunStatus } from "./LearnDraftService.ts";
import {
  LearnCourseConflictError,
  LearnCourseNotFoundError,
  LearnDraftConflictError,
  LearnDraftNotFoundError,
  type LearnError,
  LearnGenerationError,
  LearnInvalidRequestError,
  LearnLibraryCourseNotFoundError,
  LearnPathEscapeError,
  LearnStorageError,
} from "./LearnErrors.ts";
import * as LearnGitHistory from "./LearnGitHistory.ts";
import { classifyLearnGenerationFailure } from "./LearnIntakeService.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import {
  findLearnRegistryEntryByWorkspace,
  type LearnRegistryEntry,
  LearnRegistryRepository,
  learnRegistryPathKey,
  layer as LearnRegistryRepositoryLayer,
} from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";
import * as LearnShelfRepository from "./LearnShelfRepository.ts";

const TITLE_REGEN_TIMEOUT = "45 seconds" as const;
const LEARN_TITLE_INSTRUCTIONS =
  'Name this learning course in 2 to 6 words in the learner\'s language. No quotes, no trailing punctuation, and no filler prefixes like "Learn" or "Course on".';

/** Library Home: every course this server holds, its identity kept across moves and copies. */
export class LearnLibraryService extends Context.Service<
  LearnLibraryService,
  {
    readonly listLibrary: (
      input: LearnListLibraryInput,
    ) => Effect.Effect<LearnLibrarySnapshot, LearnError>;
    readonly setCourseArchived: (
      input: LearnSetCourseArchivedInput,
    ) => Effect.Effect<LearnLibraryCourse, LearnError>;
    readonly recordCourseOpened: (
      input: LearnRecordCourseOpenedInput,
    ) => Effect.Effect<void, LearnError>;
    readonly separateDuplicateCourse: (
      input: LearnSeparateDuplicateCourseInput,
    ) => Effect.Effect<LearnLibraryCourse, LearnError>;
    readonly updateShelf: (input: LearnUpdateShelfInput) => Effect.Effect<LearnShelf, LearnError>;
    readonly renameCourse: (
      input: LearnRenameCourseInput,
    ) => Effect.Effect<LearnLibraryCourse, LearnError>;
    readonly deleteCourse: (input: LearnDeleteCourseInput) => Effect.Effect<void, LearnError>;
    readonly regenerateTitle: (
      input: LearnRegenerateTitleInput,
    ) => Effect.Effect<LearnRegenerateTitleResult, LearnError>;
  }
>()("heurel/learn/LearnLibraryService") {}

const PROJECT_PAGE_SIZE = 200;

interface ScannedCourse {
  readonly workspaceRoot: string;
  readonly key: string;
  readonly projectId: ProjectId;
  readonly identity: LearnOverlayService.LearnIdentity | undefined;
  /** Undefined when the folder holds a course that does not load. */
  readonly tree: LearnTreeSnapshot | undefined;
  readonly courseId: string;
  /** Used only when the course has no uid yet. */
  readonly mintedUid: string;
}

interface Binding {
  readonly scanned: ScannedCourse;
  readonly entry: LearnRegistryEntry;
  readonly duplicate: boolean;
}

const identityUid = (identity: LearnOverlayService.LearnIdentity | undefined) =>
  identity?.version === 2 ? identity.courseUid : undefined;

const identityArchivedAt = (identity: LearnOverlayService.LearnIdentity | undefined) =>
  identity?.version === 2 ? identity.archivedAt : undefined;

/**
 * Binds each live course folder to a registry entry. A uid whose recorded folder is gone moved
 * with the folder; a uid or course id at a second live folder is a copy, flagged `duplicate`.
 */
export const reconcileLearnLibrary = (input: {
  readonly entries: ReadonlyArray<LearnRegistryEntry>;
  readonly scanned: ReadonlyArray<ScannedCourse>;
  /** Registry folders that are still on disk, whether or not a project lists them. */
  readonly presentKeys: ReadonlySet<string>;
  readonly at: string;
}) => {
  const next = [...input.entries];
  let changed = false;
  const liveKeys = new Set(input.scanned.map((course) => course.key));
  const rebound = new Set<string>();
  const canRebind = (entry: LearnRegistryEntry) => {
    const key = learnRegistryPathKey(entry.workspaceRoot);
    return !liveKeys.has(key) && !input.presentKeys.has(key) && !rebound.has(entry.courseUid);
  };
  const replace = (previous: LearnRegistryEntry, entry: LearnRegistryEntry) => {
    next[next.indexOf(previous)] = entry;
    changed = true;
    return entry;
  };
  const rebind = (entry: LearnRegistryEntry, course: ScannedCourse) => {
    rebound.add(entry.courseUid);
    return replace(entry, {
      ...entry,
      workspaceRoot: course.workspaceRoot,
      projectId: course.projectId,
      updatedAt: input.at,
    });
  };
  const register = (course: ScannedCourse, courseUid: string) => {
    const archivedAt = identityArchivedAt(course.identity);
    const entry: LearnRegistryEntry = {
      courseUid,
      courseId: course.courseId,
      workspaceRoot: course.workspaceRoot,
      projectId: course.projectId,
      ...(course.tree === undefined ? {} : { title: course.tree.title }),
      edition: 1,
      authoringThreadIds: [],
      ...(archivedAt === undefined ? {} : { archivedAt }),
      createdAt: input.at,
      updatedAt: input.at,
    };
    next.push(entry);
    changed = true;
    return entry;
  };
  const refresh = (entry: LearnRegistryEntry, course: ScannedCourse) =>
    entry.projectId === course.projectId && entry.courseId === course.courseId
      ? entry
      : replace(entry, {
          ...entry,
          projectId: course.projectId,
          courseId: course.courseId,
          updatedAt: input.at,
        });

  const bindings: Array<Binding> = [];
  for (const course of input.scanned.toSorted((a, b) => a.key.localeCompare(b.key))) {
    const uid = identityUid(course.identity);
    if (uid !== undefined) {
      const entry = next.find((item) => item.courseUid === uid);
      if (entry === undefined) {
        bindings.push({ scanned: course, entry: register(course, uid), duplicate: false });
      } else if (learnRegistryPathKey(entry.workspaceRoot) === course.key) {
        bindings.push({ scanned: course, entry: refresh(entry, course), duplicate: false });
      } else if (canRebind(entry)) {
        bindings.push({ scanned: course, entry: rebind(entry, course), duplicate: false });
      } else {
        bindings.push({ scanned: course, entry, duplicate: true });
      }
      continue;
    }
    const byPath = findLearnRegistryEntryByWorkspace(next, course.workspaceRoot);
    if (byPath !== undefined) {
      bindings.push({ scanned: course, entry: refresh(byPath, course), duplicate: false });
      continue;
    }
    // A course with no uid of its own moved when exactly one vanished entry shares its id.
    const moved = next.filter((item) => item.courseId === course.courseId && canRebind(item));
    const only = moved.length === 1 ? moved[0] : undefined;
    bindings.push({
      scanned: course,
      entry: only === undefined ? register(course, course.mintedUid) : rebind(only, course),
      duplicate: false,
    });
  }

  const firstByCourseId = new Map<string, LearnRegistryEntry>();
  for (const binding of bindings) {
    if (binding.duplicate) continue;
    const first = firstByCourseId.get(binding.entry.courseId);
    if (first === undefined || binding.entry.createdAt < first.createdAt) {
      firstByCourseId.set(binding.entry.courseId, binding.entry);
    }
  }
  const resolved = bindings.map((binding) => {
    const first = firstByCourseId.get(binding.entry.courseId);
    return binding.duplicate || first === undefined || first === binding.entry
      ? binding
      : { ...binding, duplicate: true };
  });

  const boundUids = new Set(resolved.map((binding) => binding.entry.courseUid));
  const missing = next.filter(
    (entry) =>
      !boundUids.has(entry.courseUid) &&
      !input.presentKeys.has(learnRegistryPathKey(entry.workspaceRoot)),
  );
  return { next: changed ? next : input.entries, bindings: resolved, missing };
};

const courseRow = (
  binding: Binding,
): LearnLibraryCourse & { readonly handoffSummary?: string | undefined } => {
  const { scanned, entry, duplicate } = binding;
  const tree = scanned.tree;
  const nodes = tree?.nodes ?? [];
  const mastered = nodes.filter((node) => node.status === "owned").length;
  const nextSlug = tree === undefined ? null : learnContinueSlug(tree);
  const titleOf = (slug: string | null | undefined) =>
    slug == null ? undefined : nodes.find((node) => node.slug === slug)?.title;
  const archivedAt = duplicate ? identityArchivedAt(scanned.identity) : entry.archivedAt;
  const issue: LearnLibraryCourseIssue | undefined = duplicate
    ? "duplicate"
    : tree === undefined
      ? "unreadable"
      : undefined;
  const nextTitle = titleOf(nextSlug);
  const activeTitle = titleOf(tree?.activeNodeSlug);
  return {
    courseUid: entry.courseUid,
    courseId: tree?.courseId ?? scanned.courseId,
    courseIdSource: tree?.courseIdSource ?? "folder",
    projectId: scanned.projectId,
    workspaceRoot: scanned.workspaceRoot,
    title: tree?.title ?? entry.title ?? scanned.courseId,
    ...(tree?.goal === undefined ? {} : { goal: tree.goal }),
    edition: entry.edition,
    status:
      archivedAt !== undefined
        ? "archived"
        : nodes.length > 0 && mastered === nodes.length
          ? "completed"
          : "active",
    progress: { mastered, total: nodes.length },
    ...(nextSlug === null ? {} : { nextNodeSlug: nextSlug }),
    ...(nextTitle === undefined ? {} : { nextNodeTitle: nextTitle }),
    ...(tree?.activeNodeSlug === undefined ? {} : { activeNodeSlug: tree.activeNodeSlug }),
    ...(activeTitle === undefined ? {} : { activeNodeTitle: activeTitle }),
    ...(tree?.lastActiveAt === undefined ? {} : { lastActiveAt: tree.lastActiveAt }),
    ...(tree?.introSeenAt === undefined ? {} : { introSeenAt: tree.introSeenAt }),
    ...(tree?.lastSessionHandoff === undefined
      ? {}
      : { lastSessionHandoff: tree.lastSessionHandoff }),
    // A copy shares the original's uid but not its conversations.
    ...(duplicate || entry.planningThreadId === undefined
      ? {}
      : { planningThreadId: entry.planningThreadId }),
    ...(duplicate || entry.tutorThreadId === undefined
      ? {}
      : { tutorThreadId: entry.tutorThreadId }),
    authoringThreadIds: duplicate ? [] : entry.authoringThreadIds,
    ...(archivedAt === undefined ? {} : { archivedAt }),
    ...(issue === undefined ? {} : { issue }),
  };
};

const missingRow = (entry: LearnRegistryEntry): LearnLibraryCourse => ({
  courseUid: entry.courseUid,
  courseId: entry.courseId,
  courseIdSource: "pinned",
  ...(entry.projectId === undefined ? {} : { projectId: entry.projectId }),
  workspaceRoot: entry.workspaceRoot,
  title: entry.title ?? entry.courseId,
  edition: entry.edition,
  status: entry.archivedAt === undefined ? "active" : "archived",
  progress: { mastered: 0, total: 0 },
  ...(entry.planningThreadId === undefined ? {} : { planningThreadId: entry.planningThreadId }),
  ...(entry.tutorThreadId === undefined ? {} : { tutorThreadId: entry.tutorThreadId }),
  authoringThreadIds: entry.authoringThreadIds,
  ...(entry.archivedAt === undefined ? {} : { archivedAt: entry.archivedAt }),
  issue: "missing_folder",
});

const resumeTarget = (rows: ReadonlyArray<ReturnType<typeof courseRow>>) => {
  let best: LearnLibraryResumeTarget | undefined;
  for (const row of rows) {
    if (row.archivedAt !== undefined || row.issue !== undefined) continue;
    const nodeSlug = row.activeNodeSlug ?? row.nextNodeSlug;
    if (row.lastActiveAt === undefined || nodeSlug === undefined) continue;
    if (best !== undefined && best.lastActiveAt >= row.lastActiveAt) continue;
    const nodeTitle = nodeSlug === row.activeNodeSlug ? row.activeNodeTitle : row.nextNodeTitle;
    best = {
      courseUid: row.courseUid,
      courseId: row.courseId,
      ...(row.projectId === undefined ? {} : { projectId: row.projectId }),
      workspaceRoot: row.workspaceRoot,
      courseTitle: row.title,
      nodeSlug,
      ...(nodeTitle === undefined ? {} : { nodeTitle }),
      ...(row.lastSessionHandoff === undefined
        ? {}
        : { handoffSummary: row.lastSessionHandoff.summary }),
      lastActiveAt: row.lastActiveAt,
    };
  }
  return best;
};

const uniqueCourseId = (base: string, taken: ReadonlySet<string>) => {
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base.slice(0, 80 - String(suffix).length - 1)}-${suffix}`;
    if (!taken.has(candidate) && LEARN_SLUG_PATTERN.test(candidate)) return candidate;
  }
};

const normalizeGeneratedTitle = (raw: string): string | undefined => {
  const collapsed = raw
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(['"`])((?:(?!\1).)*)\1$/, "$2")
    .trim()
    .slice(0, 120)
    .trim();
  if (collapsed.length === 0) return undefined;
  const lower = collapsed.toLowerCase();
  if (lower === "new thread" || lower === "title") return undefined;
  return collapsed;
};

const draftTitleSubject = (draft: LearnDraft): string => {
  const lines: Array<string> = [];
  const topic = draft.topic?.trim();
  if (topic) lines.push(`Topic: ${topic}`);
  const goal = draft.brief?.goal?.trim();
  if (goal && goal !== topic) lines.push(`Goal: ${goal}`);
  const outcome = draft.brief?.outcome?.trim();
  if (outcome) lines.push(`Outcome: ${outcome}`);
  const background = draft.brief?.background?.trim();
  if (background) lines.push(`Background: ${background}`);
  const answers = (draft.brief?.answers ?? [])
    .filter((answer) => answer.skipped !== true && answer.answer.trim().length > 0)
    .map((answer) => `${answer.question} ${answer.answer.trim()}`);
  if (answers.length > 0) lines.push(`Answers:\n${answers.join("\n")}`);
  if (lines.length === 0 && draft.proposal !== undefined) {
    lines.push(`Topic: ${draft.proposal.topic}`);
    lines.push(`Summary: ${draft.proposal.proposal.summary}`);
    if (draft.proposal.proposal.modules.length > 0) {
      lines.push(`Modules: ${draft.proposal.proposal.modules.join(", ")}`);
    }
  }
  return lines.join("\n");
};

const courseTitleSubject = (
  entry: LearnRegistryEntry,
  tree: LearnTreeSnapshot | undefined,
): string => {
  const lines: Array<string> = [];
  if (tree?.goal?.trim()) lines.push(`Goal: ${tree.goal.trim()}`);
  const clusters = (tree?.clusters ?? []).map((cluster) => cluster.title.trim()).filter(Boolean);
  if (clusters.length > 0) lines.push(`Modules: ${clusters.join(", ")}`);
  const nodes = (tree?.nodes ?? [])
    .map((node) => node.title.trim())
    .filter(Boolean)
    .slice(0, 30);
  if (nodes.length > 0) lines.push(`Lessons: ${nodes.join(", ")}`);
  if (lines.length === 0) {
    lines.push(`Course: ${tree?.title ?? entry.title ?? entry.courseId}`);
  }
  return lines.join("\n");
};

const make = Effect.gen(function* () {
  const learn = yield* LearnService.LearnService;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const registry = yield* LearnRegistryRepository;
  const shelf = yield* LearnShelfRepository.LearnShelfRepository;
  const drafts = yield* LearnDraftRepository.LearnDraftRepository;
  const projects = yield* ProjectService.ProjectService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const history = yield* LearnGitHistory.LearnGitHistory;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);
  const uuid = random.uuidV4().pipe(Effect.orDie);
  const exists = (target: string) =>
    fileSystem.exists(target).pipe(Effect.orElseSucceed(() => false));
  const realPathIfPresent = (target: string) =>
    fileSystem.realPath(target).pipe(
      Effect.map((real): string | undefined => real),
      Effect.orElseSucceed(() => undefined),
    );

  /** A thread whose runs cannot be read counts as live, so a failed read never permits a delete. */
  const hasLiveRunOnThreads = Effect.fnUntraced(function* (threadIds: ReadonlyArray<ThreadId>) {
    const unique = [...new Set(threadIds)];
    for (const threadId of unique) {
      const live = yield* projections.getThreadRecords(threadId, ["runs"]).pipe(
        Effect.map((records) => records.runs.some((run) => !isTerminalLearnRunStatus(run.status))),
        Effect.catchTags({ ProjectionStoreThreadNotFoundError: () => Effect.succeed(false) }),
        Effect.orElseSucceed(() => true),
      );
      if (live) return true;
    }
    return false;
  });

  const canDeleteRow = Effect.fnUntraced(function* (
    row: LearnLibraryCourse,
    context: {
      readonly duplicateUids: ReadonlySet<string>;
      readonly generatingUids: ReadonlySet<string>;
    },
  ) {
    if (row.issue === "duplicate" || context.duplicateUids.has(row.courseUid)) return false;
    if (context.generatingUids.has(row.courseUid)) return false;
    if (row.authoringThreadIds.length > 0 && (yield* hasLiveRunOnThreads(row.authoringThreadIds))) {
      return false;
    }
    if (row.issue === "missing_folder") return true;
    const folder = yield* classifyLearnCourseFolder(row.workspaceRoot).pipe(
      Effect.provideService(ServerConfig.ServerConfig, config),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.orElseSucceed(() => ({ status: "outside" as const, realPath: row.workspaceRoot })),
    );
    return folder.status === "deletable";
  });

  const withCanDelete = Effect.fnUntraced(function* (
    rows: ReadonlyArray<LearnLibraryCourse>,
    draftList: ReadonlyArray<LearnDraft>,
  ) {
    const duplicateUids = new Set(
      rows.filter((row) => row.issue === "duplicate").map((row) => row.courseUid),
    );
    const generatingUids = new Set(
      draftList.flatMap((draft) =>
        draft.phase === "generating" && draft.destination !== undefined
          ? [draft.destination.courseUid]
          : [],
      ),
    );
    return yield* Effect.forEach(
      rows,
      Effect.fnUntraced(function* (row) {
        const canDelete = yield* canDeleteRow(row, { duplicateUids, generatingUids });
        return { ...row, canDelete } satisfies LearnLibraryCourse;
      }),
      { concurrency: 8 },
    );
  });

  const listProjects = Effect.gen(function* () {
    const all: Array<{ readonly id: ProjectId; readonly workspaceRoot: string }> = [];
    let cursor: number | null = 0;
    while (cursor !== null) {
      const page: {
        readonly projects: ReadonlyArray<{
          readonly id: ProjectId;
          readonly workspaceRoot: string;
        }>;
        readonly nextCursor: number | null;
      } = yield* projects.listPage({ cursor, limit: PROJECT_PAGE_SIZE });
      all.push(...page.projects);
      cursor = page.nextCursor;
    }
    return all;
  }).pipe(
    Effect.mapError(
      (cause) => new LearnStorageError({ operation: "read", path: "projects", cause }),
    ),
  );

  const scanProject = Effect.fnUntraced(function* (project: {
    readonly id: ProjectId;
    readonly workspaceRoot: string;
  }) {
    if (yield* folders.isScratchProject(project.id)) return undefined;
    const courseDir = path.join(project.workspaceRoot, "course");
    const hasCourse =
      (yield* exists(path.join(courseDir, "tree.json"))) ||
      (yield* exists(path.join(courseDir, "LEARNING_TREE.md")));
    if (!hasCourse) return undefined;
    const workspace = yield* overlay.resolveWorkspace(project.workspaceRoot).pipe(Effect.option);
    if (Option.isNone(workspace)) return undefined;
    const identity = yield* overlay
      .readIdentity(workspace.value)
      .pipe(Effect.orElseSucceed(() => undefined));
    const tree = yield* learn
      .getTree({ workspaceRoot: workspace.value.root })
      .pipe(Effect.orElseSucceed(() => undefined));
    const scanned: ScannedCourse = {
      workspaceRoot: workspace.value.root,
      key: learnRegistryPathKey(workspace.value.root),
      projectId: project.id,
      identity,
      tree,
      courseId:
        tree?.courseId ??
        identity?.courseId ??
        deriveLearnCourseId({ workspaceRoot: workspace.value.root }),
      mintedUid: yield* uuid,
    };
    return scanned;
  });

  const buildLibrary = Effect.fnUntraced(function* () {
    const scannedAll = yield* Effect.forEach(yield* listProjects, scanProject, {
      concurrency: 4,
    });
    const seen = new Set<string>();
    const scanned = scannedAll.filter((course): course is ScannedCourse => {
      if (course === undefined || seen.has(course.key)) return false;
      seen.add(course.key);
      return true;
    });
    const liveKeys = new Set(scanned.map((course) => course.key));
    const at = yield* nowIso;
    // Checked under the registry's lock, so an entry added since the scan began is seen on disk.
    const reconciled = yield* registry.modify((entries) =>
      Effect.gen(function* () {
        // Scanned folders are real paths: a registry path through a symlink must match them.
        const reals = yield* Effect.forEach(
          entries,
          (entry) => realPathIfPresent(entry.workspaceRoot),
          { concurrency: 8 },
        );
        const presentKeys = new Set(
          reals.flatMap((real) => {
            const key = real === undefined ? undefined : learnRegistryPathKey(real);
            return key === undefined || liveKeys.has(key) ? [] : [key];
          }),
        );
        const healed = entries.map((entry, index) => {
          const real = reals[index];
          return real === undefined || real === entry.workspaceRoot
            ? entry
            : { ...entry, workspaceRoot: real };
        });
        const canonical = healed.some((entry, index) => entry !== entries[index])
          ? healed
          : entries;
        const result = reconcileLearnLibrary({ entries: canonical, scanned, presentKeys, at });
        return { next: result.next, result };
      }),
    );
    // A course still being written, or whose writing failed, shows as its draft instead.
    const draftList = yield* drafts.list;
    const pendingUids = new Set(
      draftList.flatMap((draft) =>
        draft.phase !== "ready" && draft.destination !== undefined
          ? [draft.destination.courseUid]
          : [],
      ),
    );
    const rows = reconciled.bindings
      .filter((binding) => binding.duplicate || !pendingUids.has(binding.entry.courseUid))
      .map(courseRow);
    const missing = reconciled.missing
      .filter((entry) => !pendingUids.has(entry.courseUid))
      .map(missingRow);
    const resume = resumeTarget(rows);
    const courses = yield* withCanDelete([...rows, ...missing], draftList);
    const snapshot: LearnLibrarySnapshot = {
      courses: courses.toSorted((a, b) =>
        (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? ""),
      ),
      drafts: draftList.filter((draft) => draft.phase !== "ready"),
      ...(resume === undefined ? {} : { resume }),
      shelf: yield* shelf.get,
    };
    return snapshot;
  });

  const listLibrary: LearnLibraryService["Service"]["listLibrary"] = Effect.fn(
    "LearnLibraryService.listLibrary",
  )(function* (_input) {
    return yield* buildLibrary();
  });

  /** One course's row from its own folder, without rescanning the library when it loads. */
  const rowOf = Effect.fnUntraced(function* (entry: LearnRegistryEntry) {
    const scanned =
      entry.projectId === undefined
        ? undefined
        : yield* scanProject({ id: entry.projectId, workspaceRoot: entry.workspaceRoot });
    if (scanned === undefined || scanned.key !== learnRegistryPathKey(entry.workspaceRoot)) {
      return yield* rowAt(entry.courseUid, entry.workspaceRoot);
    }
    const baseRow: LearnLibraryCourse = courseRow({ scanned, entry, duplicate: false });
    const [withFlag] = yield* withCanDelete([baseRow], yield* drafts.list);
    return withFlag!;
  });

  const rowAt = Effect.fnUntraced(function* (courseUid: string, workspaceRoot: string) {
    const key = learnRegistryPathKey(workspaceRoot);
    const library = yield* buildLibrary();
    const row = library.courses.find(
      (course) =>
        course.courseUid === courseUid && learnRegistryPathKey(course.workspaceRoot) === key,
    );
    if (row === undefined) return yield* new LearnLibraryCourseNotFoundError({ courseUid });
    return row;
  });

  const setCourseArchived: LearnLibraryService["Service"]["setCourseArchived"] = Effect.fn(
    "LearnLibraryService.setCourseArchived",
  )(function* (input) {
    const at = yield* nowIso;
    const entry = yield* registry.modify((entries) => {
      const found = entries.find((item) => item.courseUid === input.courseUid);
      if (found === undefined) {
        return Effect.fail(new LearnLibraryCourseNotFoundError({ courseUid: input.courseUid }));
      }
      if ((found.archivedAt !== undefined) === input.archived) {
        return Effect.succeed({ next: entries, result: found });
      }
      const { archivedAt: _restored, ...rest } = found;
      const updated: LearnRegistryEntry = {
        ...rest,
        ...(input.archived ? { archivedAt: at } : {}),
        updatedAt: at,
      };
      return Effect.succeed({
        next: entries.map((item) => (item === found ? updated : item)),
        result: updated,
      });
    });
    // The folder carries the archive too, so it survives a move to another machine.
    yield* Effect.gen(function* () {
      const workspace = yield* overlay.resolveWorkspace(entry.workspaceRoot);
      const identity = yield* overlay.readIdentity(workspace);
      const base = identity?.version === 2 ? identity : undefined;
      const { archivedAt: _previous, ...kept } = base ?? {
        version: 2 as const,
        courseId: identity?.courseId ?? entry.courseId,
      };
      yield* overlay.writeIdentity(workspace, {
        ...kept,
        courseUid: entry.courseUid,
        ...(entry.archivedAt === undefined ? {} : { archivedAt: entry.archivedAt }),
      });
    }).pipe(
      // The registry holds the archive either way; the folder catches up when next writable.
      Effect.catchTags({
        LearnWorkspaceInvalidError: (cause) =>
          Effect.logWarning("Could not mark the course folder archived.", {
            courseUid: entry.courseUid,
            cause,
          }),
        LearnStorageError: (cause) =>
          Effect.logWarning("Could not mark the course folder archived.", {
            courseUid: entry.courseUid,
            cause,
          }),
      }),
    );
    return yield* rowOf(entry);
  });

  const recordCourseOpened: LearnLibraryService["Service"]["recordCourseOpened"] = Effect.fn(
    "LearnLibraryService.recordCourseOpened",
  )(function* (input) {
    const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot);
    yield* learn.recordOpened({
      workspaceRoot: workspace.root,
      nodeSlug: input.nodeSlug,
      introSeen: input.introSeen,
    });
    const tutorThreadId = input.tutorThreadId;
    if (tutorThreadId === undefined) return;
    const at = yield* nowIso;
    yield* registry.modify((entries) => {
      // By folder: a copy shares the original's uid, and must not take over its tutor.
      const found = findLearnRegistryEntryByWorkspace(entries, workspace.root);
      // Planning and authoring conversations are creation activity, never the learner's tutor.
      if (
        found === undefined ||
        (input.courseUid !== undefined && found.courseUid !== input.courseUid) ||
        found.tutorThreadId === tutorThreadId ||
        found.planningThreadId === tutorThreadId ||
        found.authoringThreadIds.includes(tutorThreadId)
      ) {
        return Effect.succeed({ next: entries, result: undefined });
      }
      const updated = { ...found, tutorThreadId, updatedAt: at };
      return Effect.succeed({
        next: entries.map((item) => (item === found ? updated : item)),
        result: undefined,
      });
    });
  });

  const separateDuplicateCourse: LearnLibraryService["Service"]["separateDuplicateCourse"] =
    Effect.fn("LearnLibraryService.separateDuplicateCourse")(function* (input) {
      const workspace = yield* overlay.resolveWorkspace(input.workspaceRoot);
      const key = learnRegistryPathKey(workspace.root);
      const library = yield* buildLibrary();
      const row = library.courses.find(
        (course) =>
          course.courseUid === input.courseUid &&
          learnRegistryPathKey(course.workspaceRoot) === key,
      );
      if (row === undefined) {
        return yield* new LearnLibraryCourseNotFoundError({ courseUid: input.courseUid });
      }
      if (row.issue !== "duplicate") {
        return yield* new LearnInvalidRequestError({ reason: "course-not-duplicate" });
      }
      const entries = yield* registry.list;
      const original = entries.find(
        (entry) =>
          entry.courseUid === row.courseUid && learnRegistryPathKey(entry.workspaceRoot) !== key,
      );
      const courseUid = yield* uuid;
      const courseId = uniqueCourseId(
        deriveLearnCourseId({ workspaceRoot: workspace.root }),
        new Set(entries.map((entry) => entry.courseId)),
      );
      const at = yield* nowIso;
      yield* overlay.copyCourseData(workspace, row.courseId, courseId);
      yield* overlay.writeIdentity(workspace, {
        version: 2,
        courseId,
        courseUid,
        createdAt: at,
        forkedFrom: {
          courseUid: row.courseUid,
          courseId: row.courseId,
          workspaceRoot: original?.workspaceRoot ?? workspace.root,
        },
      });
      const separated: LearnRegistryEntry = {
        courseUid,
        courseId,
        workspaceRoot: workspace.root,
        ...(row.projectId === undefined ? {} : { projectId: row.projectId }),
        title: row.title,
        edition: 1,
        authoringThreadIds: [],
        forkedFrom: row.courseUid,
        createdAt: at,
        updatedAt: at,
      };
      yield* registry.modify((current) =>
        Effect.succeed({
          next: [
            // A copy found by course id alone had an entry of its own at this folder.
            ...current.filter(
              (entry) =>
                !(
                  entry.courseUid === row.courseUid &&
                  learnRegistryPathKey(entry.workspaceRoot) === key
                ),
            ),
            separated,
          ],
          result: undefined,
        }),
      );
      return yield* rowOf(separated);
    });

  const updateShelf: LearnLibraryService["Service"]["updateShelf"] = Effect.fn(
    "LearnLibraryService.updateShelf",
  )(function* (input) {
    return yield* shelf.update(input);
  });

  const assertInsideCourseDir = Effect.fnUntraced(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    target: string,
  ) {
    const realCourseDir = yield* fileSystem.realPath(workspace.courseDir).pipe(
      Effect.map((real): string | undefined => real),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.fail(
                new LearnStorageError({ operation: "read", path: workspace.courseDir, cause }),
              ),
      }),
    );
    if (realCourseDir !== undefined && realCourseDir !== workspace.courseDir) {
      return yield* new LearnPathEscapeError({ path: workspace.courseDir, boundary: "course" });
    }
    const realTarget = yield* fileSystem.realPath(target).pipe(
      Effect.map((real): string | undefined => real),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: target, cause })),
      }),
    );
    if (realTarget !== undefined && !isStrictlyInside(path, workspace.courseDir, realTarget)) {
      return yield* new LearnPathEscapeError({ path: target, boundary: "course" });
    }
  });

  const readOptionalCourseFile = Effect.fnUntraced(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    fileName: string,
  ) {
    const target = path.join(workspace.courseDir, fileName);
    yield* assertInsideCourseDir(workspace, target);
    return yield* fileSystem.readFileString(target).pipe(
      Effect.map((text): { readonly filePath: string; readonly text: string } | undefined => ({
        filePath: target,
        text,
      })),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: target, cause })),
      }),
    );
  });

  const writeCourseFileAtomically = Effect.fnUntraced(function* (
    workspace: LearnOverlayService.LearnWorkspace,
    filePath: string,
    contents: string,
  ) {
    yield* assertInsideCourseDir(workspace, filePath);
    yield* writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(
        (cause) => new LearnStorageError({ operation: "write", path: filePath, cause }),
      ),
    );
  });

  const renameCourse: LearnLibraryService["Service"]["renameCourse"] = Effect.fn(
    "LearnLibraryService.renameCourse",
  )(function* (input) {
    const existing = (yield* registry.list).find((entry) => entry.courseUid === input.courseUid);
    if (existing === undefined) {
      return yield* new LearnLibraryCourseNotFoundError({ courseUid: input.courseUid });
    }
    const workspace = yield* overlay.resolveWorkspace(existing.workspaceRoot).pipe(
      Effect.map((resolved): LearnOverlayService.LearnWorkspace | undefined => resolved),
      Effect.catchTags({
        LearnWorkspaceInvalidError: (error) =>
          error.reason === "not-found" ? Effect.undefined : Effect.fail(error),
      }),
    );
    if (workspace !== undefined) {
      const treeJson = yield* readOptionalCourseFile(workspace, "tree.json");
      const updatedJson =
        treeJson === undefined ? null : updateLearnTreeJsonTitle(treeJson.text, input.title);
      if (treeJson !== undefined && updatedJson !== null) {
        yield* writeCourseFileAtomically(workspace, treeJson.filePath, updatedJson);
      } else {
        const treeMarkdown = yield* readOptionalCourseFile(workspace, "LEARNING_TREE.md");
        if (treeMarkdown === undefined) {
          return yield* new LearnCourseNotFoundError({ courseDir: workspace.courseDir });
        }
        const updatedMarkdown = updateLearningTreeMarkdownTitle(treeMarkdown.text, input.title);
        yield* writeCourseFileAtomically(workspace, treeMarkdown.filePath, updatedMarkdown);
      }
    }
    const at = yield* nowIso;
    const updated = yield* registry.modify((entries) => {
      const found = entries.find((item) => item.courseUid === input.courseUid);
      if (found === undefined) {
        return Effect.fail(new LearnLibraryCourseNotFoundError({ courseUid: input.courseUid }));
      }
      const nextEntry: LearnRegistryEntry = { ...found, title: input.title, updatedAt: at };
      return Effect.succeed({
        next: entries.map((item) => (item === found ? nextEntry : item)),
        result: nextEntry,
      });
    });
    if (workspace !== undefined) {
      yield* history.commitInBackground({ workspaceRoot: workspace.root, trigger: "rename" });
    }
    if (workspace === undefined) {
      const [row] = yield* withCanDelete([missingRow(updated)], yield* drafts.list);
      return row!;
    }
    return yield* rowOf(updated);
  });

  const deleteCourse: LearnLibraryService["Service"]["deleteCourse"] = Effect.fn(
    "LearnLibraryService.deleteCourse",
  )(function* (input) {
    const library = yield* buildLibrary();
    const entry = (yield* registry.list).find((item) => item.courseUid === input.courseUid);
    if (entry === undefined) {
      return yield* new LearnLibraryCourseNotFoundError({ courseUid: input.courseUid });
    }
    if (
      library.courses.some(
        (course) => course.courseUid === input.courseUid && course.issue === "duplicate",
      )
    ) {
      return yield* new LearnCourseConflictError({
        courseUid: input.courseUid,
        reason: "duplicate",
      });
    }
    const allDrafts = yield* drafts.list;
    if (
      allDrafts.some(
        (draft) => draft.phase === "generating" && draft.destination?.courseUid === input.courseUid,
      )
    ) {
      return yield* new LearnCourseConflictError({
        courseUid: input.courseUid,
        reason: "live-run",
      });
    }
    const resolvedProjectId =
      entry.projectId ??
      Option.getOrUndefined(
        yield* projects
          .getByWorkspaceRoot(entry.workspaceRoot)
          .pipe(
            Effect.mapError(
              (cause) =>
                new LearnStorageError({ operation: "read", path: entry.workspaceRoot, cause }),
            ),
          ),
      )?.id;
    const threadIds: Array<ThreadId> = [...entry.authoringThreadIds];
    if (entry.tutorThreadId !== undefined) threadIds.push(entry.tutorThreadId);
    if (resolvedProjectId !== undefined) {
      const shellSnapshot = yield* projections
        .getShellSnapshot({ projectId: resolvedProjectId })
        .pipe(
          Effect.mapError(
            (cause) =>
              new LearnStorageError({ operation: "read", path: entry.workspaceRoot, cause }),
          ),
        );
      for (const thread of [...shellSnapshot.threads, ...shellSnapshot.archivedThreads]) {
        threadIds.push(thread.id);
      }
    }
    if (yield* hasLiveRunOnThreads(threadIds)) {
      return yield* new LearnCourseConflictError({
        courseUid: input.courseUid,
        reason: "live-run",
      });
    }
    yield* removeLearnCourseStorage({
      courseUid: entry.courseUid,
      workspaceRoot: entry.workspaceRoot,
      projectId: resolvedProjectId,
      commandId: CommandId.make(`learn-course-delete:${entry.courseUid}:${yield* uuid}`),
      mode: "strict",
      logLabel: "learn course delete",
      logContext: { courseUid: entry.courseUid },
    }).pipe(
      Effect.provideService(ServerConfig.ServerConfig, config),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(ProjectService.ProjectService, projects),
      Effect.provideService(LearnRegistryRepository, registry),
    );
    yield* shelf.removeKey(entry.courseUid).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("learn course delete could not remove shelf key", {
          courseUid: entry.courseUid,
          cause,
        }),
      ),
    );
    for (const draft of allDrafts) {
      if (draft.phase !== "ready" || draft.destination?.courseUid !== entry.courseUid) continue;
      yield* drafts
        .withLock(draft.id)(
          drafts
            .get(draft.id)
            .pipe(
              Effect.flatMap((current) =>
                current !== undefined &&
                current.phase === "ready" &&
                current.destination?.courseUid === entry.courseUid
                  ? drafts.remove(current.id)
                  : Effect.void,
              ),
            ),
        )
        .pipe(
          Effect.catch((cause) =>
            Effect.logWarning("learn course delete could not remove ready draft", {
              courseUid: entry.courseUid,
              draftId: draft.id,
              cause,
            }),
          ),
        );
      yield* shelf.removeKey(draft.id).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("learn course delete could not remove draft shelf key", {
            courseUid: entry.courseUid,
            draftId: draft.id,
            cause,
          }),
        ),
      );
    }
  });

  const canGenerateTextWith = Effect.fnUntraced(function* (
    settings: ServerSettingsValue,
    selection: ModelSelection,
  ) {
    const instance = yield* providers.getInstance(selection.instanceId);
    if (instance === undefined || !instance.enabled) return false;
    if (!resolveProjectProviderInstanceEnabled(settings, null, selection.instanceId)) {
      return false;
    }
    const snapshot = yield* instance.snapshot.getSnapshot;
    return (
      snapshot.enabled &&
      snapshot.installed &&
      snapshot.auth.status !== "unauthenticated" &&
      snapshot.status !== "error" &&
      isProviderAvailable(snapshot) &&
      isProviderTextGenerationCapable(snapshot) &&
      snapshot.models.find((model) => model.slug === selection.model)?.supportsTextGeneration !==
        false
    );
  });

  const generateTitle = Effect.fn("LearnLibraryService.generateTitle")(function* (input: {
    readonly subject: string;
    readonly previousTitle?: string | undefined;
    readonly modelSelection: ModelSelection;
  }) {
    const result = yield* Effect.gen(function* () {
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-title-" });
      return yield* textGeneration.generateThreadTitle({
        cwd,
        message: input.subject,
        ...(input.previousTitle === undefined ? {} : { previousTitle: input.previousTitle }),
        instructions: LEARN_TITLE_INSTRUCTIONS,
        modelSelection: input.modelSelection,
      });
    }).pipe(
      Effect.scoped,
      timeoutResponse({
        operation: "generateThreadTitle",
        responseTimeout: TITLE_REGEN_TIMEOUT,
      }),
      Effect.mapError((cause) => classifyLearnGenerationFailure("regenerateTitle", cause)),
    );
    const title = normalizeGeneratedTitle(result.title);
    if (title === undefined) {
      return yield* new LearnGenerationError({
        operation: "regenerateTitle",
        reason: "invalid_output",
      });
    }
    return title;
  });

  const regenerateTitle: LearnLibraryService["Service"]["regenerateTitle"] = Effect.fn(
    "LearnLibraryService.regenerateTitle",
  )(function* (input) {
    const settings = yield* serverSettings.getSettings.pipe(
      Effect.mapError((cause) => classifyLearnGenerationFailure("regenerateTitle", cause)),
    );
    if (input._tag === "Draft") {
      const snapshot = yield* drafts.withLock(input.draftId)(
        Effect.gen(function* () {
          const draft = yield* drafts.get(input.draftId);
          if (draft === undefined) {
            return yield* new LearnDraftNotFoundError({ draftId: input.draftId });
          }
          if (draft.phase !== "drafting" || draft.archivedAt !== undefined) {
            return yield* new LearnDraftConflictError({
              draftId: draft.id,
              reason: "not-editable",
            });
          }
          const subject = draftTitleSubject(draft);
          if (subject.length === 0) {
            return yield* new LearnDraftConflictError({
              draftId: draft.id,
              reason: "no-proposal",
            });
          }
          return {
            title: draft.title,
            briefTitle: draft.brief?.title,
            modelSelection: draft.modelSelection,
            subject,
          };
        }),
      );
      const modelSelection =
        snapshot.modelSelection !== undefined &&
        (yield* canGenerateTextWith(settings, snapshot.modelSelection))
          ? snapshot.modelSelection
          : settings.textGenerationModelSelection;
      // Provider runs outside the draft lock so learner edits are never blocked.
      const title = yield* generateTitle({
        subject: snapshot.subject,
        previousTitle: snapshot.title,
        modelSelection,
      });
      return yield* drafts.withLock(input.draftId)(
        Effect.gen(function* () {
          const current = yield* drafts.get(input.draftId);
          if (current === undefined) {
            return yield* new LearnDraftNotFoundError({ draftId: input.draftId });
          }
          if (current.phase !== "drafting" || current.archivedAt !== undefined) {
            return yield* new LearnDraftConflictError({
              draftId: current.id,
              reason: "not-editable",
            });
          }
          if (current.title !== snapshot.title || current.brief?.title !== snapshot.briefTitle) {
            return { title: current.title ?? current.brief?.title ?? title };
          }
          const brief = mergeLearnDraftBrief(current.brief, { title }, "learner");
          yield* drafts.put({
            ...current,
            title,
            brief,
            revision: current.revision + 1,
            updatedAt: yield* nowIso,
          });
          return { title };
        }),
      );
    }

    const entry = (yield* registry.list).find((item) => item.courseUid === input.courseUid);
    if (entry === undefined) {
      return yield* new LearnLibraryCourseNotFoundError({ courseUid: input.courseUid });
    }
    const tree = Option.getOrUndefined(
      yield* learn.getTree({ workspaceRoot: entry.workspaceRoot }).pipe(Effect.option),
    );
    const previousTitle = tree?.title ?? entry.title;
    const subject = courseTitleSubject(entry, tree);
    const title = yield* generateTitle({
      subject,
      previousTitle,
      modelSelection: settings.textGenerationModelSelection,
    });
    const latestEntry = (yield* registry.list).find((item) => item.courseUid === input.courseUid);
    if (latestEntry === undefined) {
      return yield* new LearnLibraryCourseNotFoundError({ courseUid: input.courseUid });
    }
    const latestTree = Option.getOrUndefined(
      yield* learn.getTree({ workspaceRoot: latestEntry.workspaceRoot }).pipe(Effect.option),
    );
    const currentTitle = latestTree?.title ?? latestEntry.title;
    if (previousTitle !== undefined && currentTitle !== previousTitle) {
      return { title: currentTitle ?? title };
    }
    yield* renameCourse({ courseUid: input.courseUid, title });
    return { title };
  });

  return LearnLibraryService.of({
    listLibrary,
    setCourseArchived,
    recordCourseOpened,
    separateDuplicateCourse,
    updateShelf,
    renameCourse,
    deleteCourse,
    regenerateTitle,
  });
});

export const layer = Layer.effect(LearnLibraryService, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      LearnDraftRepository.layer,
      LearnRegistryRepositoryLayer,
      LearnShelfRepository.layer,
      LearnOverlayService.layer,
      LearnGitHistory.layer,
    ),
  ),
);
