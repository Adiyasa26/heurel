import { CommandId, ProjectId } from "@heurel/contracts/baseSchemas";
import type { LearnDraft } from "@heurel/contracts/learn";
import { learnDraftMaterials } from "@heurel/shared/learnMaterials";
import { normalizeProjectPathForComparison } from "@heurel/shared/path";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { isStrictlyInside } from "./learnCourseCleanup.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import {
  LEARN_COURSE_FILES_FOLDER,
  LEARN_DRAFT_FILES_FOLDER,
  makeLearnMaterialFiles,
} from "./learnMaterialFiles.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnShelfRepository from "./LearnShelfRepository.ts";

/** The folders of an older home that hold a server's state: the installed app's, then dev's. */
const STATE_FOLDERS = ["userdata", "dev"] as const;

export class LearnImportSourceError extends Schema.TaggedError<LearnImportSourceError>()(
  "LearnImportSourceError",
  {
    reason: Schema.Literals(["no-courses", "same-home", "unreadable"]),
    path: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "no-courses":
        return `No courses were found in ${this.path}. Pass the folder that holds them with --from.`;
      case "same-home":
        return `${this.path} and this Heurel data folder overlap, so there is nothing safe to copy.`;
      case "unreadable":
        return `Could not read ${this.path}, so nothing was copied.`;
    }
  }
}

export class LearnImportCopyError extends Schema.TaggedError<LearnImportCopyError>()(
  "LearnImportCopyError",
  { source: Schema.String },
) {
  override get message(): string {
    return `${this.source} changed while it was copied. Close the app that is using it, then run this again.`;
  }
}

export interface LearnImportCourse {
  readonly entry: LearnRegistryRepository.LearnRegistryEntry;
  readonly title: string;
  /**
   * `imported` is already here; `unfinished` is too, but a run stopped before it became a project;
   * `missing` is gone; `outside` lies outside the old home.
   */
  readonly status: "copy" | "imported" | "unfinished" | "missing" | "outside";
  readonly source: string;
  readonly target: string;
}

export interface LearnImportPlan {
  readonly from: string;
  readonly courses: ReadonlyArray<LearnImportCourse>;
  readonly drafts: ReadonlyArray<LearnDraft>;
  /** Folders with the learner's own files, of a course or draft that is copied or already here. */
  readonly materials: ReadonlyArray<{
    readonly from: string;
    readonly to: string;
    readonly listed?: ReadonlySet<string>;
  }>;
  /** Draft files that do not decode. They stay where they are. */
  readonly unreadableDrafts: ReadonlyArray<string>;
  readonly pinned: ReadonlyArray<string>;
  readonly order: ReadonlyArray<string>;
}

export interface LearnImportResult {
  readonly copied: ReadonlyArray<LearnImportCourse>;
  readonly failed: ReadonlyArray<{ readonly course: LearnImportCourse; readonly reason: string }>;
  /** Links inside a course. A copied link would still lead into the old home. */
  readonly skippedLinks: ReadonlyArray<string>;
  readonly drafts: number;
}

const readIfPresent = Effect.fnUntraced(function* (filePath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.readFileString(filePath).pipe(
    Effect.map((text): string | undefined => text),
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.undefined
          : Effect.fail(
              new LearnImportSourceError({ reason: "unreadable", path: filePath, cause }),
            ),
    }),
  );
});

const readState = Effect.fnUntraced(function* (stateDir: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const learnState = path.join(stateDir, "learn-state");
  // The repositories set an unreadable file aside by renaming it, so the old home is read by hand.
  const decodeFile = <A, E>(name: string, decode: (text: string) => Effect.Effect<A, E>) => {
    const filePath = path.join(learnState, name);
    return readIfPresent(filePath).pipe(
      Effect.flatMap((text) =>
        text === undefined
          ? Effect.undefined
          : decode(text).pipe(
              Effect.mapError(
                (cause) =>
                  new LearnImportSourceError({ reason: "unreadable", path: filePath, cause }),
              ),
            ),
      ),
    );
  };
  const registry = yield* decodeFile("registry.json", LearnRegistryRepository.decodeRegistry);
  const shelf = yield* decodeFile("shelf.json", LearnShelfRepository.decodeShelf);
  const draftsDir = path.join(learnState, "drafts");
  const names = yield* fileSystem
    .readDirectory(draftsDir)
    .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
  const drafts = yield* Effect.forEach(
    names.filter((name) => name.endsWith(".json")),
    (name) => {
      const filePath = path.join(draftsDir, name);
      return fileSystem.readFileString(filePath).pipe(
        Effect.flatMap(LearnDraftRepository.decodeDraft),
        Effect.option,
        Effect.map((draft) => ({ filePath, draft: Option.getOrUndefined(draft) })),
      );
    },
  );
  return { courses: registry?.courses ?? [], shelf, drafts };
});

/** Reads an older home and says what `runLearnImport` would copy. Writes nothing. */
export const planLearnImport = Effect.fn("learnImport.plan")(function* (oldHome: string) {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const draftRepository = yield* LearnDraftRepository.LearnDraftRepository;

  const realPath = (folder: string) => fileSystem.realPath(folder).pipe(Effect.option);
  const fromReal = yield* realPath(oldHome);
  if (Option.isNone(fromReal)) {
    return yield* new LearnImportSourceError({ reason: "no-courses", path: oldHome });
  }
  const from = fromReal.value;
  const base = Option.getOrElse(yield* realPath(config.baseDir), () => config.baseDir);
  if (path.relative(from, base) === "" || isStrictlyInside(path, from, base)) {
    return yield* new LearnImportSourceError({ reason: "same-home", path: from });
  }
  if (isStrictlyInside(path, base, from)) {
    return yield* new LearnImportSourceError({ reason: "same-home", path: from });
  }

  const states = yield* Effect.forEach(STATE_FOLDERS, (name) => readState(path.join(from, name)));
  const here = new Map((yield* registry.list).map((entry) => [entry.courseUid, entry]));
  const seen = new Set<string>();
  const courses: Array<LearnImportCourse> = [];
  for (const entry of states.flatMap((state) => state.courses)) {
    if (seen.has(entry.courseUid)) continue;
    seen.add(entry.courseUid);
    const title = entry.title ?? path.basename(entry.workspaceRoot);
    const imported = here.get(entry.courseUid);
    if (imported !== undefined) {
      courses.push({
        entry,
        title,
        status: imported.projectId === undefined ? "unfinished" : "imported",
        source: entry.workspaceRoot,
        target: imported.workspaceRoot,
      });
      continue;
    }
    const real = yield* realPath(entry.workspaceRoot);
    const source = Option.getOrElse(real, () => entry.workspaceRoot);
    const inside = isStrictlyInside(path, from, source);
    courses.push({
      entry,
      title,
      status: Option.isNone(real) ? "missing" : inside ? "copy" : "outside",
      source,
      target: inside ? path.join(base, path.relative(from, source)) : source,
    });
  }

  const knownDrafts = new Set((yield* draftRepository.list).map((draft) => draft.id));
  const drafts = new Map<string, LearnDraft>();
  const unreadableDrafts: Array<string> = [];
  for (const { draft, filePath } of states.flatMap((state) => state.drafts)) {
    if (draft === undefined) unreadableDrafts.push(filePath);
    else if (!knownDrafts.has(draft.id)) drafts.set(draft.id, draft);
  }
  const files = yield* makeLearnMaterialFiles;
  const listedHere = new Map(
    (yield* draftRepository.list).map((draft) => [
      draft.id,
      new Set(learnDraftMaterials(draft).map((item): string => item.sourceId)),
    ]),
  );
  const owners = [
    ...courses
      .filter((course) => course.status !== "missing" && course.status !== "outside")
      .map(({ entry: { courseUid } }) => ({
        from: path.join(from, LEARN_COURSE_FILES_FOLDER, courseUid),
        to: files.folderOf({ _tag: "Course", courseUid }),
      })),
    ...states.flatMap(({ drafts: found }, index) =>
      found.flatMap(({ draft }) => {
        if (draft === undefined) return [];
        const listed = listedHere.get(draft.id);
        // Both apps can have a draft with this ID; only the one that is imported brings its files.
        if (listed === undefined && drafts.get(draft.id) !== draft) return [];
        return [
          {
            from: path.join(
              from,
              STATE_FOLDERS[index]!,
              "learn-state",
              LEARN_DRAFT_FILES_FOLDER,
              draft.id,
            ),
            to: files.folderOf({ _tag: "Draft", draftId: draft.id }),
            ...(listed === undefined ? {} : { listed }),
          },
        ];
      }),
    ),
  ];
  const materials = yield* Effect.filter(owners, files.lacksFiles);
  const isEmpty = [courses, [...drafts], unreadableDrafts, materials].every(
    (found) => found.length === 0,
  );
  if (isEmpty) return yield* new LearnImportSourceError({ reason: "no-courses", path: from });
  return {
    from,
    courses,
    drafts: [...drafts.values()],
    materials,
    unreadableDrafts,
    pinned: states.flatMap((state) => state.shelf?.pinned ?? []),
    order: states.flatMap((state) => state.shelf?.order ?? []),
  } satisfies LearnImportPlan;
});

interface FolderContents {
  readonly folders: ReadonlyArray<string>;
  readonly links: ReadonlyArray<string>;
  /** Each file's relative path and digest. */
  readonly files: ReadonlyMap<string, string>;
}

const readFolder = Effect.fnUntraced(function* (root: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const folders: Array<string> = [];
  const links: Array<string> = [];
  const names: Array<string> = [];
  const pending = [""];
  for (let folder = pending.pop(); folder !== undefined; folder = pending.pop()) {
    for (const name of yield* fileSystem.readDirectory(path.join(root, folder))) {
      const relative = path.join(folder, name);
      const full = path.join(root, relative);
      if (Option.isSome(yield* fileSystem.readLink(full).pipe(Effect.option))) {
        links.push(relative);
        continue;
      }
      const { type } = yield* fileSystem.stat(full);
      if (type === "Directory") {
        folders.push(relative);
        pending.push(relative);
      } else if (type === "File") names.push(relative);
    }
  }
  const files = yield* Effect.forEach(
    names.toSorted(),
    (name) =>
      fileSystem.readFile(path.join(root, name)).pipe(
        Effect.flatMap((bytes) => digest.digest(Digest.sha256, bytes)),
        Effect.map((hash) => [name, Hex.encode(hash)] as const),
      ),
    { concurrency: 8 },
  );
  return { folders, links, files: new Map(files) } satisfies FolderContents;
});

const sameFiles = (a: FolderContents, b: FolderContents) =>
  a.files.size === b.files.size &&
  [...a.files].every(([name, digest]) => b.files.get(name) === digest);

/**
 * Copies a course folder and returns where it landed. The copy is made beside the target and only
 * takes its name once every file matches, so a stopped copy never looks like a course.
 */
const copyCourseFolder = Effect.fnUntraced(function* (source: string, wanted: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const contents = yield* readFolder(source);

  let target = wanted;
  for (let suffix = 2; yield* fileSystem.exists(target); suffix++) {
    // Left by a run that stopped before it was added to the library.
    if (sameFiles(contents, yield* readFolder(target))) return { target, links: contents.links };
    target = `${wanted}-${suffix}`;
  }

  const staging = `${target}.importing`;
  const discard = fileSystem.remove(staging, { recursive: true, force: true });
  yield* discard;
  yield* Effect.gen(function* () {
    yield* fileSystem.makeDirectory(staging, { recursive: true });
    // A parent folder is listed before the folders in it.
    for (const folder of contents.folders) {
      yield* fileSystem.makeDirectory(path.join(staging, folder), { recursive: true });
    }
    yield* Effect.forEach(
      contents.files.keys(),
      (name) => fileSystem.copyFile(path.join(source, name), path.join(staging, name)),
      { concurrency: 8, discard: true },
    );
    if (!sameFiles(contents, yield* readFolder(staging))) {
      return yield* new LearnImportCopyError({ source });
    }
    // Windows refuses the rename while a virus scanner still holds a new file open.
    yield* fileSystem
      .rename(staging, target)
      .pipe(Effect.retry({ times: 5, schedule: Schedule.exponential("100 millis") }));
  }).pipe(Effect.onError(() => discard.pipe(Effect.ignore)));
  return { target, links: contents.links };
});

/** A draft without what stayed behind: its chats, and a course folder that was not copied. */
const detachDraft = (
  { planningThreadId: _planning, lastAttempt: _attempt, destination, ...draft }: LearnDraft,
  entries: ReadonlyArray<LearnRegistryRepository.LearnRegistryEntry>,
): LearnDraft | undefined => {
  const course = entries.find((entry) => entry.courseUid === destination?.courseUid);
  const moved =
    destination === undefined || course?.projectId === undefined
      ? undefined
      : { ...destination, projectId: course.projectId, workspaceRoot: course.workspaceRoot };
  if (draft.phase === "ready") {
    return moved === undefined ? undefined : { ...draft, destination: moved };
  }
  // Its chat is not here to finish the course, so a draft that was being written starts again.
  return { ...draft, phase: "drafting", ...(moved === undefined ? {} : { destination: moved }) };
};

/**
 * Copies what `plan` lists into this home. The old home is only read. Safe to run again: a course
 * or draft that is already here is left alone.
 */
export const runLearnImport = Effect.fn("learnImport.run")(function* (plan: LearnImportPlan) {
  const random = yield* SecureRandom.SecureRandom;
  const projects = yield* ProjectService.ProjectService;
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const draftRepository = yield* LearnDraftRepository.LearnDraftRepository;
  const shelf = yield* LearnShelfRepository.LearnShelfRepository;

  const saveEntry = (entry: LearnRegistryRepository.LearnRegistryEntry) =>
    registry.modify((entries) =>
      Effect.succeed({
        next: [...entries.filter((item) => item.courseUid !== entry.courseUid), entry],
        result: undefined,
      }),
    );

  /** The library lists projects, so a course shows only once its folder is one. */
  const ensureProject = Effect.fnUntraced(function* (
    entry: LearnRegistryRepository.LearnRegistryEntry,
    title: string,
  ) {
    const key = normalizeProjectPathForComparison(entry.workspaceRoot);
    const existing = (yield* projects.snapshot).projects.find(
      (project) =>
        project.deletedAt === null &&
        normalizeProjectPathForComparison(project.workspaceRoot) === key,
    );
    const projectId = existing?.id ?? ProjectId.make(yield* random.uuidV4());
    if (existing === undefined) {
      yield* projects.create({
        commandId: CommandId.make(yield* random.uuidV4()),
        projectId,
        title,
        workspaceRoot: entry.workspaceRoot,
      });
    }
    yield* saveEntry({ ...entry, projectId });
  });

  // Before the course or draft that names them, so a stopped run never leaves one without its files.
  const files = yield* makeLearnMaterialFiles;
  for (const material of plan.materials) yield* files.copyFolder(material);

  const copied: Array<LearnImportCourse> = [];
  const failed: Array<{ course: LearnImportCourse; reason: string }> = [];
  const skippedLinks: Array<string> = [];
  const path = yield* Path.Path;
  for (const course of plan.courses) {
    if (course.status !== "copy" && course.status !== "unfinished") continue;
    const outcome = yield* Effect.result(
      Effect.gen(function* () {
        if (course.status === "unfinished") {
          const entry = (yield* registry.list).find(
            (item) => item.courseUid === course.entry.courseUid,
          );
          if (entry !== undefined) yield* ensureProject(entry, course.title);
          return;
        }
        const { target, links } = yield* copyCourseFolder(course.source, course.target);
        skippedLinks.push(...links.map((link) => path.join(course.source, link)));
        const {
          projectId: _project,
          planningThreadId: _planning,
          tutorThreadId: _tutor,
          writing: _writing,
          ...kept
        } = course.entry;
        const entry = {
          ...kept,
          workspaceRoot: target,
          authoringThreadIds: [],
          updatedAt: DateTime.formatIso(yield* DateTime.now),
        };
        yield* saveEntry(entry);
        yield* ensureProject(entry, course.title);
        copied.push({ ...course, target });
      }),
    );
    if (outcome._tag === "Failure") failed.push({ course, reason: outcome.failure.message });
  }

  const entries = yield* registry.list;
  const added = new Set<string>(copied.map((course) => course.entry.courseUid));
  let drafts = 0;
  for (const draft of plan.drafts) {
    const detached = detachDraft(draft, entries);
    if (detached === undefined) continue;
    yield* draftRepository.put(detached);
    added.add(detached.id);
    drafts++;
  }

  // Only what this run added, so a second run keeps the order chosen since.
  const pinned = plan.pinned.filter((key) => added.has(key));
  for (const key of pinned.toReversed()) yield* shelf.update({ _tag: "Pin", key, pinned: true });
  const order = plan.order.filter((key) => added.has(key));
  if (order.length > 0) {
    const current = yield* shelf.get;
    yield* shelf.update({ _tag: "Arrange", keys: [...current.order, ...order] });
  }
  return { copied, failed, skippedLinks, drafts } satisfies LearnImportResult;
});
