import {
  LearnCourseRef,
  LearnMaterial,
  type LearnMaterialOwner,
  LearnRemovedMaterial,
  PositiveInt,
} from "@heurel/contracts";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import { LearnStorageError } from "./LearnErrors.ts";

/** An item as it is saved. `contentHash` and `course` stay on the server. */
export const LearnMaterialRecord = Schema.Struct({
  ...LearnMaterial.fields,
  contentHash: Schema.optional(Schema.String),
  course: Schema.optional(LearnCourseRef),
});
export type LearnMaterialRecord = typeof LearnMaterialRecord.Type;

export const LearnMaterialIndex = Schema.Struct({
  version: Schema.Literal(1),
  items: Schema.Array(LearnMaterialRecord),
  removed: Schema.Array(LearnRemovedMaterial),
  nextNumber: PositiveInt,
});
export type LearnMaterialIndex = typeof LearnMaterialIndex.Type;

const LearnMaterialIndexJson = Schema.fromJsonString(LearnMaterialIndex);
const decodeIndex = Schema.decodeUnknownEffect(LearnMaterialIndexJson);
const encodeIndex = Schema.encodeEffect(LearnMaterialIndexJson);

const INDEX = "index.json";
export const LEARN_COURSE_FILES_FOLDER = "learn-files";
export const LEARN_DRAFT_FILES_FOLDER = "draft-files";

const storageError = (operation: "read" | "write", path: string) => (cause: unknown) =>
  new LearnStorageError({ operation, path, cause });

/**
 * Where the learner's files live: a draft's under `<stateDir>/learn-state/draft-files/<draftId>`,
 * a course's under `<baseDir>/learn-files/<courseUid>`. Never in the course folder, which can be in
 * Git, shared, or cleaned. Every name is an ID that Heurel made: `<sourceId>.txt` is the text and
 * `<sourceId>.original.<type>` the file as it came.
 */
export const makeLearnMaterialFiles = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const draftFilesRoot = path.join(config.stateDir, "learn-state", LEARN_DRAFT_FILES_FOLDER);
  const courseFilesRoot = path.join(config.baseDir, LEARN_COURSE_FILES_FOLDER);

  const folderOf = (owner: LearnMaterialOwner) =>
    owner._tag === "Draft"
      ? path.join(draftFilesRoot, owner.draftId)
      : path.join(courseFilesRoot, owner.courseUid);
  const textName = (sourceId: string) => `${sourceId}.txt`;
  const originalName = (sourceId: string, extension: string) => `${sourceId}.original${extension}`;
  const idOf = (name: string) => name.split(".", 1)[0]!;

  /** The plain files of a folder; none when it does not exist. A link never counts. */
  const listFiles = Effect.fnUntraced(function* (folder: string) {
    const names = yield* fileSystem.readDirectory(folder).pipe(
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound" ? Effect.succeed<string[]>([]) : Effect.fail(cause),
      }),
    );
    return yield* Effect.filter(names, (name) => {
      const file = path.join(folder, name);
      return Effect.gen(function* () {
        if (Option.isSome(yield* fileSystem.readLink(file).pipe(Effect.option))) return false;
        return (yield* fileSystem.stat(file)).type === "File";
      });
    });
  });

  // Windows refuses a rename while a virus scanner still holds a new file open.
  const rename = (from: string, to: string) =>
    fileSystem
      .rename(from, to)
      .pipe(Effect.retry({ times: 5, schedule: Schedule.exponential("100 millis") }));

  const copyFile = Effect.fnUntraced(function* (from: string, to: string) {
    yield* fileSystem.copyFile(from, to);
    const [before, after] = yield* Effect.all([fileSystem.readFile(from), fileSystem.readFile(to)]);
    if (!Buffer.from(before).equals(after)) {
      return yield* new LearnStorageError({
        operation: "write",
        path: to,
        cause: new Error("The copy differs from its original."),
      });
    }
  });

  /** Finishes a swap that a crash cut in half: the only copy left has its old name. */
  const recover = Effect.fnUntraced(function* (folder: string) {
    if (yield* fileSystem.exists(folder)) return;
    if (yield* fileSystem.exists(`${folder}.old`)) yield* rename(`${folder}.old`, folder);
  });

  /** Fills a new folder beside `folder`, then lets it take that name. */
  const replaceFolder = Effect.fnUntraced(function* <E, R>(
    folder: string,
    fill: (staging: string) => Effect.Effect<void, E, R>,
  ) {
    const staging = `${folder}.new`;
    const old = `${folder}.old`;
    const discard = (target: string) => fileSystem.remove(target, { recursive: true, force: true });
    yield* recover(folder);
    yield* discard(staging);
    yield* Effect.gen(function* () {
      yield* fileSystem.makeDirectory(staging, { recursive: true });
      yield* fill(staging);
      yield* discard(old);
      yield* Effect.uninterruptible(
        Effect.gen(function* () {
          if (!(yield* fileSystem.exists(folder))) return yield* rename(staging, folder);
          yield* rename(folder, old);
          yield* rename(staging, folder).pipe(
            Effect.tapError(() => rename(old, folder).pipe(Effect.ignore)),
          );
        }),
      );
    }).pipe(Effect.onError(() => discard(staging).pipe(Effect.ignore)));
    yield* discard(old).pipe(Effect.ignore({ log: true }));
  });

  const readIndex = Effect.fnUntraced(function* (folder: string) {
    const filePath = path.join(folder, INDEX);
    const text = yield* fileSystem.readFileString(filePath).pipe(
      Effect.map((contents): string | undefined => contents),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound" ? Effect.undefined : Effect.fail(cause),
      }),
      Effect.mapError(storageError("read", filePath)),
    );
    if (text === undefined) return undefined;
    return yield* decodeIndex(text).pipe(Effect.mapError(storageError("read", filePath)));
  });

  const writeIndex = Effect.fnUntraced(function* (folder: string, index: LearnMaterialIndex) {
    const filePath = path.join(folder, INDEX);
    const contents = yield* encodeIndex(index).pipe(
      Effect.mapError(storageError("write", filePath)),
    );
    yield* writeText(filePath, contents);
  });

  const writeText = (filePath: string, contents: string) =>
    writeFileStringAtomically({ filePath, contents }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(storageError("write", filePath)),
    );

  const copyItems = Effect.fnUntraced(function* (
    from: string,
    to: string,
    wants: (sourceId: string) => boolean,
  ) {
    const names = (yield* listFiles(from)).filter((name) => name !== INDEX && wants(idOf(name)));
    yield* Effect.forEach(names, (name) => copyFile(path.join(from, name), path.join(to, name)), {
      discard: true,
    });
  });

  const removeItem = Effect.fnUntraced(function* (folder: string, sourceId: string) {
    for (const name of yield* listFiles(folder)) {
      if (idOf(name) === sourceId) {
        yield* fileSystem.remove(path.join(folder, name), { force: true });
      }
    }
  });

  const listedIn = Effect.fnUntraced(function* (input: {
    readonly to: string;
    readonly listed?: ReadonlySet<string> | undefined;
  }) {
    if (input.listed !== undefined) return input.listed;
    const index = yield* readIndex(input.to);
    return new Set<string>(index?.items.map((item) => item.sourceId));
  });

  /**
   * Copies a whole owner's folder. Where the target already has one, only files that its list names
   * and that are gone from it, so running this again repairs a copy and never undoes a removal.
   */
  const copyFolder = Effect.fnUntraced(function* (input: {
    readonly from: string;
    readonly to: string;
    /** The target's list when it is not in its own `index.json`. */
    readonly listed?: ReadonlySet<string> | undefined;
  }) {
    const { from, to } = input;
    const source = (yield* fileSystem.exists(from)) ? from : `${from}.old`;
    if (!(yield* fileSystem.exists(source))) return;
    yield* recover(to);
    if (!(yield* fileSystem.exists(to))) {
      return yield* replaceFolder(to, (staging) =>
        Effect.gen(function* () {
          for (const name of yield* listFiles(source)) {
            yield* copyFile(path.join(source, name), path.join(staging, name));
          }
        }),
      );
    }
    const listed = yield* listedIn(input);
    const present = new Set(yield* listFiles(to));
    for (const name of yield* listFiles(source)) {
      if (name === INDEX || present.has(name) || !listed.has(idOf(name))) continue;
      yield* copyFile(path.join(source, name), path.join(to, name));
    }
  });

  /** Whether `copyFolder` with the same input would copy anything. */
  const lacksFiles = Effect.fnUntraced(function* (input: Parameters<typeof copyFolder>[0]) {
    const { from, to } = input;
    if (!(yield* fileSystem.exists(from))) return false;
    if (!(yield* fileSystem.exists(to))) return !(yield* fileSystem.exists(`${to}.old`));
    const present = new Set(yield* listFiles(to));
    const listed = yield* listedIn(input);
    return (yield* listFiles(from)).some((name) => !present.has(name) && listed.has(idOf(name)));
  });

  return {
    draftFilesRoot,
    courseFilesRoot,
    folderOf,
    textName,
    originalName,
    idOf,
    listFiles,
    copyFile,
    recover,
    replaceFolder,
    readIndex,
    writeIndex,
    writeText,
    copyItems,
    removeItem,
    copyFolder,
    lacksFiles,
  };
});

export type LearnMaterialFiles = Effect.Success<typeof makeLearnMaterialFiles>;

/** A file system error keeps its cause, from which `LearnMaterialService` can tell a full disk. */
export const toMaterialStorageError =
  (operation: "read" | "write", path: string) =>
  (error: PlatformError.PlatformError | LearnStorageError): LearnStorageError =>
    error._tag === "LearnStorageError" ? error : storageError(operation, path)(error);
