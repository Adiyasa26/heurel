import type {
  LearnAskMarginQuestionInput,
  LearnCreateDraftFromNotesInput,
  LearnCreateNoteInput,
  LearnDeleteNoteInput,
  LearnGetNotebookInput,
  LearnJournalEntry,
  LearnJournalNote,
  LearnLessonNote,
  LearnListNotesInput,
  LearnManualNote,
  LearnMarginQaNote,
  LearnMarginTurn,
  LearnNotebook,
  LearnNoteRecord,
  LearnReanchorNoteInput,
  LearnSetNotePrivacyInput,
  LearnUpdateNoteInput,
} from "@heurel/contracts/learn";
import { LEARN_MARGIN_MAX_TURNS } from "@heurel/contracts/learn";
import { formatLearnNotebookMarkdown, sortLearnNotebook } from "@heurel/shared/learnNotebook";
import { LEARN_PROFILE_GENERATION_MAX_CHARS } from "@heurel/shared/learnProfile";
import { type LearnTextRange, resolveLearnSelectionAnchor } from "@heurel/shared/learnTree";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";

import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import {
  type LearnError,
  LearnInvalidRequestError,
  LearnNodeNotFoundError,
  LearnNoteNotFoundError,
} from "./LearnErrors.ts";
import { classifyLearnGenerationFailure } from "./LearnIntakeService.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import { makeLearnPrivateNotes } from "./learnPrivateNotes.ts";
import * as LearnProfileService from "./LearnProfileService.ts";
import { hasLikelySecret } from "./learnSecrets.ts";
import * as LearnService from "./LearnService.ts";

const ANSWER_RESPONSE_TIMEOUT = "60 seconds" as const;

/** The learner's notes on a course, and the short answers beside a passage. */
export class LearnNoteService extends Context.Service<
  LearnNoteService,
  {
    readonly listNotes: (
      input: LearnListNotesInput,
    ) => Effect.Effect<ReadonlyArray<LearnLessonNote>, LearnError>;
    /** Every note and journal entry of the course, in reading order. */
    readonly getNotebook: (
      input: LearnGetNotebookInput,
    ) => Effect.Effect<LearnNotebook, LearnError>;
    /** What a tutor may read: never a private note, also not one whose move is unfinished. */
    readonly listSharedNotes: (
      input: LearnGetNotebookInput,
    ) => Effect.Effect<ReadonlyArray<LearnNoteRecord>, LearnError>;
    /** The chosen notes as one text in reading order. Refuses private ones without permission. */
    readonly exportNotes: (
      input: Pick<
        LearnCreateDraftFromNotesInput,
        "workspaceRoot" | "courseId" | "noteIds" | "privateNoteIds"
      >,
    ) => Effect.Effect<string, LearnError>;
    /** Asks the selected model once, without tools, and keeps the answer beside the passage. */
    readonly askMarginQuestion: (
      input: LearnAskMarginQuestionInput,
    ) => Effect.Effect<LearnMarginQaNote, LearnError>;
    readonly createNote: (
      input: LearnCreateNoteInput,
    ) => Effect.Effect<LearnManualNote, LearnError>;
    readonly updateNote: (
      input: LearnUpdateNoteInput,
    ) => Effect.Effect<LearnLessonNote, LearnError>;
    /** Moves the note between the course folder and Heurel's own private folder. */
    readonly setNotePrivacy: (
      input: LearnSetNotePrivacyInput,
    ) => Effect.Effect<LearnNoteRecord, LearnError>;
    readonly reanchorNote: (
      input: LearnReanchorNoteInput,
    ) => Effect.Effect<LearnLessonNote, LearnError>;
    readonly deleteNote: (input: LearnDeleteNoteInput) => Effect.Effect<void, LearnError>;
  }
>()("heurel/learn/LearnNoteService") {}

/** The files with the notes of a course, each note in one of them. */
interface StoredNotes {
  readonly shared: ReadonlyArray<LearnNoteRecord>;
  /** The entries of `journal.md`. */
  readonly journal: ReadonlyArray<LearnJournalNote>;
  readonly own: ReadonlyArray<LearnNoteRecord>;
}

const holdsSecret = (texts: ReadonlyArray<string>) =>
  texts.some((text) => hasLikelySecret(Buffer.from(text, "utf8")));

const textsOf = (note: LearnNoteRecord): ReadonlyArray<string> => {
  switch (note.kind) {
    case "journal":
      return [note.body];
    case "note":
      return [note.simplified?.text ?? "", note.body];
    case "margin-qa":
      return [
        note.simplified?.text ?? "",
        ...note.turns.flatMap(({ answer, question }) => [question, answer]),
      ];
  }
};

const isJournalNote = (note: LearnNoteRecord): note is LearnJournalNote => note.kind === "journal";
const isLessonNote = (note: LearnNoteRecord): note is LearnLessonNote => note.kind !== "journal";

const toJournalNote = (
  courseId: string,
  { createdAt, id, kind, nodeSlug, text }: LearnJournalEntry,
): LearnJournalNote => ({
  id,
  kind: "journal",
  entryKind: kind,
  courseId,
  ...(nodeSlug === undefined ? {} : { nodeSlug }),
  body: text.trim(),
  isPrivate: false,
  createdAt,
  updatedAt: createdAt,
});

const toJournalEntry = (note: LearnJournalNote): LearnJournalEntry => ({
  id: note.id,
  kind: note.entryKind,
  text: note.body,
  ...(note.nodeSlug === undefined ? {} : { nodeSlug: note.nodeSlug }),
  createdAt: note.createdAt,
});

const withoutEntries =
  (ids: ReadonlySet<string>) =>
  (entries: ReadonlyArray<LearnJournalEntry>): ReadonlyArray<LearnJournalEntry> =>
    entries.some(({ id }) => ids.has(id)) ? entries.filter(({ id }) => !ids.has(id)) : entries;

/**
 * A crash while a note changed places leaves it in both files. The later one is right, and when
 * nobody can say, the note stays private. A journal entry has no time of its last change, so there
 * nobody can say.
 */
const settle = ({ journal, own, shared }: StoredNotes): StoredNotes => {
  const sharedAt = new Map(shared.map((note) => [note.id, note.updatedAt]));
  const kept = own.filter(({ id, updatedAt }) => {
    const other = sharedAt.get(id);
    return other === undefined || updatedAt >= other;
  });
  const ownIds = new Set(kept.map((note) => note.id));
  return {
    own: kept,
    shared: shared.filter((note) => !ownIds.has(note.id)),
    journal: journal.filter((note) => !ownIds.has(note.id)),
  };
};

/** The passage with the paragraph before and after it. */
export const learnPassageContext = (material: string, { end, start }: LearnTextRange) => {
  const paragraph = material.lastIndexOf("\n\n", start);
  const before = paragraph <= 0 ? -1 : material.lastIndexOf("\n\n", paragraph - 1);
  const own = material.indexOf("\n\n", end);
  const after = own === -1 ? -1 : material.indexOf("\n\n", own + 2);
  return material.slice(before === -1 ? 0 : before + 2, after === -1 ? undefined : after);
};

const make = Effect.gen(function* () {
  const learn = yield* LearnService.LearnService;
  const overlay = yield* LearnOverlayService.LearnOverlayService;
  const learnProfile = yield* LearnProfileService.LearnProfileService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const random = yield* SecureRandom.SecureRandom;
  const privateNotes = yield* makeLearnPrivateNotes;
  // One for all courses, because a copied folder shares its private notes with the original.
  const writes = yield* Semaphore.make(1);
  const locked = writes.withPermits(1);
  const now = Effect.map(DateTime.now, DateTime.formatIso);

  const findLesson = Effect.fnUntraced(function* (
    course: LearnService.LearnNoteCourse,
    ref: { readonly nodeSlug: string; readonly lessonId?: string | undefined },
  ) {
    const lesson = course.findLesson(ref);
    if (lesson === undefined) {
      return yield* new LearnNodeNotFoundError({
        courseId: course.courseId,
        nodeSlug: ref.nodeSlug,
      });
    }
    if (lesson.locked) {
      return yield* new LearnInvalidRequestError({
        reason: "node-locked",
        nodeSlug: lesson.slug,
      });
    }
    return lesson;
  });

  const requireRange = Effect.fnUntraced(function* (
    lesson: LearnService.LearnNoteLesson,
    anchor: LearnMarginQaNote["anchor"],
  ) {
    const range = resolveLearnSelectionAnchor(lesson.material, anchor);
    if (range === null) {
      return yield* new LearnInvalidRequestError({
        reason: "anchor-unresolved",
        nodeSlug: lesson.slug,
      });
    }
    return range;
  });

  /** The note under the name that its lesson has now, and whether its passage is still there. */
  const follow = <Note extends LearnNoteRecord>(
    course: LearnService.LearnNoteCourse,
    stored: Note,
  ): Note => {
    const { orphaned: _orphaned, ...rest } = stored;
    const note = rest as Note;
    if (note.nodeSlug === undefined) return note;
    const lesson = course.findLesson({ nodeSlug: note.nodeSlug, lessonId: note.lessonId });
    if (lesson === undefined) return { ...note, orphaned: true };
    const isLost =
      isLessonNote(note) &&
      note.anchor !== undefined &&
      !lesson.locked &&
      resolveLearnSelectionAnchor(lesson.material, note.anchor) === null;
    return {
      ...note,
      nodeSlug: lesson.slug,
      ...(lesson.lessonId === undefined ? {} : { lessonId: lesson.lessonId }),
      ...(isLost ? { orphaned: true } : {}),
    };
  };

  /** Where the passage of a note is in its lesson now. */
  const startOf = (course: LearnService.LearnNoteCourse, note: LearnNoteRecord) => {
    if (!isLessonNote(note) || note.anchor === undefined || note.nodeSlug === undefined) return;
    const lesson = course.findLesson({ nodeSlug: note.nodeSlug, lessonId: note.lessonId });
    const range =
      lesson === undefined ? null : resolveLearnSelectionAnchor(lesson.material, note.anchor);
    return range?.start ?? note.anchor.start;
  };

  const writeShared = (
    course: LearnService.LearnNoteCourse,
    notes: ReadonlyArray<LearnNoteRecord>,
  ) => overlay.writeMarginNotes(course.workspace, course.courseId, notes);

  /** Fails when a leftover copy cannot be cleaned up, so no change can bring that copy back. */
  const read = Effect.fnUntraced(function* (course: LearnService.LearnNoteCourse) {
    const { cleanUp, settled } = yield* readSettled(course);
    yield* cleanUp;
    return settled;
  });

  const readSettled = Effect.fnUntraced(function* (course: LearnService.LearnNoteCourse) {
    const { courseUid } = course;
    const stored: StoredNotes = {
      shared: yield* overlay.readMarginNotes(course.workspace, course.courseId),
      journal: (yield* overlay.readJournal(course.workspace)).map((entry) =>
        toJournalNote(course.courseId, entry),
      ),
      own: courseUid === undefined ? [] : yield* privateNotes.read(courseUid),
    };
    const decided = settle(stored);
    const leftovers = stored.journal.filter((entry) => !decided.journal.includes(entry));
    const wholeness = yield* Effect.forEach(leftovers, ({ id }) =>
      overlay.isJournalEntryWhole(course.workspace, id),
    );
    // The learner can have edited the entry in the file since, so that text is kept as its own note.
    const edited = leftovers.filter(
      ({ body }, index) =>
        wholeness[index] === true &&
        !decided.own.some((note) => isJournalNote(note) && note.body === body),
    );
    const rescued = yield* Effect.forEach(edited, (entry) =>
      Effect.map(random.uuidV4(), (uuid): LearnJournalNote => ({
        ...entry,
        id: `journal-${uuid}`,
        isPrivate: true,
      })),
    );
    const settled: StoredNotes = { ...decided, own: [...decided.own, ...rescued] };
    const cleanUp = Effect.gen(function* () {
      if (
        courseUid !== undefined &&
        (rescued.length > 0 || decided.own.length < stored.own.length)
      ) {
        yield* privateNotes.write(courseUid, settled.own);
      }
      if (settled.shared.length < stored.shared.length) yield* writeShared(course, settled.shared);
      if (leftovers.length === 0) return;
      if (wholeness.includes(false)) {
        return yield* new LearnInvalidRequestError({ reason: "journal-entry-not-whole" });
      }
      // An entry that changed again since the read stays, and the next read looks at it.
      yield* learn.changeJournal(course.workspace, (entries) =>
        withoutEntries(
          new Set(
            entries
              .filter(({ id, text }) =>
                leftovers.some((entry) => entry.id === id && entry.body === text.trim()),
              )
              .map(({ id }) => id),
          ),
        )(entries),
      );
    });
    return { cleanUp, settled };
  });

  /** A note that becomes private or is deleted must not stay readable under an older course id. */
  const dropCopies = (
    { courseId, workspace }: LearnService.LearnNoteCourse,
    notes: ReadonlyArray<LearnNoteRecord>,
  ) => learn.dropMarginNoteCopies(workspace, courseId, notes);

  const requireNote = Effect.fnUntraced(function* (
    course: LearnService.LearnNoteCourse,
    stored: StoredNotes,
    noteId: string,
  ) {
    const note = [...stored.own, ...stored.shared, ...stored.journal].find(
      ({ id }) => id === noteId,
    );
    if (note === undefined) return yield* new LearnNoteNotFoundError({ noteId });
    return follow(course, note);
  });

  /**
   * Changes the notes of a course. It reads the course inside the lock, because another call can
   * have given it its uid, or it can have been separated or deleted, since the caller looked.
   */
  const changing = <A>(
    ref: Parameters<typeof learn.readNoteCourse>[0],
    use: (
      course: LearnService.LearnNoteCourse,
      stored: StoredNotes,
    ) => Effect.Effect<A, LearnError>,
  ) =>
    locked(
      Effect.gen(function* () {
        const course = yield* learn.readNoteCourse(ref, { forChange: true });
        return yield* use(course, yield* read(course));
      }),
    );

  /** Whether `journal.md` still has this text. An editor can save the file at any time. */
  const isUnchanged = Effect.fnUntraced(function* (
    { workspace }: LearnService.LearnNoteCourse,
    { body, id }: LearnJournalNote,
  ) {
    const entry = (yield* overlay.readJournal(workspace)).find((other) => other.id === id);
    return entry?.text.trim() === body && (yield* overlay.isJournalEntryWhole(workspace, id));
  });

  /**
   * Saves `note` in the file that its privacy asks for, then takes it out of the other one. In
   * this order a crash between the two loses nothing, and {@link settle} finishes the move.
   */
  const store = Effect.fnUntraced(function* (
    course: LearnService.LearnNoteCourse,
    stored: StoredNotes,
    changed: LearnNoteRecord,
  ) {
    const { orphaned: _orphaned, ...note } = changed;
    if (!note.isPrivate && holdsSecret(textsOf(note))) {
      return yield* new LearnInvalidRequestError({ reason: "note-secret" });
    }
    const put = (notes: ReadonlyArray<LearnNoteRecord>) =>
      notes.some(({ id }) => id === note.id)
        ? notes.map((other) => (other.id === note.id ? note : other))
        : [...notes, note];
    const drop = (notes: ReadonlyArray<LearnNoteRecord>) =>
      notes.filter(({ id }) => id !== note.id);
    const courseUid =
      course.courseUid ?? (note.isPrivate ? yield* course.ensureCourseUid : undefined);
    const storedOwn =
      course.courseUid === undefined && courseUid !== undefined
        ? yield* privateNotes.read(courseUid)
        : stored.own;
    const entry = note.isPrivate ? stored.journal.find(({ id }) => id === note.id) : undefined;
    if (entry !== undefined)
      yield* learn.dropAnsweredJournalProposals(course.workspace, course.courseId);
    if (note.isPrivate && stored.shared.some(({ id }) => id === note.id)) {
      yield* dropCopies(course, [note]);
    }
    yield* Effect.uninterruptible(
      Effect.gen(function* () {
        if (note.isPrivate && courseUid !== undefined) {
          yield* privateNotes.write(courseUid, put(storedOwn));
          if (entry !== undefined && !(yield* isUnchanged(course, entry))) {
            yield* privateNotes.write(courseUid, storedOwn);
            return yield* new LearnInvalidRequestError({ reason: "note-changed" });
          }
          const shared = drop(stored.shared);
          if (shared.length < stored.shared.length) yield* writeShared(course, shared);
          yield* learn.changeJournal(course.workspace, withoutEntries(new Set([note.id])));
          return;
        }
        if (note.kind === "journal") {
          yield* learn.changeJournal(course.workspace, (entries) =>
            entries.some(({ id }) => id === note.id) ? entries : [...entries, toJournalEntry(note)],
          );
        } else yield* writeShared(course, put(stored.shared));
        const own = drop(storedOwn);
        if (courseUid !== undefined && own.length < storedOwn.length) {
          yield* privateNotes.write(courseUid, own);
        }
      }),
    );
  });

  /** Never earlier than before, also when the clock went back: `settle` compares these. */
  const laterThan = (note: LearnNoteRecord) =>
    Effect.map(now, (at) => (at > note.updatedAt ? at : note.updatedAt));

  const change = <Note extends LearnNoteRecord>(
    input: Parameters<typeof learn.readNoteCourse>[0] & { readonly noteId: string },
    edit: (
      note: LearnNoteRecord,
      course: LearnService.LearnNoteCourse,
    ) => Effect.Effect<Note, LearnError>,
  ) =>
    changing(
      input,
      Effect.fnUntraced(function* (course, stored) {
        const before = yield* requireNote(course, stored, input.noteId);
        const after = { ...(yield* edit(before, course)), updatedAt: yield* laterThan(before) };
        yield* store(course, stored, after);
        return follow(course, after);
      }),
    );

  const readAll = (input: Parameters<typeof learn.readNoteCourse>[0]) =>
    locked(
      Effect.gen(function* () {
        const course = yield* learn.readNoteCourse(input);
        const { cleanUp, settled } = yield* readSettled(course);
        // The next read tries again. Until then the notes are at least shown as they should be.
        const isMoveUnfinished = yield* cleanUp.pipe(
          Effect.andThen(settled.own.length === 0 ? Effect.void : dropCopies(course, settled.own)),
          Effect.as(false),
          Effect.catch((cause) =>
            Effect.logWarning("Could not finish moving a Learn note.", { cause }).pipe(
              Effect.as(true),
            ),
          ),
        );
        return { course, isMoveUnfinished, ...settled };
      }),
    );

  const listNotes: LearnNoteService["Service"]["listNotes"] = Effect.fn(
    "LearnNoteService.listNotes",
  )(function* (input) {
    const { course, own, shared } = yield* readAll(input);
    return [...shared, ...own]
      .filter(isLessonNote)
      .map((note) => follow(course, note))
      .filter((note) => input.nodeSlug === undefined || note.nodeSlug === input.nodeSlug)
      .toSorted((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  });

  const listSharedNotes: LearnNoteService["Service"]["listSharedNotes"] = Effect.fn(
    "LearnNoteService.listSharedNotes",
  )(function* (input) {
    const { course, journal, shared } = yield* readAll(input);
    return [...shared, ...journal]
      .filter(({ isPrivate }) => !isPrivate)
      .map((note) => follow(course, note));
  });

  const exportNotes: LearnNoteService["Service"]["exportNotes"] = Effect.fn(
    "LearnNoteService.exportNotes",
  )(function* (input) {
    const { course, journal, own, shared } = yield* readAll(input);
    const chosen = new Map(
      [...shared, ...journal, ...own].map((note) => [note.id, follow(course, note)]),
    );
    const notes = yield* Effect.forEach(new Set(input.noteIds), (noteId) => {
      const note = chosen.get(noteId);
      return note === undefined
        ? Effect.fail(new LearnNoteNotFoundError({ noteId }))
        : Effect.succeed(note);
    });
    if (notes.some(({ id, isPrivate }) => isPrivate && !input.privateNoteIds.includes(id))) {
      return yield* new LearnInvalidRequestError({ reason: "private-notes-require-confirmation" });
    }
    return formatLearnNotebookMarkdown(
      course.map,
      sortLearnNotebook(course.map, notes, (note) => startOf(course, note)),
      {
        courseNotes: "Course notes",
        otherLessons: "Other lessons",
        changed: "Text changed",
        question: "Question:",
      },
    );
  });

  const getNotebook: LearnNoteService["Service"]["getNotebook"] = Effect.fn(
    "LearnNoteService.getNotebook",
  )(function* (input) {
    const { course, isMoveUnfinished, journal, own, shared } = yield* readAll(input);
    const items = [...shared, ...journal, ...own].map((note) => follow(course, note));
    return {
      courseId: course.courseId,
      courseTitle: course.map.title,
      items: sortLearnNotebook(course.map, items, (note) => startOf(course, note)),
      ...(isMoveUnfinished ? { isMoveUnfinished } : {}),
    };
  });

  const answer = Effect.fnUntraced(
    function* (input: Omit<TextGeneration.LearnMarginAnswerInput, "cwd">) {
      // An empty folder, so a provider's CLI finds neither the course nor its notes.
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-margin-" });
      return yield* textGeneration.answerLearnMarginQuestion({ ...input, cwd });
    },
    Effect.scoped,
    // Provider errors and nested HTTP spans can echo a private question.
    Effect.withTracerEnabled(false),
    Effect.mapError((cause) => classifyLearnGenerationFailure("answerMarginQuestion", cause)),
  );

  const askMarginQuestion: LearnNoteService["Service"]["askMarginQuestion"] = Effect.fn(
    "LearnNoteService.askMarginQuestion",
  )(function* (input) {
    const { noteId } = input;
    const findThread = Effect.fnUntraced(function* (
      course: LearnService.LearnNoteCourse,
      stored: StoredNotes,
      id: string,
    ) {
      const note = yield* requireNote(course, stored, id);
      if (note.kind !== "margin-qa") return yield* new LearnNoteNotFoundError({ noteId: id });
      if (note.turns.length >= LEARN_MARGIN_MAX_TURNS) {
        return yield* new LearnInvalidRequestError({ reason: "note-full" });
      }
      if (input.isPrivate !== undefined && input.isPrivate !== note.isPrivate) {
        return yield* new LearnInvalidRequestError({ reason: "note-changed" });
      }
      return note;
    });
    const { course, thread } = yield* changing(
      input,
      Effect.fnUntraced(function* (course, stored) {
        const thread = noteId === undefined ? undefined : yield* findThread(course, stored, noteId);
        return { course, thread };
      }),
    );
    const lesson = yield* findLesson(course, thread ?? input);
    const anchor = thread?.anchor ?? input.anchor;
    const range = yield* requireRange(lesson, anchor);
    const isPrivate = thread?.isPrivate ?? input.isPrivate === true;
    const simplified = thread === undefined ? input.simplified : thread.simplified;
    if (!isPrivate && holdsSecret([input.question, simplified?.text ?? ""])) {
      return yield* new LearnInvalidRequestError({ reason: "note-secret" });
    }
    const learnerProfile = yield* learnProfile.formatForPrompt(LEARN_PROFILE_GENERATION_MAX_CHARS);
    const generated = yield* answer({
      lessonTitle: lesson.title,
      headingPath: anchor.headingPath,
      passage: lesson.material.slice(range.start, range.end),
      simplifiedPassage: simplified?.text,
      surrounding: learnPassageContext(lesson.material, range),
      priorTurns: thread?.turns ?? [],
      learnerProfile,
      question: input.question,
      allowCrossProviderFallback: !isPrivate,
      modelSelection: input.modelSelection,
      responseTimeout: ANSWER_RESPONSE_TIMEOUT,
    });
    const createdAt = yield* now;
    const turn: LearnMarginTurn = {
      id: `turn-${yield* random.uuidV4()}`,
      question: input.question,
      answer: generated.answer,
      createdAt,
    };
    return yield* changing(
      input,
      Effect.fnUntraced(function* (course, stored) {
        // The learner can have deleted the thread or changed who reads it while the model answered.
        const current =
          noteId === undefined ? undefined : yield* findThread(course, stored, noteId);
        const note: LearnMarginQaNote =
          current === undefined
            ? {
                id: `note-${yield* random.uuidV4()}`,
                kind: "margin-qa",
                courseId: course.courseId,
                nodeSlug: lesson.slug,
                ...(lesson.lessonId === undefined ? {} : { lessonId: lesson.lessonId }),
                anchor,
                ...(simplified === undefined ? {} : { simplified }),
                isPrivate,
                turns: [turn],
                createdAt,
                updatedAt: createdAt,
              }
            : {
                ...current,
                turns: [...current.turns, turn],
                updatedAt: yield* laterThan(current),
              };
        yield* store(course, stored, note);
        return note;
      }),
    );
  });

  const createNote: LearnNoteService["Service"]["createNote"] = Effect.fn(
    "LearnNoteService.createNote",
  )(function* (input) {
    return yield* changing(
      input,
      Effect.fnUntraced(function* (course, stored) {
        const lesson =
          input.nodeSlug === undefined
            ? undefined
            : yield* findLesson(course, { nodeSlug: input.nodeSlug, lessonId: input.lessonId });
        if (input.anchor !== undefined) {
          if (lesson === undefined) {
            return yield* new LearnInvalidRequestError({ reason: "anchor-unresolved" });
          }
          yield* requireRange(lesson, input.anchor);
        }
        const createdAt = yield* now;
        const note: LearnManualNote = {
          id: `note-${yield* random.uuidV4()}`,
          kind: "note",
          courseId: course.courseId,
          ...(lesson === undefined ? {} : { nodeSlug: lesson.slug }),
          ...(lesson?.lessonId === undefined ? {} : { lessonId: lesson.lessonId }),
          ...(input.anchor === undefined ? {} : { anchor: input.anchor }),
          ...(input.simplified === undefined ? {} : { simplified: input.simplified }),
          body: input.body,
          isPrivate: input.isPrivate,
          createdAt,
          updatedAt: createdAt,
        };
        yield* store(course, stored, note);
        return note;
      }),
    );
  });

  const updateNote: LearnNoteService["Service"]["updateNote"] = Effect.fn(
    "LearnNoteService.updateNote",
  )(function* (input) {
    return yield* change(input, (note): Effect.Effect<LearnLessonNote, LearnError> => {
      if (note.kind !== "note") return Effect.fail(new LearnNoteNotFoundError({ noteId: note.id }));
      return note.isPrivate === input.isPrivate
        ? Effect.succeed({ ...note, body: input.body })
        : Effect.fail(new LearnInvalidRequestError({ reason: "note-changed" }));
    });
  });

  const setNotePrivacy: LearnNoteService["Service"]["setNotePrivacy"] = Effect.fn(
    "LearnNoteService.setNotePrivacy",
  )(function* (input) {
    return yield* change(
      input,
      Effect.fnUntraced(function* (note, course) {
        // What does not fit would be lost, because the whole entry leaves the file.
        const isWhole =
          !isJournalNote(note) ||
          note.isPrivate ||
          !input.isPrivate ||
          (yield* overlay.isJournalEntryWhole(course.workspace, note.id));
        if (!isWhole) {
          return yield* new LearnInvalidRequestError({ reason: "journal-entry-not-whole" });
        }
        return { ...note, isPrivate: input.isPrivate };
      }),
    );
  });

  const reanchorNote: LearnNoteService["Service"]["reanchorNote"] = Effect.fn(
    "LearnNoteService.reanchorNote",
  )(function* (input) {
    return yield* change(
      input,
      Effect.fnUntraced(function* (note, course) {
        if (note.kind === "journal" || note.nodeSlug === undefined) {
          return yield* new LearnInvalidRequestError({ reason: "anchor-unresolved" });
        }
        const lesson = yield* findLesson(course, {
          nodeSlug: note.nodeSlug,
          lessonId: note.lessonId,
        });
        yield* requireRange(lesson, input.anchor);
        const { simplified: _simplified, ...rest } = note;
        return { ...rest, anchor: input.anchor };
      }),
    );
  });

  const deleteNote: LearnNoteService["Service"]["deleteNote"] = Effect.fn(
    "LearnNoteService.deleteNote",
  )(function* (input) {
    yield* changing(
      input,
      Effect.fnUntraced(function* (course, stored) {
        const note = yield* requireNote(course, stored, input.noteId);
        if (isLessonNote(note)) yield* dropCopies(course, [note]);
        const without = (notes: ReadonlyArray<LearnNoteRecord>) =>
          notes.filter(({ id }) => id !== note.id);
        if (!note.isPrivate && note.kind === "journal") {
          yield* learn.changeJournal(course.workspace, withoutEntries(new Set([note.id])));
        } else if (!note.isPrivate) yield* writeShared(course, without(stored.shared));
        else if (course.courseUid !== undefined) {
          yield* privateNotes.write(course.courseUid, without(stored.own));
        }
      }),
    );
    // The page can close right after it sends this, and its connection closes with it.
  }, Effect.uninterruptible);

  return LearnNoteService.of({
    listSharedNotes,
    listNotes,
    getNotebook,
    exportNotes,
    askMarginQuestion,
    createNote,
    updateNote,
    setNotePrivacy,
    reanchorNote,
    deleteNote,
  });
});

export const layer = Layer.effect(LearnNoteService, make).pipe(
  Layer.provide(LearnOverlayService.layer),
);
