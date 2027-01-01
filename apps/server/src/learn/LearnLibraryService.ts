import { CommandId, type ProjectId, type ThreadId } from "@heurel/contracts/baseSchemas";
import {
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
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { isProviderAvailable, isProviderTextGenerationCapable } from "@heurel/contracts/server";
import {
  resolveProjectProviderInstanceEnabled,
  type ServerSettings as ServerSettingsValue,
} from "@heurel/contracts/settings";
import { timeoutResponse } from "@heurel/provider-core/server/textGenerationOperations";
import { mergeLearnDraftBrief } from "@heurel/shared/learnPlanning";
import { deriveLearnCourseId } from "@heurel/shared/learnTree";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { classifyLearnCourseFolder, removeLearnCourseStorage } from "./learnCourseCleanup.ts";
import { makeLearnCourseFiles } from "./learnCourseFiles.ts";
import { makeLearnPrivateNotes } from "./learnPrivateNotes.ts";
import {
  findLearnCourseProjectId,
  hasLiveRunOnThreads,
  isLearnCourseWriting,
} from "./learnCourseRuns.ts";
import { updateLearningTreeMarkdownTitle, updateLearnTreeJsonTitle } from "./learnCourseTitle.ts";
import * as LearnChapterWriter from "./LearnChapterWriter.ts";
import * as LearnChats from "./LearnChats.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import {
  LearnCourseConflictError,
  LearnCourseNotFoundError,
  LearnDraftConflictError,
  LearnDraftNotFoundError,
  type LearnError,
  LearnGenerationError,
  LearnInvalidRequestError,
  LearnLibraryCourseNotFoundError,
  LearnResultsIssueError,
  LearnStorageError,
} from "./LearnErrors.ts";
import * as LearnGitHistory from "./LearnGitHistory.ts";
import { classifyLearnGenerationFailure } from "./LearnIntakeService.ts";
import { removeCourseFromIdeas } from "./learnIdeas.ts";
import * as LearnKnowledgeStore from "./LearnKnowledgeStore.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import {
  compareLearnCourseOriginal,
  createLearnRegistryEntry,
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
  readonly archivedAt: string | undefined;
  /** Undefined when the folder holds a course that does not load. */
  readonly overview: LearnService.LearnCourseOverview | undefined;
  readonly courseUid: string | undefined;
  readonly courseId: string;
  /** Used only when the course has no uid yet. */
  readonly mintedUid: string;
}

interface Binding {
  readonly scanned: ScannedCourse;
  readonly entry: LearnRegistryEntry;
  readonly duplicate: boolean;
}

/**
 * Binds each live course folder to a registry entry. A uid whose recorded folder is gone moved
 * with the folder; a uid or course id at a second live folder is a copy, flagged `duplicate`.
 */
const reconcileLearnLibrary = (input: {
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
  const movedWriters: Array<LearnChapterWriter.MovedCourseWriter> = [];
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
    const movedWriting =
      entry.writing === undefined
        ? undefined
        : {
            ...entry.writing,
            closedAt: entry.writing.closedAt ?? input.at,
            moved: true as const,
          };
    if (movedWriting !== undefined) {
      movedWriters.push({
        courseUid: entry.courseUid,
        oldWorkspaceRoot: entry.workspaceRoot,
        threadId: movedWriting.threadId,
      });
    }
    return replace(entry, {
      ...entry,
      workspaceRoot: course.workspaceRoot,
      projectId: course.projectId,
      ...(movedWriting === undefined ? {} : { writing: movedWriting }),
      updatedAt: input.at,
    });
  };
  const register = (course: ScannedCourse, courseUid: string) => {
    const entry = createLearnRegistryEntry({
      courseUid,
      courseId: course.courseId,
      workspaceRoot: course.workspaceRoot,
      projectId: course.projectId,
      title: course.overview?.title,
      archivedAt: course.archivedAt,
      at: input.at,
    });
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
    const uid = course.courseUid;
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
    if (first === undefined || compareLearnCourseOriginal(binding.entry, first) < 0) {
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
  return { next: changed ? next : input.entries, bindings: resolved, missing, movedWriters };
};

const courseRow = (
  { scanned, entry, duplicate }: Binding,
  isProvisionalThread: (threadId: ThreadId) => boolean = () => false,
): LearnLibraryCourse => {
  const { overview } = scanned;
  const { finished = 0, nextLesson, resultsIssue, total = 0 } = overview ?? {};
  const activeLesson = overview?.activeLesson ?? nextLesson;
  const archivedAt = duplicate ? scanned.archivedAt : entry.archivedAt;
  const issue: LearnLibraryCourseIssue | undefined = duplicate
    ? "duplicate"
    : overview === undefined
      ? "unreadable"
      : undefined;
  return {
    courseUid: entry.courseUid,
    courseId: scanned.courseId,
    courseIdSource: overview?.courseIdSource ?? "folder",
    projectId: scanned.projectId,
    workspaceRoot: scanned.workspaceRoot,
    title: overview?.title ?? entry.title ?? scanned.courseId,
    ...(overview?.goal === undefined ? {} : { goal: overview.goal }),
    edition: entry.edition,
    status:
      archivedAt !== undefined
        ? "archived"
        : total > 0 && finished === total
          ? "completed"
          : "active",
    progress: { mastered: finished, total },
    ...(nextLesson === undefined
      ? {}
      : { nextNodeSlug: nextLesson.slug, nextNodeTitle: nextLesson.title }),
    ...(activeLesson === undefined
      ? {}
      : { activeNodeSlug: activeLesson.slug, activeNodeTitle: activeLesson.title }),
    ...(overview?.lastActiveAt === undefined ? {} : { lastActiveAt: overview.lastActiveAt }),
    ...(overview?.introSeenAt === undefined ? {} : { introSeenAt: overview.introSeenAt }),
    // A copy shares the original's uid but not its conversations.
    ...(duplicate || entry.planningThreadId === undefined
      ? {}
      : { planningThreadId: entry.planningThreadId }),
    ...(duplicate || entry.tutorThreadId === undefined
      ? {}
      : { tutorThreadId: entry.tutorThreadId }),
    authoringThreadIds: duplicate
      ? []
      : entry.authoringThreadIds.filter((id) => !isProvisionalThread(id)),
    ...(archivedAt === undefined ? {} : { archivedAt }),
    ...(issue === undefined ? {} : { issue }),
    ...(resultsIssue === undefined ? {} : { resultsIssue }),
    ...(duplicate ||
    entry.writing === undefined ||
    isProvisionalThread(entry.writing.threadId) ||
    LearnChapterWriter.visibleLearnChapterWriting(entry.writing) === undefined
      ? {}
      : { writing: LearnChapterWriter.visibleLearnChapterWriting(entry.writing)! }),
  };
};

const missingRow = (
  entry: LearnRegistryEntry,
  isProvisionalThread: (threadId: ThreadId) => boolean = () => false,
): LearnLibraryCourse => ({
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
  authoringThreadIds: entry.authoringThreadIds.filter((id) => !isProvisionalThread(id)),
  ...(entry.archivedAt === undefined ? {} : { archivedAt: entry.archivedAt }),
  issue: "missing_folder",
});

const resumeTarget = (bindings: ReadonlyArray<Binding>) => {
  let best: LearnLibraryResumeTarget | undefined;
  for (const binding of bindings) {
    const row = courseRow(binding);
    const handoffSummary = binding.scanned.overview?.handoff;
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
      ...(handoffSummary === undefined ? {} : { handoffSummary }),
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
  const knowledge = yield* LearnKnowledgeStore.LearnKnowledgeStore;
  const drafts = yield* LearnDraftRepository.LearnDraftRepository;
  const chats = yield* LearnChats.LearnChats;
  const chapterWriter = yield* LearnChapterWriter.LearnChapterWriter;
  const materials = yield* LearnMaterialService.LearnMaterialService;
  const projects = yield* ProjectService.ProjectService;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const history = yield* LearnGitHistory.LearnGitHistory;
  const files = yield* makeLearnCourseFiles;
  const privateNotes = yield* makeLearnPrivateNotes;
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

  const hasLiveRun = (threadIds: ReadonlyArray<ThreadId>) =>
    hasLiveRunOnThreads(threadIds).pipe(
      Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
    );

  /**
   * Whether an entry's folder still holds its course, because another one can have taken its place.
   * A folder without a uid belongs to the only entry that has it, and to none when there are more.
   */
  const findInFolder = Effect.fnUntraced(
    function* ({ courseUid, workspaceRoot }: LearnRegistryEntry, isSeen = true) {
      const found = yield* learn.findCourseUid({ workspaceRoot });
      if (found.isUnreadable) return "unreadable";
      if (found.courseUid !== undefined) {
        return found.courseUid === courseUid ? "this-course" : "other-course";
      }
      const key = learnRegistryPathKey(workspaceRoot);
      const isTaken = (yield* registry.list).some(
        (entry) =>
          entry.courseUid !== courseUid && learnRegistryPathKey(entry.workspaceRoot) === key,
      );
      return isSeen && !isTaken ? "this-course" : "other-course";
    },
    Effect.catchTags({
      LearnWorkspaceInvalidError: (error) =>
        error.reason === "not-found" ? Effect.succeed("nothing" as const) : Effect.fail(error),
    }),
  );

  const canDeleteRow = Effect.fnUntraced(function* (
    row: LearnLibraryCourse,
    context: {
      readonly duplicateUids: ReadonlySet<string>;
      readonly unfinishedUids: ReadonlySet<string>;
    },
  ) {
    if (row.issue === "duplicate" || context.duplicateUids.has(row.courseUid)) return false;
    if (context.unfinishedUids.has(row.courseUid)) return false;
    if (row.authoringThreadIds.length > 0 && (yield* hasLiveRun(row.authoringThreadIds))) {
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
    const unfinishedUids = new Set(
      draftList.flatMap((draft) =>
        draft.phase !== "ready" && draft.destination !== undefined
          ? [draft.destination.courseUid]
          : [],
      ),
    );
    return yield* Effect.forEach(
      rows,
      Effect.fnUntraced(function* (row) {
        const canDelete = yield* canDeleteRow(row, { duplicateUids, unfinishedUids });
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
    const identity = yield* overlay.readIdentity(workspace.value).pipe(
      Effect.map(LearnOverlayService.learnIdentityOf),
      Effect.orElseSucceed(() => undefined),
    );
    const overview = yield* learn
      .getOverview({ workspaceRoot: workspace.value.root })
      .pipe(Effect.orElseSucceed(() => undefined));
    const scanned: ScannedCourse = {
      workspaceRoot: workspace.value.root,
      key: learnRegistryPathKey(workspace.value.root),
      projectId: project.id,
      archivedAt: LearnOverlayService.learnIdentityArchivedAt(identity),
      overview,
      // Of a course that does not load, the folder can still say which one it is.
      courseUid: overview?.courseUid ?? LearnOverlayService.learnIdentityUid(identity),
      courseId:
        overview?.courseId ??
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
        // Strip provisional reservations synchronously inside `registry.modify` before awaiting
        // drafts so snapshots spanning rollback never expose nonexistent writer IDs (R10 M1).
        const visibleResult = {
          ...result,
          bindings: result.bindings.map((binding) => ({
            ...binding,
            entry: registry.stripProvisional(binding.entry),
          })),
          missing: result.missing.map(registry.stripProvisional),
        };
        return { next: result.next, result: visibleResult };
      }),
    );
    // Close any moved course's old chapter-writer chat outside `registry.modify`.
    for (const moved of reconciled.movedWriters) {
      yield* chapterWriter.finishMovedCourse(moved);
    }
    // A course still being written, or whose writing failed, shows as its draft instead.
    const draftList = yield* drafts.list;
    const pendingUids = new Set(
      draftList.flatMap((draft) =>
        draft.phase !== "ready" && draft.destination !== undefined
          ? [draft.destination.courseUid]
          : [],
      ),
    );
    const bindings = reconciled.bindings.filter(
      (binding) => binding.duplicate || !pendingUids.has(binding.entry.courseUid),
    );
    const missing = reconciled.missing
      .filter((entry) => !pendingUids.has(entry.courseUid))
      .map((entry) => missingRow(entry, chapterWriter.isProvisionalThread));
    const resume = resumeTarget(bindings);
    const courses = yield* withCanDelete(
      [
        ...bindings.map((binding) => courseRow(binding, chapterWriter.isProvisionalThread)),
        ...missing,
      ],
      draftList,
    );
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

  const serviceScope = yield* Effect.scope;
  /** In the server's scope, so whoever asked first cannot end it for the others. */
  let scan: Fiber.Fiber<LearnLibrarySnapshot, LearnError> | undefined;

  const listLibrary: LearnLibraryService["Service"]["listLibrary"] = Effect.fn(
    "LearnLibraryService.listLibrary",
  )(function* (_input) {
    if (scan === undefined) {
      const started = yield* buildLibrary().pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (scan === started) scan = undefined;
          }),
        ),
        Effect.forkIn(serviceScope),
      );
      scan = started;
    }
    return yield* Fiber.join(scan);
  });

  /** A list that is being read may not have the change yet, so nobody else may get it. */
  const forgetScan = Effect.sync(() => {
    scan = undefined;
  });
  const endingScan =
    <I, A, E>(change: (input: I) => Effect.Effect<A, E>) =>
    (input: I) =>
      Effect.ensuring(change(input), forgetScan);
  yield* learn.onResultSaved(() => forgetScan);
  yield* drafts.stream.pipe(
    Stream.runForEach(() => forgetScan),
    Effect.forkIn(serviceScope),
  );

  /** One course's row from its own folder, without rescanning the library when it loads. */
  const rowOf = Effect.fnUntraced(function* (rawEntry: LearnRegistryEntry) {
    const entry = registry.stripProvisional(rawEntry);
    const scanned =
      entry.projectId === undefined
        ? undefined
        : yield* scanProject({ id: entry.projectId, workspaceRoot: entry.workspaceRoot });
    const isOther = scanned?.courseUid !== undefined && scanned.courseUid !== entry.courseUid;
    if (
      scanned === undefined ||
      isOther ||
      scanned.key !== learnRegistryPathKey(entry.workspaceRoot)
    ) {
      return yield* rowAt(entry.courseUid, entry.workspaceRoot);
    }
    const baseRow: LearnLibraryCourse = courseRow(
      { scanned, entry, duplicate: false },
      chapterWriter.isProvisionalThread,
    );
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
    const applyArchive = Effect.gen(function* () {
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
      if (input.archived) {
        yield* chapterWriter.closeForArchiveLocked(input.courseUid);
      }
      return registry.stripProvisional(entry);
    });
    const entry = input.archived
      ? yield* chapterWriter.withCourseLock(input.courseUid)(applyArchive)
      : yield* applyArchive;
    const latest =
      (yield* registry.listVisible).find((item) => item.courseUid === entry.courseUid) ?? entry;
    // The folder carries the archive too, so it survives a move to another machine.
    yield* Effect.gen(function* () {
      if ((yield* findInFolder(latest)) !== "this-course") return;
      const workspace = yield* overlay.resolveWorkspace(latest.workspaceRoot);
      const read = yield* overlay.readIdentity(workspace);
      const isNew =
        read.status === "missing" && !(yield* exists(yield* overlay.progressFile(workspace)));
      // What identity.json says about the results is for the next opening to put right.
      if (read.status !== "ok" && !isNew) return;
      const identity = LearnOverlayService.learnIdentityOf(read);
      const { archivedAt: _previous, ...kept } =
        identity === undefined || identity.version === 1
          ? { version: 2 as const, courseId: identity?.courseId ?? latest.courseId }
          : identity;
      yield* overlay.writeIdentity(workspace, {
        courseUid: latest.courseUid,
        ...kept,
        ...(latest.archivedAt === undefined ? {} : { archivedAt: latest.archivedAt }),
      });
    }).pipe(
      // The registry holds the archive either way; the folder catches up when next writable.
      Effect.catch((cause) =>
        Effect.logWarning("Could not mark the course folder archived.", {
          courseUid: latest.courseUid,
          cause,
        }),
      ),
    );
    return yield* rowOf(latest);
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
      const found = findLearnRegistryEntryByWorkspace(
        // A missing course can have had the same folder.
        input.courseUid === undefined
          ? entries
          : entries.filter((entry) => entry.courseUid === input.courseUid),
        workspace.root,
      );
      // Planning and authoring conversations are creation activity, never the learner's tutor.
      if (
        found === undefined ||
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
      // First, so a crash after the folder has its new identity never leaves it without its files.
      yield* materials.copyToCourse({ from: row.courseUid, to: courseUid });
      yield* privateNotes.copy({ from: row.courseUid, to: courseUid, courseId });
      yield* learn.separateCourse({
        workspaceRoot: workspace.root,
        courseUid,
        courseId,
        original: {
          courseUid: row.courseUid,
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
        // A copy found by course id alone has a uid of its own, whose entry goes away below.
        forkedFrom:
          library.courses.find(
            (course) => course.issue !== "duplicate" && course.courseId === row.courseId,
          )?.courseUid ?? row.courseUid,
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

  const renameCourse: LearnLibraryService["Service"]["renameCourse"] = Effect.fn(
    "LearnLibraryService.renameCourse",
  )(function* (input) {
    return yield* chapterWriter.withCourseLock(input.courseUid)(
      Effect.gen(function* () {
        const existing = (yield* registry.list).find(
          (entry) => entry.courseUid === input.courseUid,
        );
        if (existing === undefined) {
          return yield* new LearnLibraryCourseNotFoundError({ courseUid: input.courseUid });
        }
        if (LearnChapterWriter.isLearnChapterWritingOpen(existing.writing)) {
          return yield* new LearnCourseConflictError({
            courseUid: input.courseUid,
            reason: "chapter-writing",
          });
        }
        const inFolder = yield* findInFolder(existing);
        // Its title is in the map, which nobody may change without knowing whose it is.
        if (inFolder === "unreadable") {
          return yield* new LearnResultsIssueError({ issue: "results-missing" });
        }
        const workspace =
          inFolder === "this-course"
            ? yield* overlay.resolveWorkspace(existing.workspaceRoot)
            : undefined;
        if (workspace !== undefined) {
          const treeJson = yield* files.read(workspace, "tree.json");
          const updatedJson =
            treeJson === undefined ? null : updateLearnTreeJsonTitle(treeJson, input.title);
          if (updatedJson !== null) {
            yield* files.write(workspace, "tree.json", updatedJson);
          } else {
            const treeMarkdown = yield* files.read(workspace, "LEARNING_TREE.md");
            if (treeMarkdown === undefined) {
              return yield* new LearnCourseNotFoundError({ courseDir: workspace.courseDir });
            }
            const updatedMarkdown = updateLearningTreeMarkdownTitle(treeMarkdown, input.title);
            yield* files.write(workspace, "LEARNING_TREE.md", updatedMarkdown);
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
          const [row] = yield* withCanDelete(
            [missingRow(registry.stripProvisional(updated), chapterWriter.isProvisionalThread)],
            yield* drafts.list,
          );
          return row!;
        }
        return yield* rowOf(updated);
      }),
    );
  });

  const deleteCourse: LearnLibraryService["Service"]["deleteCourse"] = Effect.fn(
    "LearnLibraryService.deleteCourse",
  )(function* (input) {
    const findEntry = Effect.map(registry.list, (entries) =>
      entries.find((item) => item.courseUid === input.courseUid),
    );
    const listed = yield* findEntry;
    const inspect = Effect.gen(function* () {
      const library = yield* buildLibrary();
      const entry = yield* findEntry;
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
          (draft) => draft.phase !== "ready" && draft.destination?.courseUid === input.courseUid,
        )
      ) {
        return yield* new LearnCourseConflictError({
          courseUid: input.courseUid,
          reason: "live-run",
        });
      }
      const foundProjectId = yield* findLearnCourseProjectId(entry).pipe(
        Effect.provideService(ProjectService.ProjectService, projects),
      );
      // The project of a missing course can have another course by now.
      const isProjectOfOther = library.courses.some(
        (course) =>
          course.courseUid !== entry.courseUid &&
          course.issue !== "missing_folder" &&
          course.projectId === foundProjectId,
      );
      const resolvedProjectId = isProjectOfOther ? undefined : foundProjectId;
      if (
        yield* isLearnCourseWriting({ ...entry, projectId: resolvedProjectId }).pipe(
          Effect.provideService(ProjectionStore.ProjectionStoreV2, projections),
        )
      ) {
        return yield* new LearnCourseConflictError({
          courseUid: input.courseUid,
          reason: "live-run",
        });
      }
      return { entry, allDrafts, resolvedProjectId };
    });
    // Establish the interrupt-safe deletion guard before inspecting or closing chats so no automatic
    // chapter writer can reserve or launch while deletion is inspecting, keeping results, or removing files.
    yield* chapterWriter.withDeleteGuard(input.courseUid)(
      Effect.gen(function* () {
        let checked = yield* inspect;
        const threadsToClose = new Set<ThreadId>(checked.entry.authoringThreadIds);
        if (checked.entry.writing !== undefined) threadsToClose.add(checked.entry.writing.threadId);
        if (threadsToClose.size > 0) {
          const before = checked.entry;
          if (
            (yield* classifyLearnCourseFolder(before.workspaceRoot).pipe(
              Effect.provideService(ServerConfig.ServerConfig, config),
              Effect.provideService(FileSystem.FileSystem, fileSystem),
              Effect.provideService(Path.Path, path),
            )).status === "outside"
          ) {
            return yield* new LearnCourseConflictError({
              courseUid: input.courseUid,
              reason: "not-deletable",
            });
          }
          if (before.writing !== undefined && before.writing.closedAt === undefined) {
            yield* chapterWriter.markClosedForDelete(before.courseUid);
          }
          for (const threadId of threadsToClose) {
            if (!(yield* chats.close(threadId))) {
              return yield* new LearnCourseConflictError({
                courseUid: input.courseUid,
                reason: "live-run",
              });
            }
          }
          // A new writer or a different folder can appear while old helpers are stopping.
          checked = yield* inspect;
          if (
            checked.entry.workspaceRoot !== before.workspaceRoot ||
            checked.entry.courseId !== before.courseId ||
            checked.entry.authoringThreadIds.some((id) => !threadsToClose.has(id)) ||
            (checked.entry.writing !== undefined &&
              !threadsToClose.has(checked.entry.writing.threadId))
          ) {
            return yield* new LearnCourseConflictError({
              courseUid: input.courseUid,
              reason: "live-run",
            });
          }
        }
        const deleted = yield* chapterWriter.withCourseLock(input.courseUid)(
          Effect.gen(function* () {
            const finalChecked = yield* inspect;
            const { entry, allDrafts, resolvedProjectId } = finalChecked;
            let holdsOtherCourse = false;
            yield* removeLearnCourseStorage({
              courseUid: entry.courseUid,
              workspaceRoot: entry.workspaceRoot,
              projectId: resolvedProjectId,
              commandId: CommandId.make(`learn-course-delete:${entry.courseUid}:${yield* uuid}`),
              prepareFolder: Effect.gen(function* () {
                // The library gives an entry the course id that it finds in the folder. When that is a new
                // one, the learner has not seen yet what is there now.
                const isSeen = listed === undefined || listed.courseId === entry.courseId;
                const inFolder = yield* findInFolder(entry, isSeen);
                if (inFolder === "unreadable") {
                  return yield* new LearnResultsIssueError({ issue: "results-missing" });
                }
                if (inFolder === "other-course") {
                  holdsOtherCourse = true;
                  return "other-course";
                }
                yield* learn.keepResults({ workspaceRoot: entry.workspaceRoot });
                return "remove";
              }),
              afterFolderRemoved: materials.removeOwner({
                _tag: "Course",
                courseUid: entry.courseUid,
              }),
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
            // Also when the folder was already gone. With another course there, this one lives elsewhere.
            if (!holdsOtherCourse) {
              yield* privateNotes.remove(entry.courseUid).pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("learn course delete could not remove private notes", {
                    courseUid: entry.courseUid,
                    cause,
                  }),
                ),
              );
              yield* knowledge.removeCourse(entry.courseUid).pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("learn course delete could not remove its saved picture", {
                    courseUid: entry.courseUid,
                    cause,
                  }),
                ),
              );
              yield* knowledge
                .changeLinks((links) =>
                  Effect.succeed({ next: removeCourseFromIdeas(links, entry.courseUid) }),
                )
                .pipe(
                  Effect.catch((cause) =>
                    Effect.logWarning("learn course delete could not remove its shared ideas", {
                      courseUid: entry.courseUid,
                      cause,
                    }),
                  ),
                );
            }
            return { entry, allDrafts };
          }),
        );
        const { entry, allDrafts } = deleted;
        yield* chapterWriter.notifyCourseRemoved(entry.courseUid, entry.workspaceRoot);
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
      }),
    );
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

  /** For a title, which does not depend on the results. */
  const readTree = ({ courseUid, workspaceRoot }: LearnRegistryEntry) =>
    learn
      .getTree({ workspaceRoot, showsResultsIssue: true })
      .pipe(
        Effect.option,
        Effect.map(
          Option.filter((tree) => tree.courseUid === undefined || tree.courseUid === courseUid),
        ),
      );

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
    const tree = Option.getOrUndefined(yield* readTree(entry));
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
    const latestTree = Option.getOrUndefined(yield* readTree(latestEntry));
    const currentTitle = latestTree?.title ?? latestEntry.title;
    if (previousTitle !== undefined && currentTitle !== previousTitle) {
      return { title: currentTitle ?? title };
    }
    yield* renameCourse({ courseUid: input.courseUid, title });
    return { title };
  });

  return LearnLibraryService.of({
    listLibrary,
    setCourseArchived: endingScan(setCourseArchived),
    recordCourseOpened: endingScan(recordCourseOpened),
    separateDuplicateCourse: endingScan(separateDuplicateCourse),
    updateShelf: endingScan(updateShelf),
    renameCourse: endingScan(renameCourse),
    deleteCourse: endingScan(deleteCourse),
    regenerateTitle: endingScan(regenerateTitle),
  });
});

export const layer = Layer.effect(LearnLibraryService, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      LearnChapterWriter.layer,
      LearnChats.layer,
      LearnDraftRepository.layer,
      LearnRegistryRepositoryLayer,
      LearnKnowledgeStore.layer,
      LearnShelfRepository.layer,
      LearnOverlayService.layer,
      LearnMaterialService.layer,
    ),
  ),
  Layer.provide(LearnGitHistory.layer),
);
