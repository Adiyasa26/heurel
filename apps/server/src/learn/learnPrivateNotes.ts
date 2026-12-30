import { LearnNoteRecord } from "@heurel/contracts/learn";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import { LearnStorageError } from "./LearnErrors.ts";

const LearnNotesFile = Schema.fromJsonString(
  Schema.Struct({ version: Schema.Literal(1), notes: Schema.Array(LearnNoteRecord) }),
);
const decodeNotes = Schema.decodeUnknownEffect(LearnNotesFile);
const encodeNotes = Schema.encodeEffect(LearnNotesFile);

export const parseLearnNotes = (text: string) =>
  Effect.map(decodeNotes(text), ({ notes }) => notes);
export const formatLearnNotes = (notes: ReadonlyArray<LearnNoteRecord>) =>
  encodeNotes({ version: 1, notes });

/**
 * Notes that the learner marked "Private to me", in `<stateDir>/learn-state/courses/<courseUid>`.
 * Never in the course folder: a tutor with full access can read every file there.
 */
export const makeLearnPrivateNotes = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const folderOf = (courseUid: string) =>
    path.join(config.stateDir, "learn-state", "courses", courseUid);
  const fileOf = (courseUid: string) => path.join(folderOf(courseUid), "private-notes.json");
  const failed = (operation: "read" | "write", target: string) => (cause: unknown) =>
    new LearnStorageError({ operation, path: target, cause });

  const read = Effect.fn("learnPrivateNotes.read")(function* (courseUid: string) {
    const file = fileOf(courseUid);
    return yield* fileSystem.readFileString(file).pipe(
      Effect.flatMap(parseLearnNotes),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.succeed<ReadonlyArray<LearnNoteRecord>>([])
            : Effect.fail(cause),
      }),
      Effect.mapError(failed("read", file)),
    );
  });

  const write = Effect.fn("learnPrivateNotes.write")(function* (
    courseUid: string,
    notes: ReadonlyArray<LearnNoteRecord>,
  ) {
    const filePath = fileOf(courseUid);
    yield* formatLearnNotes(notes).pipe(
      Effect.tap(() => fileSystem.makeDirectory(folderOf(courseUid), { recursive: true })),
      Effect.flatMap((contents) => writeFileStringAtomically({ filePath, contents })),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(failed("write", filePath)),
    );
  });

  /** Gives a copied course its own notes. Does nothing when the original has none. */
  const copy = Effect.fn("learnPrivateNotes.copy")(function* (input: {
    readonly from: string;
    readonly to: string;
    readonly courseId: string;
  }) {
    const notes = yield* read(input.from);
    if (notes.length === 0) return;
    yield* write(
      input.to,
      notes.map((note) => ({ ...note, courseId: input.courseId })),
    );
  });

  const remove = Effect.fn("learnPrivateNotes.remove")(function* (courseUid: string) {
    const file = fileOf(courseUid);
    yield* fileSystem.remove(file, { force: true }).pipe(Effect.mapError(failed("write", file)));
  });

  return { read, write, copy, remove };
});
