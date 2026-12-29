import { IsoDateTime, PositiveInt, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import { LearnChapterWriting, LearnCourseId, LearnCourseUid } from "@heurel/contracts/learn";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import { normalizeProjectPathForComparison } from "@heurel/shared/path";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { LearnStorageError } from "./LearnErrors.ts";

/** What this server knows about a course beyond its folder: identity, project and thread roles. */
export const LearnRegistryEntry = Schema.Struct({
  courseUid: LearnCourseUid,
  courseId: LearnCourseId,
  /** The course folder's real path when last seen. */
  workspaceRoot: Schema.String,
  projectId: Schema.optional(ProjectId),
  title: Schema.optional(Schema.String),
  edition: PositiveInt,
  planningThreadId: Schema.optional(ThreadId),
  tutorThreadId: Schema.optional(ThreadId),
  authoringThreadIds: Schema.Array(ThreadId),
  forkedFrom: Schema.optional(LearnCourseUid),
  archivedAt: Schema.optional(IsoDateTime),
  writing: Schema.optional(LearnChapterWriting),
  /** Automatic writer thread ID persisted while its helper family finishes after `writing` clears. */
  activeAutoThreadId: Schema.optional(ThreadId),
  /** Stage suppressed from automatic retries after a pre-chat automatic launch failure (Case #31). */
  suppressedAutoStage: Schema.optional(Schema.String),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LearnRegistryEntry = typeof LearnRegistryEntry.Type;

/** Builds a new course registry entry; shared by library reconciliation and direct chapter writes. */
export const createLearnRegistryEntry = (input: {
  readonly courseUid: string;
  readonly courseId: string;
  readonly workspaceRoot: string;
  readonly projectId?: ProjectId | undefined;
  readonly title?: string | undefined;
  readonly archivedAt?: string | undefined;
  readonly at: string;
}): LearnRegistryEntry => ({
  courseUid: input.courseUid,
  courseId: input.courseId,
  workspaceRoot: input.workspaceRoot,
  ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
  ...(input.title === undefined ? {} : { title: input.title }),
  edition: 1,
  authoringThreadIds: [],
  ...(input.archivedAt === undefined ? {} : { archivedAt: input.archivedAt }),
  createdAt: input.at,
  updatedAt: input.at,
});

const LearnRegistryFile = Schema.Struct({
  version: Schema.Literal(1),
  courses: Schema.Array(LearnRegistryEntry),
});
const LearnRegistryJson = Schema.fromJsonString(LearnRegistryFile);
export const decodeRegistry = Schema.decodeUnknownEffect(LearnRegistryJson);
const encodeRegistry = Schema.encodeEffect(LearnRegistryJson);

export const learnRegistryPathKey = normalizeProjectPathForComparison;

/**
 * Deterministic original/duplicate ordering shared by the library and automatic chapter writer.
 * Earlier `createdAt` wins; equal timestamps break ties by ordinal normalized path key, then UID.
 */
export const compareLearnCourseOriginal = (
  a: Pick<LearnRegistryEntry, "createdAt" | "workspaceRoot" | "courseUid">,
  b: Pick<LearnRegistryEntry, "createdAt" | "workspaceRoot" | "courseUid">,
): number => {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  const aKey = learnRegistryPathKey(a.workspaceRoot);
  const bKey = learnRegistryPathKey(b.workspaceRoot);
  if (aKey !== bKey) return aKey < bKey ? -1 : 1;
  if (a.courseUid !== b.courseUid) return a.courseUid < b.courseUid ? -1 : 1;
  return 0;
};

export const findLearnRegistryEntryByWorkspace = (
  entries: ReadonlyArray<LearnRegistryEntry>,
  workspaceRoot: string,
): LearnRegistryEntry | undefined => {
  const key = learnRegistryPathKey(workspaceRoot);
  return entries.find((entry) => learnRegistryPathKey(entry.workspaceRoot) === key);
};

/**
 * `<stateDir>/learn-state/registry.json`, outside the course folders and the database, so Learn
 * adds no migration. One writer at a time; reads come from memory.
 */
export class LearnRegistryRepository extends Context.Service<
  LearnRegistryRepository,
  {
    readonly list: Effect.Effect<ReadonlyArray<LearnRegistryEntry>>;
    /** Replaces the whole registry with `next` when it differs from what `update` was given. */
    readonly modify: <A, E, R>(
      update: (
        entries: ReadonlyArray<LearnRegistryEntry>,
      ) => Effect.Effect<
        { readonly next: ReadonlyArray<LearnRegistryEntry>; readonly result: A },
        E,
        R
      >,
    ) => Effect.Effect<A, E | LearnStorageError, R>;
    /** Marks an unlaunched automatic writer thread as provisional so all public snapshots hide it. */
    readonly markProvisionalThread: (threadId: ThreadId) => void;
    readonly clearProvisionalThread: (threadId: ThreadId) => void;
    readonly isProvisionalThread: (threadId: ThreadId) => boolean;
    /** Strips provisional writing/authoring thread IDs synchronously at read time (R10 M1). */
    readonly stripProvisional: (entry: LearnRegistryEntry) => LearnRegistryEntry;
    /** Snapshot of all registry entries with provisional reservations stripped atomically at read time. */
    readonly listVisible: Effect.Effect<ReadonlyArray<LearnRegistryEntry>>;
  }
>()("heurel/learn/LearnRegistryRepository") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(config.stateDir, "learn-state", "registry.json");

  // The library rebuilds the registry from course folders, so a corrupt file must not stop boot.
  const setAsideCorrupt = Effect.fnUntraced(function* (cause: unknown) {
    const stamp = (yield* DateTime.now).epochMilliseconds;
    const backup = path.join(path.dirname(filePath), `registry.corrupt.${stamp}.json`);
    yield* Effect.logError("Learn registry is unreadable; starting from an empty registry.", {
      path: filePath,
      backup,
      cause,
    });
    yield* fileSystem.rename(filePath, backup).pipe(
      Effect.catch((renameCause) =>
        Effect.logWarning("Could not set the unreadable Learn registry aside.", {
          path: filePath,
          cause: renameCause,
        }),
      ),
    );
    return [] as ReadonlyArray<LearnRegistryEntry>;
  });

  const initial = yield* fileSystem.readFileString(filePath).pipe(
    Effect.flatMap(decodeRegistry),
    Effect.map((file) => file.courses),
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeed<ReadonlyArray<LearnRegistryEntry>>([])
          : Effect.fail(new LearnStorageError({ operation: "read", path: filePath, cause })),
      SchemaError: setAsideCorrupt,
    }),
  );
  const entries = yield* Ref.make(initial);
  const writes = yield* Semaphore.make(1);
  const provisionalThreads = new Set<ThreadId>();

  const persist = Effect.fn("LearnRegistryRepository.persist")(function* (
    next: ReadonlyArray<LearnRegistryEntry>,
  ) {
    const toError = (cause: unknown) =>
      new LearnStorageError({ operation: "write", path: filePath, cause });
    const text = yield* encodeRegistry({ version: 1, courses: next }).pipe(
      Effect.mapError(toError),
    );
    yield* fileSystem
      .makeDirectory(path.dirname(filePath), { recursive: true })
      .pipe(Effect.mapError(toError));
    yield* writeFileStringAtomically({ filePath, contents: text }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(toError),
    );
  });

  const modify: LearnRegistryRepository["Service"]["modify"] = (update) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* Ref.get(entries);
        const { next, result } = yield* update(current);
        if (next !== current) {
          yield* persist(next);
          yield* Ref.set(entries, next);
        }
        return result;
      }),
    );

  const stripProvisional = (entry: LearnRegistryEntry): LearnRegistryEntry => {
    const hasProvisionalWriting =
      entry.writing !== undefined && provisionalThreads.has(entry.writing.threadId);
    const hasProvisionalAuthoring = entry.authoringThreadIds.some((id) =>
      provisionalThreads.has(id),
    );
    if (!hasProvisionalWriting && !hasProvisionalAuthoring) return entry;
    const { writing: _hiddenWriting, ...rest } = entry;
    return {
      ...rest,
      ...(hasProvisionalWriting || entry.writing === undefined ? {} : { writing: entry.writing }),
      authoringThreadIds: hasProvisionalAuthoring
        ? entry.authoringThreadIds.filter((id) => !provisionalThreads.has(id))
        : entry.authoringThreadIds,
    };
  };

  return LearnRegistryRepository.of({
    list: Ref.get(entries),
    modify,
    markProvisionalThread: (threadId) => {
      provisionalThreads.add(threadId);
    },
    clearProvisionalThread: (threadId) => {
      provisionalThreads.delete(threadId);
    },
    isProvisionalThread: (threadId) => provisionalThreads.has(threadId),
    stripProvisional,
    listVisible: Ref.get(entries).pipe(Effect.map((items) => items.map(stripProvisional))),
  });
});

export const layer = Layer.effect(LearnRegistryRepository, make);
