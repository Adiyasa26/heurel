import {
  LEARN_MATERIAL_MAX_COURSES,
  LEARN_MATERIAL_MAX_FILES,
  LEARN_MATERIAL_MAX_TOTAL_BYTES,
  type LearnAddMaterialInput,
  type LearnAllowMaterialInput,
  type LearnDraft,
  type LearnMaterial,
  type LearnMaterialList,
  type LearnMaterialOwner,
  type LearnMaterialProblem,
  type LearnRemoveMaterialInput,
} from "@heurel/contracts/learn";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import { parseLearnGlossary } from "@heurel/shared/learnBeats";
import {
  formatLearnCourseMaterial,
  learnCourseMaterialProgress,
  learnDraftMaterials,
} from "@heurel/shared/learnMaterials";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { deletePendingAttachment } from "../assets/AttachmentUpload.ts";
import {
  attachmentFileExtension,
  parseThreadSegmentFromAttachmentId,
  PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import { unavailableReason } from "./LearnCourseResults.ts";
import {
  LearnDraftConflictError,
  LearnDraftNotFoundError,
  type LearnError,
  LearnLibraryCourseNotFoundError,
  LearnMaterialError,
  LearnMaterialNotFoundError,
} from "./LearnErrors.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import {
  type LearnMaterialIndex,
  type LearnMaterialRecord,
  makeLearnMaterialFiles,
  toMaterialStorageError,
} from "./learnMaterialFiles.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import { hasLikelySecret } from "./learnSecrets.ts";
import * as LearnService from "./LearnService.ts";

const NAME_MAX_CHARS = 200;

/**
 * The learner's own files and courses that a draft or course builds on. Everything becomes text
 * here, so every provider can use it. A draft's list is in the draft, a course's in the
 * `index.json` beside its files.
 */
export class LearnMaterialService extends Context.Service<
  LearnMaterialService,
  {
    /** Reads outside the owner's lock and saves inside it, so two adds never wait or conflict. */
    readonly add: (input: LearnAddMaterialInput) => Effect.Effect<LearnMaterial, LearnError>;
    readonly remove: (input: LearnRemoveMaterialInput) => Effect.Effect<void, LearnError>;
    readonly allow: (input: LearnAllowMaterialInput) => Effect.Effect<void, LearnError>;
    readonly list: (owner: LearnMaterialOwner) => Effect.Effect<LearnMaterialList, LearnError>;
    /** An item's text, or undefined when it is gone or waits for the learner's consent. */
    readonly read: (
      owner: LearnMaterialOwner,
      sourceId: string,
    ) => Effect.Effect<string | undefined, LearnError>;
    /** Where a course's file is as it came, or undefined when it is gone or was never a file. */
    readonly findOriginal: (
      courseUid: string,
      sourceId: string,
    ) => Effect.Effect<string | undefined, LearnError>;
    /**
     * Gives the course a draft is about to write its own copy, replacing one that an earlier
     * attempt made. The caller holds the draft's lock.
     */
    readonly claimForCourse: (
      draft: LearnDraft,
      courseUid: string,
    ) => Effect.Effect<void, LearnError>;
    readonly copyToCourse: (input: {
      readonly from: string;
      readonly to: string;
    }) => Effect.Effect<void, LearnError>;
    /** Deletes every file of a draft or course that is gone. A draft's caller holds its lock. */
    readonly removeOwner: (owner: LearnMaterialOwner) => Effect.Effect<void, LearnError>;
    /** Deletes what a stopped server left behind for drafts. A course's files are never touched. */
    readonly sweepDrafts: Effect.Effect<void, LearnError>;
  }
>()("heurel/learn/LearnMaterialService") {}

type MaterialState = Omit<LearnMaterialIndex, "version">;

interface PreparedItem {
  readonly record: Omit<LearnMaterialRecord, "number">;
  readonly text: string;
  readonly original?: { readonly filePath: string; readonly extension: string };
}

const withoutUndefined = <A extends object>(value: A) =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as {
    [K in keyof A]: Exclude<A[K], undefined>;
  };

/** At most `max` UTF-16 units, which is what the contract counts, without half an emoji. */
const cutName = (name: string, max: number) =>
  name
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trim();

const cleanName = (name: string) => cutName(name.replace(/\p{Cc}+/gu, " ").trim(), NAME_MAX_CHARS);

/** "notes.pdf" becomes "notes (2).pdf" beside another item with that name. */
const uniqueName = (wanted: string, taken: ReadonlySet<string>) => {
  const name = cleanName(wanted) || "File";
  if (!taken.has(name)) return name;
  const extension = /\.[^.\s]{1,10}$/.exec(name)?.[0] ?? "";
  const stem = name.slice(0, name.length - extension.length);
  for (let copy = 2; ; copy += 1) {
    const suffix = ` (${copy})${extension}`;
    const candidate = `${cutName(stem, NAME_MAX_CHARS - suffix.length)}${suffix}`.trim();
    if (!taken.has(candidate)) return candidate;
  }
};

const draftState = (draft: LearnDraft): MaterialState => {
  const items = learnDraftMaterials(draft).map((item): LearnMaterialRecord => {
    const source = draft.sources.find((entry) => entry.sourceId === item.sourceId);
    const linked = draft.linkedCourses.find((entry) => entry.sourceId === item.sourceId);
    return {
      ...item,
      ...(source?.contentHash === undefined ? {} : { contentHash: source.contentHash }),
      ...(linked === undefined ? {} : { course: linked.course }),
    };
  });
  return {
    items,
    removed: draft.removedMaterials ?? [],
    nextNumber: draft.nextMaterialNumber ?? Math.max(0, ...items.map((item) => item.number)) + 1,
  };
};

const toDraftFields = (draft: LearnDraft, state: MaterialState): Partial<LearnDraft> => ({
  sources: [
    ...draft.sources.filter((source) => source.number === undefined),
    ...state.items.flatMap((item) =>
      item.kind === "file"
        ? [
            withoutUndefined({
              sourceId: item.sourceId,
              kind: "file" as const,
              uri: `learn-file:${item.sourceId}`,
              label: item.name,
              contentHash: item.contentHash,
              privacy: "private" as const,
              number: item.number,
              sizeBytes: item.sizeBytes,
              pages: item.pages,
              textPages: item.textPages,
              cut: item.cut,
              needsConsent: item.needsConsent,
            }),
          ]
        : [],
    ),
  ],
  linkedCourses: [
    ...draft.linkedCourses.filter((link) => link.number === undefined),
    ...state.items.flatMap((item) =>
      item.course === undefined
        ? []
        : [
            withoutUndefined({
              course: item.course,
              role: "context" as const,
              sourceId: item.sourceId,
              number: item.number,
              title: item.name,
              progress: item.progress,
              needsConsent: item.needsConsent,
            }),
          ],
    ),
  ],
  nextMaterialNumber: state.nextNumber,
  removedMaterials: state.removed,
});

const refuse = (reason: LearnMaterialProblem) => Effect.fail(new LearnMaterialError({ reason }));

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const drafts = yield* LearnDraftRepository.LearnDraftRepository;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const learn = yield* LearnService.LearnService;
  const documents = yield* DocumentText.DocumentText;
  const files = yield* makeLearnMaterialFiles;
  const courseLocks = yield* KeyedLock.make<string>();
  /**
   * Items whose files are on disk before their list says so. The start-up sweep spares them, and
   * an add that stops here takes its files away again.
   */
  const arriving = new Set<string>();

  const withLock = <A, E, R>(owner: LearnMaterialOwner, effect: Effect.Effect<A, E, R>) =>
    owner._tag === "Draft"
      ? drafts.withLock(owner.draftId)(effect)
      : courseLocks.withLock(owner.courseUid, effect);

  const reading = (folder: string) => Effect.mapError(toMaterialStorageError("read", folder));
  /** A full disk has a sentence of its own; the learner can do something about it. */
  const writing =
    (folder: string) =>
    <A, R>(effect: Effect.Effect<A, Parameters<ReturnType<typeof toMaterialStorageError>>[0], R>) =>
      effect.pipe(
        Effect.mapError((error): LearnError => {
          const cause = toMaterialStorageError("write", folder)(error);
          return unavailableReason(cause) === "disk-full"
            ? new LearnMaterialError({ reason: "disk-full", cause })
            : cause;
        }),
      );

  const requireCourse = Effect.fnUntraced(function* (courseUid: string) {
    const entry = (yield* registry.list).find((item) => item.courseUid === courseUid);
    return entry ?? (yield* new LearnLibraryCourseNotFoundError({ courseUid }));
  });

  /** Lessons written on another computer can name files that this one has no list of. */
  const firstFreeNumber = Effect.fnUntraced(function* (workspaceRoot: string) {
    const named = yield* fileSystem
      .readFileString(path.join(workspaceRoot, "course", "sources.json"))
      .pipe(Effect.orElseSucceed(() => ""));
    const numbers = Array.from(named.matchAll(/"File (\d{1,6})"/g), (match) => Number(match[1]));
    return numbers.reduce((highest, number) => Math.max(highest, number), 0) + 1;
  });

  /** The owner's list as it is now. The caller holds its lock. */
  const readState = Effect.fnUntraced(function* (owner: LearnMaterialOwner) {
    const folder = files.folderOf(owner);
    if (owner._tag === "Draft") {
      const draft = yield* drafts.get(owner.draftId);
      if (draft === undefined) {
        return yield* new LearnDraftNotFoundError({ draftId: owner.draftId });
      }
      yield* files.recover(folder).pipe(reading(folder));
      return draftState(draft);
    }
    const entry = yield* requireCourse(owner.courseUid);
    yield* files.recover(folder).pipe(reading(folder));
    const index = yield* files.readIndex(folder);
    if (index !== undefined) return index;
    return {
      items: [],
      removed: [],
      nextNumber: yield* firstFreeNumber(entry.workspaceRoot),
    } satisfies MaterialState;
  });

  const requireEditable = Effect.fnUntraced(function* (owner: LearnMaterialOwner) {
    if (owner._tag === "Draft") {
      const draft = yield* drafts.get(owner.draftId);
      if (draft !== undefined && (draft.phase !== "drafting" || draft.archivedAt !== undefined)) {
        return yield* new LearnDraftConflictError({ draftId: draft.id, reason: "not-editable" });
      }
      return;
    }
    // Until its first chapter is ready a course takes its material from its draft.
    const isUnfinished = (yield* drafts.list).some(
      (draft) => draft.destination?.courseUid === owner.courseUid && draft.phase !== "ready",
    );
    if (isUnfinished) return yield* refuse("not-editable");
  });

  const writeState = Effect.fnUntraced(function* (owner: LearnMaterialOwner, state: MaterialState) {
    const folder = files.folderOf(owner);
    if (owner._tag === "Course") {
      return yield* files.writeIndex(folder, { ...state, version: 1 }).pipe(writing(folder));
    }
    const draft = yield* drafts.get(owner.draftId);
    if (draft === undefined) {
      return yield* new LearnDraftNotFoundError({ draftId: owner.draftId });
    }
    yield* drafts
      .put({
        ...draft,
        ...toDraftFields(draft, state),
        revision: draft.revision + 1,
        updatedAt: DateTime.formatIso(yield* DateTime.now),
      })
      .pipe(writing(folder));
  });

  /** A course that is just being deleted loses its folder first, so nothing is added to it after. */
  const requireOwnerFolder = Effect.fnUntraced(function* (owner: LearnMaterialOwner) {
    if (owner._tag === "Draft") return;
    const { workspaceRoot } = yield* requireCourse(owner.courseUid);
    if (!(yield* fileSystem.exists(workspaceRoot).pipe(reading(workspaceRoot)))) {
      return yield* new LearnLibraryCourseNotFoundError({ courseUid: owner.courseUid });
    }
  });

  /** Refuses an item that the list has no room for. */
  const checkRoom = Effect.fnUntraced(function* (
    owner: LearnMaterialOwner,
    state: MaterialState,
    item: { readonly kind: LearnMaterial["kind"]; readonly sizeBytes?: number | undefined } & {
      readonly contentHash?: string | undefined;
      readonly courseUid?: string | undefined;
    },
    replaces: string | undefined,
  ) {
    if (replaces !== undefined && !state.items.some((entry) => entry.sourceId === replaces)) {
      return yield* new LearnMaterialNotFoundError({ sourceId: replaces });
    }
    const isSame = (entry: LearnMaterialRecord) =>
      item.kind === "course"
        ? entry.courseUid === item.courseUid
        : item.contentHash !== undefined && entry.contentHash === item.contentHash;
    // The replaced item does not count: adding a file again is how one that got lost comes back.
    const others = state.items.filter(
      (entry) => entry.sourceId !== replaces && entry.kind === item.kind,
    );
    if (others.some(isSame)) return yield* refuse("already-added");
    if (item.kind === "course") {
      if (owner._tag === "Course" && owner.courseUid === item.courseUid) {
        return yield* refuse("same-course");
      }
      if (others.length >= LEARN_MATERIAL_MAX_COURSES) return yield* refuse("too-many-courses");
      return;
    }
    if (others.length >= LEARN_MATERIAL_MAX_FILES) return yield* refuse("too-many-files");
    const together = others.reduce(
      (total, entry) => total + (entry.sizeBytes ?? 0),
      item.sizeBytes ?? 0,
    );
    if (together > LEARN_MATERIAL_MAX_TOTAL_BYTES) return yield* refuse("too-much-together");
  });

  const readUpload = Effect.fn("LearnMaterialService.readUpload")(function* (
    item: Extract<LearnAddMaterialInput["item"], { readonly _tag: "File" }>,
    sourceId: string,
    checkFits: (file: {
      readonly kind: "file";
      readonly sizeBytes: number;
      readonly contentHash: string;
    }) => Effect.Effect<void, LearnError>,
  ) {
    const isUpload =
      parseThreadSegmentFromAttachmentId(item.attachmentId) ===
      PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT;
    const filePath = isUpload
      ? resolveAttachmentPathById({
          attachmentsDir: config.attachmentsDir,
          attachmentId: item.attachmentId,
        })
      : null;
    if (filePath === null) return yield* refuse("upload-gone");
    const bytes = yield* fileSystem.readFile(filePath).pipe(reading(filePath));
    const contentHash = yield* digest
      .digest(Digest.sha256, bytes)
      .pipe(Effect.map(Hex.encode), Effect.orDie);
    yield* checkFits({ kind: "file", sizeBytes: bytes.byteLength, contentHash });
    const extension = attachmentFileExtension(item.name);
    const content = yield* documents
      .read({ path: filePath, extension })
      .pipe(Effect.mapError(({ cause, reason }) => new LearnMaterialError({ reason, cause })));
    return {
      record: {
        sourceId,
        kind: "file",
        name: item.name,
        sizeBytes: bytes.byteLength,
        contentHash,
        ...(content.pages === undefined ? {} : { pages: content.pages }),
        ...(content.textPages === undefined ? {} : { textPages: content.textPages }),
        ...(content.cut ? { cut: true } : {}),
        ...(hasLikelySecret(Buffer.from(content.text)) ? { needsConsent: true } : {}),
      },
      text: content.text,
      original: { filePath, extension },
    } satisfies PreparedItem;
  });

  /** What a new course may know about an older one, as text that stays when that course changes. */
  const readCourse = Effect.fn("LearnMaterialService.readCourse")(function* (
    courseUid: string,
    sourceId: string,
  ) {
    const { workspaceRoot } = yield* requireCourse(courseUid);
    const tree = yield* learn
      .getTree({ workspaceRoot, showsResultsIssue: true })
      .pipe(
        Effect.mapError((cause) => new LearnMaterialError({ reason: "course-unreadable", cause })),
      );
    if (tree.courseUid !== courseUid) return yield* refuse("course-unreadable");
    const glossary = yield* fileSystem
      .readFileString(path.join(tree.courseDir, "glossary.md"))
      .pipe(Effect.orElseSucceed(() => ""));
    return {
      record: {
        sourceId,
        kind: "course",
        name: cleanName(tree.title) || tree.courseId,
        courseUid,
        course: { courseUid, courseId: tree.courseId, edition: tree.edition ?? 1 },
        progress: learnCourseMaterialProgress(tree),
      },
      text: formatLearnCourseMaterial(tree, parseLearnGlossary(glossary)),
    } satisfies PreparedItem;
  });

  const addPrepared = Effect.fnUntraced(function* (
    { owner, replaces }: LearnAddMaterialInput,
    prepared: PreparedItem,
  ) {
    const folder = files.folderOf(owner);
    const { sourceId } = prepared.record;
    yield* Effect.gen(function* () {
      yield* fileSystem.makeDirectory(folder, { recursive: true });
      if (prepared.original !== undefined) {
        const { extension, filePath } = prepared.original;
        yield* files.copyFile(filePath, path.join(folder, files.originalName(sourceId, extension)));
      }
      yield* files.writeText(path.join(folder, files.textName(sourceId)), prepared.text);
    }).pipe(writing(folder));
    return yield* withLock(
      owner,
      Effect.uninterruptible(
        Effect.gen(function* () {
          yield* requireEditable(owner);
          yield* requireOwnerFolder(owner);
          const state = yield* readState(owner);
          yield* checkRoom(owner, state, prepared.record, replaces);
          const kept = state.items.filter((item) => item.sourceId !== replaces);
          const replaced = state.items.find((item) => item.sourceId === replaces);
          const record: LearnMaterialRecord = {
            ...prepared.record,
            name: uniqueName(prepared.record.name, new Set(kept.map((item) => item.name))),
            number: state.nextNumber,
          };
          yield* writeState(owner, {
            items: [...kept, record],
            removed:
              replaced === undefined
                ? state.removed
                : [...state.removed, { sourceId: replaced.sourceId, number: replaced.number }],
            nextNumber: state.nextNumber + 1,
          });
          arriving.delete(sourceId);
          if (replaced !== undefined) {
            yield* files.removeItem(folder, replaced.sourceId).pipe(Effect.ignore({ log: true }));
          }
          return record;
        }),
      ),
    );
  });

  const toMaterial = ({
    contentHash: _hash,
    course: _course,
    ...material
  }: LearnMaterialRecord): LearnMaterial => material;

  const add: LearnMaterialService["Service"]["add"] = Effect.fn("LearnMaterialService.add")(
    function* (input) {
      const { item, owner } = input;
      const sourceId = yield* random.uuidV4().pipe(Effect.orDie);
      const checkFits = (candidate: Parameters<typeof checkRoom>[2]) =>
        withLock(
          owner,
          Effect.gen(function* () {
            yield* requireEditable(owner);
            yield* requireOwnerFolder(owner);
            yield* checkRoom(owner, yield* readState(owner), candidate, input.replaces);
          }),
        );
      const run = Effect.gen(function* () {
        if (item._tag === "Course") {
          yield* checkFits({ kind: "course", courseUid: item.courseUid });
        }
        const prepared: PreparedItem =
          item._tag === "File"
            ? yield* readUpload(item, sourceId, checkFits)
            : yield* readCourse(item.courseUid, sourceId);
        return toMaterial(yield* addPrepared(input, prepared));
      });
      arriving.add(sourceId);
      return yield* run.pipe(
        // Also when the request is cut off, but never once the list has the item.
        Effect.onError(() =>
          arriving.has(sourceId)
            ? files.removeItem(files.folderOf(owner), sourceId).pipe(Effect.ignore({ log: true }))
            : Effect.void,
        ),
        Effect.ensuring(Effect.sync(() => arriving.delete(sourceId))),
        Effect.ensuring(
          item._tag === "File" &&
            parseThreadSegmentFromAttachmentId(item.attachmentId) ===
              PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT
            ? deletePendingAttachment(item.attachmentId).pipe(
                Effect.provideService(FileSystem.FileSystem, fileSystem),
                Effect.provideService(ServerConfig.ServerConfig, config),
              )
            : Effect.void,
        ),
      );
    },
  );

  /** Changes one listed item inside the lock. */
  const change = Effect.fnUntraced(function* (
    { owner, sourceId }: LearnRemoveMaterialInput,
    update: (state: MaterialState, item: LearnMaterialRecord) => MaterialState,
  ) {
    yield* requireEditable(owner);
    const state = yield* readState(owner);
    const item = state.items.find((entry) => entry.sourceId === sourceId);
    if (item === undefined) {
      // A second click, or another window, was faster.
      if (state.removed.some((entry) => entry.sourceId === sourceId)) return;
      return yield* new LearnMaterialNotFoundError({ sourceId });
    }
    yield* writeState(owner, update(state, item));
  });

  const remove: LearnMaterialService["Service"]["remove"] = Effect.fn(
    "LearnMaterialService.remove",
  )(function* (input) {
    const folder = files.folderOf(input.owner);
    yield* withLock(
      input.owner,
      Effect.gen(function* () {
        yield* change(input, (state, item) => ({
          ...state,
          items: state.items.filter((entry) => entry !== item),
          removed: [...state.removed, { sourceId: item.sourceId, number: item.number }],
        }));
        yield* files.removeItem(folder, input.sourceId).pipe(writing(folder));
      }),
    );
  });

  const allow: LearnMaterialService["Service"]["allow"] = Effect.fn("LearnMaterialService.allow")(
    function* (input) {
      yield* withLock(
        input.owner,
        change(input, (state, item) => {
          const { needsConsent: _allowed, ...allowed } = item;
          return {
            ...state,
            items: state.items.map((entry) => (entry === item ? allowed : entry)),
          };
        }),
      );
    },
  );

  const list: LearnMaterialService["Service"]["list"] = Effect.fn("LearnMaterialService.list")(
    function* (owner) {
      const folder = files.folderOf(owner);
      const { present, state } = yield* withLock(
        owner,
        Effect.gen(function* () {
          const state = yield* readState(owner);
          return { state, present: new Set(yield* files.listFiles(folder).pipe(reading(folder))) };
        }),
      );
      return {
        materials: state.items.map((item) => ({
          ...toMaterial(item),
          ...(present.has(files.textName(item.sourceId)) ? {} : { missing: true }),
        })),
        removed: state.removed,
      };
    },
  );

  const read: LearnMaterialService["Service"]["read"] = Effect.fn("LearnMaterialService.read")(
    function* (owner, sourceId) {
      const folder = files.folderOf(owner);
      return yield* withLock(
        owner,
        Effect.gen(function* () {
          const item = (yield* readState(owner)).items.find((entry) => entry.sourceId === sourceId);
          if (item === undefined || item.needsConsent === true) return undefined;
          const textName = files.textName(sourceId);
          const present = yield* files.listFiles(folder).pipe(reading(folder));
          if (!present.includes(textName)) return undefined;
          return yield* fileSystem
            .readFileString(path.join(folder, textName))
            .pipe(reading(folder));
        }),
      );
    },
  );

  const findOriginal: LearnMaterialService["Service"]["findOriginal"] = Effect.fn(
    "LearnMaterialService.findOriginal",
  )(function* (courseUid, sourceId) {
    const owner = { _tag: "Course", courseUid } as const;
    const folder = files.folderOf(owner);
    return yield* withLock(
      owner,
      Effect.gen(function* () {
        const { items } = yield* readState(owner);
        if (!items.some((item) => item.sourceId === sourceId)) return undefined;
        const name = (yield* files.listFiles(folder).pipe(reading(folder))).find((entry) =>
          files.isOriginal(entry, sourceId),
        );
        return name === undefined ? undefined : path.join(folder, name);
      }),
    );
  });

  const claimForCourse: LearnMaterialService["Service"]["claimForCourse"] = Effect.fn(
    "LearnMaterialService.claimForCourse",
  )(function* (draft, courseUid) {
    const from = files.folderOf({ _tag: "Draft", draftId: draft.id });
    const to = files.folderOf({ _tag: "Course", courseUid });
    const state = draftState(draft);
    yield* courseLocks.withLock(
      courseUid,
      Effect.gen(function* () {
        yield* files.recover(to);
        const isUnused = state.items.length === 0 && state.removed.length === 0;
        if (isUnused && !(yield* fileSystem.exists(to))) return;
        yield* files.replaceFolder(to, (staging) =>
          Effect.gen(function* () {
            const wanted = new Set<string>(state.items.map((item) => item.sourceId));
            yield* files.copyItems(from, staging, (sourceId) => wanted.has(sourceId));
            const items = yield* Effect.forEach(state.items, (item) => {
              const linked = item.courseUid;
              if (linked === undefined) return Effect.succeed(item);
              // The learner may have gone on in that course; without it, the older text stands.
              return readCourse(linked, item.sourceId).pipe(
                Effect.tap(({ text }) =>
                  files.writeText(path.join(staging, files.textName(item.sourceId)), text),
                ),
                Effect.map(({ record }): LearnMaterialRecord => ({
                  ...record,
                  number: item.number,
                })),
                Effect.catch((cause) =>
                  Effect.logInfo("A linked course could not be read again.", { cause }).pipe(
                    Effect.as(item),
                  ),
                ),
              );
            });
            yield* files.writeIndex(staging, { ...state, items, version: 1 });
          }),
        );
      }).pipe(writing(to)),
    );
  });

  const copyToCourse: LearnMaterialService["Service"]["copyToCourse"] = Effect.fn(
    "LearnMaterialService.copyToCourse",
  )(function* (input) {
    const from = files.folderOf({ _tag: "Course", courseUid: input.from });
    const to = files.folderOf({ _tag: "Course", courseUid: input.to });
    yield* courseLocks.withLock(input.from, files.copyFolder({ from, to }).pipe(writing(to)));
  });

  const removeOwner: LearnMaterialService["Service"]["removeOwner"] = Effect.fn(
    "LearnMaterialService.removeOwner",
  )(function* (owner) {
    const folder = files.folderOf(owner);
    const discard = Effect.forEach([folder, `${folder}.new`, `${folder}.old`], files.discard, {
      discard: true,
    }).pipe(writing(folder));
    yield* owner._tag === "Draft" ? discard : withLock(owner, discard);
  });

  /** Whether the course a ready draft became has every file of it. */
  const isHandedOver = Effect.fnUntraced(function* (draft: LearnDraft) {
    if (draft.phase !== "ready" || draft.destination === undefined) return false;
    const { courseUid } = draft.destination;
    const folder = files.folderOf({ _tag: "Course", courseUid });
    const index = yield* courseLocks.withLock(
      courseUid,
      files.recover(folder).pipe(reading(folder), Effect.andThen(files.readIndex(folder))),
    );
    return index !== undefined;
  });

  const sweepDrafts: LearnMaterialService["Service"]["sweepDrafts"] = Effect.gen(function* () {
    const root = files.draftFilesRoot;
    const names = yield* fileSystem.readDirectory(root).pipe(Effect.orElseSucceed(() => []));
    yield* Effect.forEach(
      names.filter((name) => /^[a-z0-9-]{1,64}$/.test(name)),
      (draftId) =>
        drafts
          .withLock(draftId)(
            Effect.gen(function* () {
              const folder = files.folderOf({ _tag: "Draft", draftId });
              const present = yield* files.listFiles(folder);
              if (present.some((name) => arriving.has(files.idOf(name)))) return;
              const draft = yield* drafts.get(draftId);
              // A draft that cannot be read is still the learner's, and so are its files.
              const isGone =
                draft === undefined &&
                !(yield* fileSystem.exists(
                  path.join(config.stateDir, "learn-state", "drafts", `${draftId}.json`),
                ));
              if (isGone || (draft !== undefined && (yield* isHandedOver(draft)))) {
                return yield* removeOwner({ _tag: "Draft", draftId });
              }
              if (draft === undefined) return;
              const listed = new Set(draftState(draft).items.map((item) => item.sourceId));
              for (const name of present) {
                const isListed = listed.has(files.idOf(name) as LearnMaterial["sourceId"]);
                if (isListed && !name.endsWith(".part")) continue;
                yield* files.discard(path.join(folder, name));
              }
            }),
          )
          .pipe(
            Effect.catch((cause) =>
              Effect.logWarning("Could not clean up a course draft's files.", { draftId, cause }),
            ),
          ),
      { discard: true },
    );
  }).pipe(Effect.withSpan("LearnMaterialService.sweepDrafts"));

  return LearnMaterialService.of({
    add,
    remove,
    allow,
    list,
    read,
    findOriginal,
    claimForCourse,
    copyToCourse,
    removeOwner,
    sweepDrafts,
  });
});

export const layer = Layer.effect(LearnMaterialService, make).pipe(
  Layer.provide(
    Layer.mergeAll(LearnDraftRepository.layer, LearnRegistryRepository.layer, DocumentText.layer),
  ),
);
