import {
  LEARN_MATERIAL_MAX_COURSES,
  LEARN_MATERIAL_MAX_FILES,
  LEARN_MATERIAL_MAX_TOTAL_BYTES,
  type LearnAddMaterialInput,
  type LearnAllowMaterialInput,
  type LearnConnectedLesson,
  type LearnDraft,
  type LearnMaterial,
  type LearnMaterialList,
  type LearnMaterialOwner,
  type LearnMaterialPage,
  type LearnMaterialProblem,
  type LearnRefreshMaterialInput,
  type LearnRefreshMaterialResult,
  type LearnRemoveMaterialInput,
  type LearnTreeSnapshot,
  type LearnUpdateConnectedCourseInput,
} from "@heurel/contracts/learn";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import { parseLearnGlossary } from "@heurel/shared/learnBeats";
import {
  formatLearnCourseMaterial,
  learnCourseMaterialProgress,
  learnDraftMaterials,
} from "@heurel/shared/learnMaterials";
import { isLearnDraftEditable } from "@heurel/shared/learnPlanning";
import { pageAddressKey, pageSite, parsePageAddress } from "@heurel/shared/pageAddress";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";

import { deletePendingAttachment } from "../assets/AttachmentUpload.ts";
import {
  attachmentFileExtension,
  parseThreadSegmentFromAttachmentId,
  PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as PublicPage from "../net/PublicPage.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import type { DocumentContent } from "../provider/documentRead.ts";
import type { PageContent } from "../provider/htmlText.ts";
import * as FirecrawlLocal from "../webReader/FirecrawlLocal.ts";
import * as LearnChats from "./LearnChats.ts";
import {
  chooseClaimedCourse,
  type ConnectedCourseIdentity,
  connectedCourseProgress,
  decodeConnectedCourseFile,
  encodeConnectedCourseFile,
  expectedConnectedCourse,
  isSameConnectedCourse,
  type LearnConnectedCourseFile,
  makeConnectedCourseFile,
} from "./learnConnectedCourseFile.ts";
import { unavailableReason } from "./LearnCourseResults.ts";
import {
  LearnDraftConflictError,
  LearnDraftNotFoundError,
  type LearnError,
  LearnInvalidRequestError,
  LearnLibraryCourseNotFoundError,
  LearnMaterialError,
  LearnMaterialNotFoundError,
  LearnStorageError,
} from "./LearnErrors.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import {
  type LearnMaterialIndex,
  type LearnMaterialRecord,
  makeLearnMaterialFiles,
  toMaterialStorageError,
} from "./learnMaterialFiles.ts";
import { isVideoPage, pageDocumentName, pageFileType, pageTitle } from "./learnPageFile.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import { hasLikelySecret } from "./learnSecrets.ts";
import * as LearnService from "./LearnService.ts";

const NAME_MAX_CHARS = 200;
const PAGES_AT_ONCE = 2;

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
    /** Adds Markdown that Heurel made to a draft, as the file that it would be. */
    readonly addText: (input: {
      readonly draftId: string;
      readonly name: string;
      readonly text: string;
    }) => Effect.Effect<LearnDraft, LearnError>;
    readonly remove: (input: LearnRemoveMaterialInput) => Effect.Effect<void, LearnError>;
    readonly allow: (input: LearnAllowMaterialInput) => Effect.Effect<void, LearnError>;
    /** Reads a web page again. Lessons keep the text they were written from: new text is a new item. */
    readonly refresh: (
      input: LearnRefreshMaterialInput,
    ) => Effect.Effect<LearnRefreshMaterialResult, LearnError>;
    readonly list: (owner: LearnMaterialOwner) => Effect.Effect<LearnMaterialList, LearnError>;
    /** The course items in list order, each with its saved file unless that is gone or damaged. */
    readonly listCourses: (
      courseUid: string,
    ) => Effect.Effect<ReadonlyArray<LearnSavedCourse>, LearnError>;
    readonly updateCourse: (
      input: LearnUpdateConnectedCourseInput,
      readSource: (
        courseUid: string,
        expected: Pick<LearnConnectedCourseFile, "courseId" | "pinned">,
      ) => Effect.Effect<LearnTreeSnapshot, LearnError>,
      isWriting: (entry: LearnRegistryRepository.LearnRegistryEntry) => Effect.Effect<boolean>,
    ) => Effect.Effect<void, LearnError>;
    /** An item's text, or undefined when it is gone or waits for the learner's consent. */
    readonly read: (
      owner: LearnMaterialOwner,
      sourceId: string,
    ) => Effect.Effect<string | undefined, LearnError>;
    /**
     * Where a file is as it came, or undefined when it is gone or was never a file. A web page has
     * only the text that was saved from it.
     */
    readonly findOriginal: (
      owner: LearnMaterialOwner,
      sourceId: string,
    ) => Effect.Effect<string | undefined, LearnError>;
    /**
     * What a course's web page says now, or undefined when the website says that it is the same.
     * Changes nothing, and never opens a browser.
     */
    readonly lookAtPage: (input: {
      readonly courseUid: string;
      readonly sourceId: string;
      readonly known: PublicPage.PageValidators;
    }) => Effect.Effect<
      { readonly text: string; readonly validators: PublicPage.PageValidators } | undefined,
      LearnError
    >;
    /** Reads a page the way `add` does, and keeps nothing. */
    readonly readWebPage: (input: {
      readonly url: string;
      /** For the page's own address and for the one it leads to. */
      readonly maxAddressChars: number;
    }) => Effect.Effect<LearnWebPage, LearnError>;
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

export interface LearnSavedCourse {
  readonly sourceId: string;
  readonly courseUid: string;
  readonly courseId: string | undefined;
  readonly name: string;
  readonly file: LearnConnectedCourseFile | undefined;
}

export interface LearnWebPage {
  readonly name: string;
  readonly site: string;
  readonly text: string;
  readonly isPdf: boolean;
  /** Only the beginning of a very long page is read. */
  readonly isCut: boolean;
  readonly hasLikelySecret: boolean;
}

type MaterialState = Omit<LearnMaterialIndex, "version">;

interface PreparedItem {
  readonly record: Omit<LearnMaterialRecord, "number">;
  readonly text: string;
  /** A course's, saved instead of `text`, which it holds too. */
  readonly course?: LearnConnectedCourseFile;
  readonly original?: { readonly extension: string } & (
    | { readonly filePath: string }
    | { readonly text: string }
  );
  /** Of a web page: the learner's address first, then where it led. */
  readonly addresses?: ReadonlyArray<URL>;
}

/** What `checkRoom` compares with the items that are there. */
interface Candidate {
  readonly kind: LearnMaterial["kind"];
  readonly sizeBytes?: number | undefined;
  readonly contentHash?: string | undefined;
  readonly courseUid?: string | undefined;
  readonly addresses?: ReadonlyArray<URL> | undefined;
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
              page: item.page,
              addedAt: item.addedAt,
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

/** What the reader found out about a file, for its item in the list. */
const documentFacts = (content: DocumentContent) => ({
  ...(content.pages === undefined ? {} : { pages: content.pages }),
  ...(content.textPages === undefined ? {} : { textPages: content.textPages }),
  ...(content.cut ? { cut: true } : {}),
  ...(hasLikelySecret(Buffer.from(content.text)) ? { needsConsent: true } : {}),
});

/** Text that says its encoding only in the website's answer, which no viewer sees later. */
const toUtf8 = ({ bytes, charset }: Pick<PublicPage.FetchedPage, "bytes" | "charset">) => {
  if (charset === undefined || /^(?:utf-?8|us-ascii)$/i.test(charset)) return bytes;
  try {
    return Buffer.from(new TextDecoder(charset).decode(bytes));
  } catch {
    return bytes;
  }
};

const refuse = (reason: LearnMaterialProblem) => Effect.fail(new LearnMaterialError({ reason }));

const isProblem = (error: LearnError, reason: LearnMaterialProblem) =>
  error._tag === "LearnMaterialError" && error.reason === reason;

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const drafts = yield* LearnDraftRepository.LearnDraftRepository;
  const chats = yield* LearnChats.LearnChats;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const learn = yield* LearnService.LearnService;
  const documents = yield* DocumentText.DocumentText;
  const publicPages = yield* PublicPage.PublicPage;
  const firecrawl = yield* FirecrawlLocal.FirecrawlLocal;
  const files = yield* makeLearnMaterialFiles;
  const courseLocks = yield* KeyedLock.make<string>();
  /**
   * Items whose files are on disk before their list says so. The start-up sweep spares them, and
   * an add that stops here takes its files away again. `isStopped`: the learner removed it first.
   */
  const arriving = new Map<string, { isStopped: boolean }>();
  const arrivalKey = (owner: LearnMaterialOwner, sourceId: string) =>
    path.join(files.folderOf(owner), sourceId);
  const readingPages = yield* Semaphore.make(PAGES_AT_ONCE);
  /** Pages on their way from the website to the reader. */
  const downloadsFolder = path.join(config.stateDir, "learn-state", "page-downloads");
  const downloads = new Set<string>();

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
      if (draft !== undefined && (!isLearnDraftEditable(draft) || draft.archivedAt !== undefined)) {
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
    const now = DateTime.formatIso(yield* DateTime.now);
    // The old chat knows nothing of the new material, so it must not go on writing the course.
    const givenUp = LearnChats.givenUpAttempt(draft, now);
    yield* drafts
      .put({
        ...draft,
        ...toDraftFields(draft, state),
        ...givenUp,
        revision: draft.revision + 1,
        updatedAt: now,
      })
      .pipe(
        writing(folder),
        Effect.andThen(
          givenUp?.lastAttempt === undefined
            ? Effect.void
            : chats.closeInBackground(givenUp.lastAttempt.threadId),
        ),
        Effect.uninterruptible,
      );
  });

  /** A course that is just being deleted loses its folder first, so nothing is added to it after. */
  const requireOwnerFolder = Effect.fnUntraced(function* (owner: LearnMaterialOwner) {
    if (owner._tag === "Draft") return;
    const { workspaceRoot } = yield* requireCourse(owner.courseUid);
    if (!(yield* fileSystem.exists(workspaceRoot).pipe(reading(workspaceRoot)))) {
      return yield* new LearnLibraryCourseNotFoundError({ courseUid: owner.courseUid });
    }
  });

  /** Where a page was read. None for any other item, or when the file with it is gone. */
  const readAddresses = Effect.fnUntraced(function* (
    owner: LearnMaterialOwner,
    item: Pick<LearnMaterialRecord, "sourceId" | "page">,
  ) {
    if (item.page === undefined) return [];
    const text = yield* fileSystem
      .readFileString(path.join(files.folderOf(owner), files.addressName(item.sourceId)))
      .pipe(Effect.orElseSucceed(() => ""));
    return text.split("\n").flatMap((line) => parsePageAddress(line) ?? []);
  });

  /** Refuses an item that the list has no room for. */
  const checkRoom = Effect.fnUntraced(function* (
    owner: LearnMaterialOwner,
    state: MaterialState,
    item: Candidate,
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
    const wanted = new Set(item.addresses?.map(pageAddressKey));
    for (const entry of wanted.size === 0 ? [] : others) {
      const known = yield* readAddresses(owner, entry);
      if (known.some((url) => wanted.has(pageAddressKey(url)))) {
        return yield* refuse("already-added");
      }
    }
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
        ...documentFacts(content),
      },
      text: content.text,
      original: { filePath, extension },
    } satisfies PreparedItem;
  });

  /** Keeps what a website sent as a file until the item is saved. */
  const holdDownload = Effect.fnUntraced(function* (bytes: Uint8Array, extension: string) {
    const name = `${yield* random.uuidV4().pipe(Effect.orDie)}${extension}`;
    const filePath = path.join(downloadsFolder, name);
    yield* Effect.acquireRelease(
      Effect.sync(() => downloads.add(name)),
      () =>
        files
          .discard(filePath)
          .pipe(
            Effect.ignore({ log: true }),
            Effect.ensuring(Effect.sync(() => downloads.delete(name))),
          ),
    );
    yield* fileSystem.makeDirectory(downloadsFolder, { recursive: true });
    yield* fileSystem.writeFile(filePath, bytes);
    return filePath;
  }, writing(downloadsFolder));

  /** Errors keep no cause here: it could hold the page's address, or its text. */
  const pageProblem = ({ reason }: { readonly reason: LearnMaterialProblem }) =>
    new LearnMaterialError({ reason });

  const readHtml = Effect.fnUntraced(function* (page: PublicPage.FetchedPage, rendered = false) {
    const filePath = yield* holdDownload(page.bytes, ".html");
    const content = yield* documents
      .readPage({ path: filePath, charset: page.charset, ...(rendered ? { rendered: true } : {}) })
      .pipe(Effect.mapError(pageProblem));
    return { ...content, url: page.url };
  });

  /** The page as a browser shows it. Without one that Heurel may use, `reason` stays. */
  const readInBrowser = Effect.fnUntraced(function* (address: URL, reason: LearnMaterialProblem) {
    const rendered = yield* firecrawl.render(address).pipe(
      Effect.mapError(
        (cause) =>
          new LearnMaterialError({
            reason: cause.reason === "timeout" ? "timeout" : reason,
            cause,
          }),
      ),
    );
    const url = yield* publicPages.accept(rendered).pipe(Effect.mapError(pageProblem));
    if (isVideoPage(url)) return yield* refuse("video");
    const bytes = Buffer.from(rendered.html);
    return yield* readHtml({ url, bytes, contentType: "text/html", charset: "utf-8" }, true).pipe(
      Effect.catchIf(
        (error) => isProblem(error, "no-text") || isProblem(error, "needs-browser"),
        () => refuse(reason),
      ),
    );
  });

  const readPage = Effect.fn("LearnMaterialService.readPage")(
    function* (
      item: { readonly url: string; readonly sourceId: string },
      checkFits: (candidate: Candidate) => Effect.Effect<void, LearnError>,
    ) {
      const address = parsePageAddress(item.url);
      if (address === undefined) return yield* refuse("bad-address");
      if (isVideoPage(address)) return yield* refuse("video");
      const addressesTo = (end: URL) => (end.href === address.href ? [address] : [address, end]);
      yield* checkFits({ kind: "file", addresses: [address] });

      const hashOf = (bytes: Uint8Array) =>
        digest.digest(Digest.sha256, bytes).pipe(Effect.map(Hex.encode), Effect.orDie);
      const page = (site: string, type: "html" | "document") =>
        Effect.map(DateTime.now, (now) => ({ site, readAt: DateTime.formatIso(now), type }));
      const htmlItem = Effect.fnUntraced(function* (content: PageContent & { readonly url: URL }) {
        const { cut, text, title, url } = content;
        const addresses = addressesTo(url);
        yield* checkFits({ kind: "file", addresses });
        const bytes = Buffer.from(text);
        const site = pageSite(url);
        return {
          record: {
            sourceId: item.sourceId,
            kind: "file",
            name: pageTitle(title, site),
            sizeBytes: bytes.byteLength,
            // A page's bytes change on every visit, even when it still says the same.
            contentHash: yield* hashOf(bytes),
            page: yield* page(site, "html"),
            ...(cut ? { cut } : {}),
            ...(hasLikelySecret(bytes) ? { needsConsent: true } : {}),
          },
          text,
          addresses,
        } satisfies PreparedItem;
      });

      const opened = yield* Effect.result(publicPages.open(address));
      if (Result.isFailure(opened)) {
        const { mayOpenInBrowser, reason } = opened.failure;
        if (mayOpenInBrowser !== true) return yield* refuse(reason);
        return yield* htmlItem(yield* readInBrowser(address, reason));
      }
      const fetched = opened.success;
      if (isVideoPage(fetched.url)) return yield* refuse("video");
      const addresses = addressesTo(fetched.url);
      yield* checkFits({ kind: "file", addresses });

      const file = pageFileType(fetched);
      if (file.type === "video" || file.type === "unsupported") return yield* refuse(file.type);
      if (file.type === "html") {
        const content = yield* readHtml(fetched).pipe(
          Effect.catchIf(
            (error) => isProblem(error, "needs-browser"),
            () => readInBrowser(fetched.url, "needs-browser"),
          ),
        );
        return yield* htmlItem(content);
      }

      const { extension } = file;
      const site = pageSite(fetched.url);
      // Of the bytes as they came, so the same file from the learner's disk is found.
      const contentHash = yield* hashOf(fetched.bytes);
      const original = extension === ".txt" ? toUtf8(fetched) : fetched.bytes;
      const sizeBytes = original.byteLength;
      yield* checkFits({ kind: "file", addresses, sizeBytes, contentHash });
      const filePath = yield* holdDownload(original, extension);
      const content = yield* documents
        .read({ path: filePath, extension })
        .pipe(Effect.mapError(pageProblem));
      return {
        record: {
          sourceId: item.sourceId,
          kind: "file",
          name: pageDocumentName(fetched.url, extension, site),
          sizeBytes,
          contentHash,
          page: yield* page(site, "document"),
          ...documentFacts(content),
        },
        text: content.text,
        original: { filePath, extension },
        addresses,
      } satisfies PreparedItem;
    },
    (effect) => readingPages.withPermits(1)(effect),
  );

  const lookAtPage: LearnMaterialService["Service"]["lookAtPage"] = Effect.fn(
    "LearnMaterialService.lookAtPage",
  )(
    function* ({ courseUid, known, sourceId }) {
      const owner = { _tag: "Course", courseUid } as const;
      const [address] = yield* withLock(
        owner,
        Effect.gen(function* () {
          const item = (yield* readState(owner)).items.find((entry) => entry.sourceId === sourceId);
          return item === undefined ? [] : yield* readAddresses(owner, item);
        }),
      );
      if (address === undefined) return yield* refuse("bad-address");
      const fetched = yield* publicPages
        .openIfChanged(address, known)
        .pipe(Effect.mapError(pageProblem));
      if (fetched === undefined) return undefined;
      const { validators = {} } = fetched;
      if (isVideoPage(fetched.url)) return yield* refuse("video");
      const file = pageFileType(fetched);
      if (file.type === "video" || file.type === "unsupported") return yield* refuse(file.type);
      if (file.type === "html") {
        const { text } = yield* readHtml(fetched);
        return { text, validators };
      }
      const { extension } = file;
      const bytes = extension === ".txt" ? toUtf8(fetched) : fetched.bytes;
      const filePath = yield* holdDownload(bytes, extension);
      const { text } = yield* documents
        .read({ path: filePath, extension })
        .pipe(Effect.mapError(pageProblem));
      return { text, validators };
    },
    Effect.scoped,
    (effect) => readingPages.withPermits(1)(effect),
  );

  const readWebPage: LearnMaterialService["Service"]["readWebPage"] = Effect.fn(
    "LearnMaterialService.readWebPage",
  )(function* ({ maxAddressChars, url }) {
    const { record, text } = yield* readPage({ url, sourceId: "web-page" }, ({ addresses = [] }) =>
      addresses.some(({ href }) => href.length > maxAddressChars)
        ? Effect.fail(new LearnInvalidRequestError({ reason: "web-address-too-long" }))
        : Effect.void,
    );
    return {
      name: record.name,
      site: record.page.site,
      text,
      isPdf: "pages" in record && record.pages !== undefined,
      isCut: "cut" in record,
      hasLikelySecret: "needsConsent" in record,
    };
  }, Effect.scoped);

  /** What a new course may know about an older one, as text that stays when that course changes. */
  const courseFileFromTree = Effect.fnUntraced(function* (
    tree: LearnTreeSnapshot,
    operation: "add" | "update",
    previous?: ReadonlyArray<LearnConnectedLesson>,
  ) {
    const glossary = yield* fileSystem
      .readFileString(path.join(tree.courseDir, "glossary.md"))
      .pipe(
        Effect.catchTags({
          PlatformError: (cause) =>
            operation === "add" || cause.reason._tag === "NotFound"
              ? Effect.succeed("")
              : Effect.fail(new LearnMaterialError({ reason: "course-unreadable", cause })),
        }),
      );
    const parsedGlossary = parseLearnGlossary(glossary);
    const takenAt = DateTime.formatIso(yield* DateTime.now);
    return yield* makeConnectedCourseFile({
      tree,
      text: (codes) => formatLearnCourseMaterial(tree, parsedGlossary, codes),
      takenAt,
      previous,
    }).pipe(Effect.provideService(Digest.Digest, digest));
  });

  const readCourse = Effect.fn("LearnMaterialService.readCourse")(function* (
    courseUid: string,
    sourceId: string,
    options?: {
      readonly previous?: ReadonlyArray<LearnConnectedLesson> | undefined;
      readonly expected?: ConnectedCourseIdentity | undefined;
    },
  ) {
    const entry = yield* requireCourse(courseUid);
    const tree = yield* learn
      .getTree({ workspaceRoot: entry.workspaceRoot, showsResultsIssue: true })
      .pipe(
        Effect.mapError((cause) => new LearnMaterialError({ reason: "course-unreadable", cause })),
      );
    const expected = options?.expected ?? { courseId: entry.courseId, pinned: false };
    if (tree.courseUid !== courseUid || !isSameConnectedCourse(expected, tree)) {
      return yield* refuse("course-unreadable");
    }
    const progress = learnCourseMaterialProgress(tree);
    const course = yield* courseFileFromTree(tree, "add", options?.previous);
    return {
      record: {
        sourceId,
        kind: "course",
        name: cleanName(tree.title) || tree.courseId,
        courseUid,
        course: { courseUid, courseId: tree.courseId, edition: tree.edition ?? 1 },
        ...(progress === undefined ? {} : { progress }),
      },
      text: course.text,
      course,
    } satisfies PreparedItem;
  });

  const writeCourseFile = Effect.fnUntraced(function* (
    folder: string,
    sourceId: string,
    course: LearnConnectedCourseFile,
  ) {
    const filePath = path.join(folder, files.courseName(sourceId));
    const contents = yield* encodeConnectedCourseFile(course).pipe(
      Effect.mapError(
        (cause) => new LearnStorageError({ operation: "write", path: filePath, cause }),
      ),
    );
    yield* files.writeText(filePath, contents);
  });

  const courseContents = (folder: string, sourceId: string) =>
    fileSystem.readFileString(path.join(folder, files.courseName(sourceId))).pipe(
      Effect.map((text): string | undefined => text),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound" ? Effect.undefined : Effect.fail(cause),
      }),
      reading(folder),
    );

  const readCourseFile = Effect.fnUntraced(function* (folder: string, sourceId: string) {
    const contents = yield* courseContents(folder, sourceId);
    if (contents === undefined) return undefined;
    const course = decodeConnectedCourseFile(contents);
    if (course === undefined) {
      yield* Effect.logWarning("A connected course's saved file is damaged.", { sourceId });
    }
    return course;
  });

  const writeOriginal = (
    folder: string,
    sourceId: string,
    original: NonNullable<PreparedItem["original"]>,
  ) => {
    const target = path.join(folder, files.originalName(sourceId, original.extension));
    return "text" in original
      ? files.writeText(target, original.text)
      : files.copyFile(original.filePath, target);
  };

  const writeFiles = Effect.fnUntraced(
    function* (folder: string, prepared: PreparedItem) {
      const { sourceId } = prepared.record;
      yield* fileSystem.makeDirectory(folder, { recursive: true });
      if (prepared.original !== undefined) {
        yield* writeOriginal(folder, sourceId, prepared.original);
      }
      if (prepared.addresses !== undefined) {
        yield* files.writeText(
          path.join(folder, files.addressName(sourceId)),
          prepared.addresses.map((address) => address.href).join("\n"),
        );
      }
      if (prepared.course !== undefined) {
        yield* writeCourseFile(folder, sourceId, prepared.course);
      } else {
        yield* files.writeText(path.join(folder, files.textName(sourceId)), prepared.text);
      }
    },
    (effect, folder) => effect.pipe(writing(folder)),
  );

  /** Puts an item whose files are written in the list. The caller holds the lock. */
  const saveRecord = Effect.fnUntraced(function* (
    owner: LearnMaterialOwner,
    state: MaterialState,
    prepared: PreparedItem,
    replaces: string | undefined,
  ) {
    const kept = state.items.filter((item) => item.sourceId !== replaces);
    const replaced = state.items.find((item) => item.sourceId === replaces);
    const record: LearnMaterialRecord = {
      ...prepared.record,
      name: uniqueName(prepared.record.name, new Set(kept.map((item) => item.name))),
      number: state.nextNumber,
      ...(prepared.record.kind === "file"
        ? { addedAt: DateTime.formatIso(yield* DateTime.now) }
        : {}),
    };
    yield* writeState(owner, {
      items: [...kept, record],
      removed:
        replaced === undefined
          ? state.removed
          : [...state.removed, { sourceId: replaced.sourceId, number: replaced.number }],
      nextNumber: state.nextNumber + 1,
    });
    arriving.delete(arrivalKey(owner, record.sourceId));
    if (replaced !== undefined) {
      yield* files
        .removeItem(files.folderOf(owner), replaced.sourceId)
        .pipe(Effect.ignore({ log: true }));
    }
    return record;
  });

  const addPrepared = Effect.fnUntraced(function* (
    { owner, replaces }: Pick<LearnAddMaterialInput, "owner" | "replaces">,
    prepared: PreparedItem,
  ) {
    const { sourceId } = prepared.record;
    yield* writeFiles(files.folderOf(owner), prepared);
    return yield* withLock(
      owner,
      Effect.uninterruptible(
        Effect.gen(function* () {
          if (arriving.get(arrivalKey(owner, sourceId))?.isStopped === true) {
            return yield* new LearnMaterialNotFoundError({ sourceId });
          }
          yield* requireEditable(owner);
          yield* requireOwnerFolder(owner);
          const state = yield* readState(owner);
          yield* checkRoom(
            owner,
            state,
            { ...prepared.record, addresses: prepared.addresses },
            replaces,
          );
          return yield* saveRecord(owner, state, prepared, replaces);
        }),
      ),
    );
  });

  const toMaterial = ({
    contentHash: _hash,
    course: _course,
    ...material
  }: LearnMaterialRecord): LearnMaterial => material;

  /** Runs what `claim` marked as arriving, and takes its files away when the list never got it. */
  const receive = <A, E, R, E2, R2>(
    owner: LearnMaterialOwner,
    sourceId: string,
    claim: Effect.Effect<void, E2, R2>,
    run: Effect.Effect<A, E, R>,
  ) =>
    Effect.acquireUseRelease(
      claim,
      () => run,
      // Also when the request is cut off, but never once the list has the item.
      () => {
        const key = arrivalKey(owner, sourceId);
        return Effect.suspend(() =>
          arriving.has(key)
            ? files
                .removeItem(files.folderOf(owner), sourceId)
                .pipe(
                  Effect.ignore({ log: true }),
                  Effect.ensuring(Effect.sync(() => arriving.delete(key))),
                )
            : Effect.void,
        );
      },
    );

  const addText: LearnMaterialService["Service"]["addText"] = Effect.fn(
    "LearnMaterialService.addText",
  )(function* ({ draftId, name, text }) {
    const owner = { _tag: "Draft", draftId } as const;
    const sourceId = yield* random.uuidV4().pipe(Effect.orDie);
    const bytes = Buffer.from(text);
    const contentHash = yield* digest
      .digest(Digest.sha256, bytes)
      .pipe(Effect.map(Hex.encode), Effect.orDie);
    yield* receive(
      owner,
      sourceId,
      Effect.sync(() => arriving.set(arrivalKey(owner, sourceId), { isStopped: false })),
      addPrepared(
        { owner },
        {
          record: {
            sourceId,
            kind: "file",
            name,
            sizeBytes: bytes.byteLength,
            contentHash,
            ...(hasLikelySecret(bytes) ? { needsConsent: true } : {}),
          },
          text,
          original: { text, extension: ".md" },
        },
      ),
    );
    const draft = yield* drafts.get(draftId);
    return draft === undefined ? yield* new LearnDraftNotFoundError({ draftId }) : draft;
  });

  const add: LearnMaterialService["Service"]["add"] = Effect.fn("LearnMaterialService.add")(
    function* (input) {
      const { item, owner } = input;
      const sourceId =
        item._tag === "Page" ? item.sourceId : yield* random.uuidV4().pipe(Effect.orDie);
      const key = arrivalKey(owner, sourceId);
      // An ID stands for one item forever, or a finished lesson would open another one's text.
      const claimId = withLock(
        owner,
        Effect.gen(function* () {
          if (item._tag === "Page") {
            const { items, removed } = yield* readState(owner);
            const isTaken =
              arriving.has(key) ||
              [...items, ...removed].some((entry) => entry.sourceId === sourceId);
            if (isTaken) return yield* refuse("failed");
          }
          arriving.set(key, { isStopped: false });
        }),
      );
      const checkFits = (candidate: Candidate) =>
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
            : item._tag === "Page"
              ? yield* readPage(item, checkFits)
              : yield* readCourse(item.courseUid, sourceId);
        return toMaterial(yield* addPrepared(input, prepared));
      }).pipe(Effect.scoped);
      return yield* receive(owner, sourceId, claimId, run).pipe(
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
        const arrival = arriving.get(arrivalKey(input.owner, input.sourceId));
        if (arrival !== undefined) {
          arrival.isStopped = true;
          return;
        }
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

  /** Gives an item back what is gone from the disk, from a page that still says the same. */
  const restoreFiles = Effect.fnUntraced(function* (
    folder: string,
    { sourceId }: LearnMaterialRecord,
    { original, text }: PreparedItem,
  ) {
    const present = yield* files.listFiles(folder).pipe(reading(folder));
    yield* Effect.gen(function* () {
      yield* fileSystem.makeDirectory(folder, { recursive: true });
      if (original !== undefined && !present.some((name) => files.isOriginal(name, sourceId))) {
        yield* writeOriginal(folder, sourceId, original);
      }
      if (!present.includes(files.textName(sourceId))) {
        yield* files.writeText(path.join(folder, files.textName(sourceId)), text);
      }
    }).pipe(writing(folder));
  });

  const refresh: LearnMaterialService["Service"]["refresh"] = Effect.fn(
    "LearnMaterialService.refresh",
  )(function* ({ courseUid, replace, sourceId }) {
    const owner = { _tag: "Course", courseUid } as const;
    const folder = files.folderOf(owner);
    const find = Effect.gen(function* () {
      yield* requireEditable(owner);
      yield* requireOwnerFolder(owner);
      const state = yield* readState(owner);
      const item = state.items.find((entry) => entry.sourceId === sourceId);
      return item === undefined
        ? yield* new LearnMaterialNotFoundError({ sourceId })
        : { item, state };
    });
    const [address] = yield* withLock(
      owner,
      Effect.flatMap(find, ({ item }) => readAddresses(owner, item)),
    );
    if (address === undefined) return yield* refuse("bad-address");
    const prepared = yield* readPage(
      { url: address.href, sourceId: yield* random.uuidV4().pipe(Effect.orDie) },
      () => withLock(owner, find),
    );

    const save = Effect.gen(function* () {
      const { item, state } = yield* find;
      const { contentHash, page } = prepared.record;
      const known = [item, ...state.items].find((entry) => entry.contentHash === contentHash);
      if (known !== undefined) {
        yield* restoreFiles(folder, known, prepared);
        const readFrom = yield* readAddresses(owner, known);
        const isThisPage = readFrom.some((url) => pageAddressKey(url) === pageAddressKey(address));
        const current =
          isThisPage && known.page !== undefined && page !== undefined
            ? { ...known, page: { ...known.page, readAt: page.readAt } }
            : known;
        yield* writeState(owner, {
          ...state,
          items: state.items.map((entry) => (entry === known ? current : entry)),
        });
        return known === item
          ? ({ result: "same", material: toMaterial(current) } as const)
          : ({ result: "already-newest", existing: toMaterial(current) } as const);
      }
      const replaces = replace === true ? sourceId : undefined;
      // Without its address, which the old text has too.
      const problem = yield* checkRoom(owner, state, prepared.record, replaces).pipe(
        Effect.catchTags({
          LearnMaterialError: (error) =>
            error.reason === "too-many-files" || error.reason === "too-much-together"
              ? Effect.succeed(error.reason)
              : Effect.fail(error),
        }),
      );
      if (problem !== undefined) return { result: "no-room", problem } as const;
      const record = yield* writeFiles(folder, prepared).pipe(
        Effect.andThen(saveRecord(owner, state, prepared, replaces)),
        Effect.onError(() =>
          files.removeItem(folder, prepared.record.sourceId).pipe(Effect.ignore({ log: true })),
        ),
      );
      return { result: "changed", material: toMaterial(record) } as const;
    });
    return yield* withLock(owner, Effect.uninterruptible(save));
  }, Effect.scoped);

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
      const materials = yield* Effect.forEach(state.items, (item) =>
        Effect.gen(function* () {
          const material = toMaterial(item);
          if (item.kind === "course") {
            const { progress: _listed, ...rest } = material;
            const course = yield* readCourseFile(folder, item.sourceId);
            if (course === undefined) return { ...rest, missing: true };
            const progress = connectedCourseProgress(course);
            return {
              ...rest,
              name: cleanName(course.title) || course.courseId,
              ...(progress === undefined ? {} : { progress }),
            };
          }
          const [address] = yield* readAddresses(owner, item);
          return {
            ...material,
            ...(item.page === undefined || address === undefined
              ? {}
              : {
                  page: {
                    ...item.page,
                    url: address.href as NonNullable<LearnMaterialPage["url"]>,
                  },
                }),
            ...(present.has(files.textName(item.sourceId)) ? {} : { missing: true }),
          } satisfies LearnMaterial;
        }),
      );
      return { materials, removed: state.removed };
    },
  );

  const listCourses: LearnMaterialService["Service"]["listCourses"] = Effect.fn(
    "LearnMaterialService.listCourses",
  )(function* (courseUid) {
    const root = files.folderOf({ _tag: "Course", courseUid });
    return yield* courseLocks.withLock(
      courseUid,
      Effect.gen(function* () {
        yield* requireCourse(courseUid);
        const folder = yield* files.findFolder(root).pipe(reading(root));
        if (folder === undefined) return [];
        const index = yield* files.readIndex(folder);
        const courses: Array<LearnSavedCourse> = [];
        for (const item of index?.items ?? []) {
          if (item.kind !== "course" || item.courseUid === undefined) continue;
          courses.push({
            sourceId: item.sourceId,
            courseUid: item.courseUid,
            courseId: item.course?.courseId,
            name: item.name,
            file: yield* readCourseFile(folder, item.sourceId),
          });
        }
        return courses;
      }),
    );
  });

  const updateCourse: LearnMaterialService["Service"]["updateCourse"] = Effect.fn(
    "LearnMaterialService.updateCourse",
  )(function* ({ courseUid, sourceId }, readSource, isWriting) {
    const owner = { _tag: "Course", courseUid } as const;
    const root = files.folderOf(owner);
    const snapshot = Effect.gen(function* () {
      const folder = yield* files.findFolder(root).pipe(reading(root));
      if (folder === undefined) return yield* new LearnMaterialNotFoundError({ sourceId });
      const index = yield* files.readIndex(folder);
      const item = index?.items.find((entry) => entry.sourceId === sourceId);
      if (item?.kind !== "course" || item.courseUid === undefined) {
        return yield* new LearnMaterialNotFoundError({ sourceId });
      }
      if (item.courseUid === courseUid) return yield* refuse("same-course");
      if (item.course?.courseUid !== undefined && item.course.courseUid !== item.courseUid) {
        return yield* refuse("course-unreadable");
      }
      // Atomic writes follow links, which could point into another owner's files.
      if (yield* files.isLink(path.join(folder, files.courseName(sourceId)))) {
        return yield* refuse("course-unreadable");
      }
      return {
        folder,
        linked: item.courseUid,
        courseId: item.course?.courseId,
        number: item.number,
        contents: yield* courseContents(folder, sourceId),
      };
    });
    const before = yield* courseLocks.withLock(
      courseUid,
      Effect.gen(function* () {
        yield* requireEditable(owner);
        yield* requireOwnerFolder(owner);
        return yield* snapshot;
      }),
    );
    const saved =
      before.contents === undefined ? undefined : decodeConnectedCourseFile(before.contents);
    const expected = expectedConnectedCourse({ file: saved, courseId: before.courseId });
    if (expected === undefined) return yield* refuse("course-unreadable");
    const tree = yield* readSource(before.linked, expected);
    const fresh = yield* courseFileFromTree(tree, "update", saved?.lessons);

    yield* courseLocks.withLock(
      courseUid,
      Effect.uninterruptible(
        Effect.gen(function* () {
          yield* requireEditable(owner);
          yield* requireOwnerFolder(owner);
          yield* files.recover(root).pipe(reading(root));
          const current = yield* snapshot;
          // A fingerprint omits the tutor's text and results. Compare the entire version we read.
          if (
            current.linked !== before.linked ||
            current.courseId !== before.courseId ||
            current.number !== before.number ||
            current.contents !== before.contents
          ) {
            return yield* refuse("failed");
          }
          const entry = yield* requireCourse(current.linked);
          const entryRoot = yield* fileSystem
            .realPath(path.resolve(entry.workspaceRoot))
            .pipe(Effect.orElseSucceed(() => entry.workspaceRoot));
          if (
            LearnRegistryRepository.learnRegistryPathKey(entryRoot) !==
              LearnRegistryRepository.learnRegistryPathKey(tree.workspaceRoot) ||
            entry.courseId !== tree.courseId
          ) {
            return yield* refuse("course-unreadable");
          }
          if (yield* isWriting(entry)) {
            return yield* refuse("course-writing");
          }
          yield* writeCourseFile(current.folder, sourceId, fresh).pipe(writing(current.folder));
        }),
      ),
    );
  });

  const read: LearnMaterialService["Service"]["read"] = Effect.fn("LearnMaterialService.read")(
    function* (owner, sourceId) {
      const folder = files.folderOf(owner);
      return yield* withLock(
        owner,
        Effect.gen(function* () {
          const item = (yield* readState(owner)).items.find((entry) => entry.sourceId === sourceId);
          if (item === undefined || item.needsConsent === true) return undefined;
          if (item.kind === "course") return (yield* readCourseFile(folder, sourceId))?.text;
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
  )(function* (owner, sourceId) {
    const folder = files.folderOf(owner);
    return yield* withLock(
      owner,
      Effect.gen(function* () {
        const { items } = yield* readState(owner);
        const item = items.find((entry) => entry.sourceId === sourceId);
        if (item === undefined) return undefined;
        const name = (yield* files.listFiles(folder).pipe(reading(folder))).find((entry) =>
          item.page?.type === "html"
            ? entry === files.textName(sourceId)
            : files.isOriginal(entry, sourceId),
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
            const items = yield* Effect.forEach(state.items, (item) =>
              Effect.gen(function* () {
                const linked = item.courseUid;
                if (linked === undefined) return item;
                const saved = yield* readCourseFile(from, item.sourceId);
                const expected = expectedConnectedCourse({
                  file: saved,
                  courseId: item.course?.courseId,
                });
                // The learner may have gone on in that course; without it, the older text stands.
                const fresh =
                  expected === undefined
                    ? undefined
                    : yield* readCourse(linked, item.sourceId, {
                        previous: saved?.lessons,
                        expected,
                      }).pipe(
                        Effect.map((prepared): PreparedItem | undefined => prepared),
                        Effect.catch((cause) =>
                          Effect.logInfo("A linked course could not be read again.", {
                            cause,
                          }).pipe(Effect.as(undefined)),
                        ),
                      );
                const chosen = chooseClaimedCourse(saved, fresh?.course);
                if (chosen === undefined) return item;
                if (fresh !== undefined && chosen === fresh.course) {
                  yield* writeCourseFile(staging, item.sourceId, chosen);
                  return { ...fresh.record, number: item.number } satisfies LearnMaterialRecord;
                }
                const { progress: _listed, ...rest } = item;
                const progress = connectedCourseProgress(chosen);
                return {
                  ...rest,
                  name: cleanName(chosen.title) || chosen.courseId,
                  ...(progress === undefined ? {} : { progress }),
                } satisfies LearnMaterialRecord;
              }),
            );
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

  const sweepDownloads = Effect.gen(function* () {
    for (const name of yield* files.listFiles(downloadsFolder)) {
      if (!downloads.has(name)) yield* files.discard(path.join(downloadsFolder, name));
    }
  }).pipe(Effect.ignore({ log: true }));

  const sweepDrafts: LearnMaterialService["Service"]["sweepDrafts"] = Effect.gen(function* () {
    yield* sweepDownloads;
    const root = files.draftFilesRoot;
    const names = yield* fileSystem.readDirectory(root).pipe(Effect.orElseSucceed(() => []));
    yield* Effect.forEach(
      names.filter((name) => /^[a-z0-9-]{1,64}$/.test(name)),
      (draftId) =>
        drafts
          .withLock(draftId)(
            Effect.gen(function* () {
              const owner = { _tag: "Draft", draftId } as const;
              const folder = files.folderOf(owner);
              const present = yield* files.listFiles(folder);
              if (present.some((name) => arriving.has(arrivalKey(owner, files.idOf(name))))) return;
              const draft = yield* drafts.get(draftId);
              // A draft that cannot be read is still the learner's, and so are its files.
              const isGone =
                draft === undefined &&
                !(yield* fileSystem.exists(
                  path.join(config.stateDir, "learn-state", "drafts", `${draftId}.json`),
                ));
              if (isGone || (draft !== undefined && (yield* isHandedOver(draft)))) {
                return yield* removeOwner(owner);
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
    addText,
    remove,
    allow,
    refresh,
    list,
    listCourses,
    updateCourse,
    read,
    findOriginal,
    readWebPage,
    lookAtPage,
    claimForCourse,
    copyToCourse,
    removeOwner,
    sweepDrafts,
  });
});

export const layer = Layer.effect(LearnMaterialService, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      LearnChats.layer,
      LearnDraftRepository.layer,
      LearnRegistryRepository.layer,
      DocumentText.layer,
    ),
  ),
);
