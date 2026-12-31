import { IsoDateTime } from "@heurel/contracts/baseSchemas";
import {
  LearnConnectedCoursePicture,
  type LearnConnectedCourseSource,
  type LearnConnectedLesson,
  type LearnConnectedLessonResult,
  LearnConnectedResults,
  LearnCourseId,
  type LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import {
  learnConnectedCoursePicture,
  learnConnectedFingerprintText,
  learnConnectedResults,
} from "@heurel/shared/learnMaterials";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** A course that is material of another, as it was taken: its text and its picture together. */
export const LearnConnectedCourseFile = Schema.Struct({
  version: Schema.Literal(1),
  takenAt: IsoDateTime,
  fingerprint: Schema.String,
  courseId: LearnCourseId,
  pinned: Schema.Boolean,
  text: Schema.String,
  ...LearnConnectedCoursePicture.fields,
  results: LearnConnectedResults,
});
export type LearnConnectedCourseFile = typeof LearnConnectedCourseFile.Type;

const LearnConnectedCourseFileJson = Schema.fromJsonString(LearnConnectedCourseFile);
const decodeFile = Schema.decodeUnknownOption(LearnConnectedCourseFileJson);

/** The saved file, or undefined when it is damaged. */
export const decodeConnectedCourseFile = (text: string) => Option.getOrUndefined(decodeFile(text));

export const encodeConnectedCourseFile = Schema.encodeEffect(LearnConnectedCourseFileJson);

type ConnectedTree = Parameters<typeof learnConnectedCoursePicture>[0] &
  Pick<LearnTreeSnapshot, "courseId" | "courseIdSource">;
type TreeLesson = Pick<ConnectedTree["nodes"][number], "slug" | "lessonId">;

const sha256Hex = Effect.fnUntraced(function* (text: string) {
  const digest = yield* Digest.Digest;
  return Hex.encode(yield* digest.digest(Digest.sha256, new TextEncoder().encode(text)));
});

/** The code another course's lessons name this lesson by. */
export const connectedLessonCode = Effect.fnUntraced(function* (courseId: string, slug: string) {
  return (yield* sha256Hex(`${courseId}\u0000${slug}`)).slice(0, 8);
});

/**
 * A lesson that was in `previous` keeps its code, also after a rename. A new code that another
 * lesson already has is given to no one, so a code never names two lessons.
 */
export const assignConnectedCodes = Effect.fnUntraced(function* (
  courseId: string,
  lessons: ReadonlyArray<TreeLesson>,
  previous: ReadonlyArray<LearnConnectedLesson> = [],
) {
  const byId = new Map<string, LearnConnectedLesson>();
  const bySlug = new Map<string, LearnConnectedLesson>();
  for (const old of previous) {
    if (old.id !== undefined && !byId.has(old.id)) byId.set(old.id, old);
    if (!bySlug.has(old.slug)) bySlug.set(old.slug, old);
  }
  const codes = new Map<string, string>();
  const taken = new Set<string>();
  const claimed = new Set<string>();
  const matched = new Set<string>();
  for (const lesson of lessons) {
    if (lesson.lessonId === undefined) continue;
    const old = byId.get(lesson.lessonId);
    if (old === undefined || claimed.has(old.slug)) continue;
    claimed.add(old.slug);
    matched.add(lesson.slug);
    if (old.code !== undefined && !taken.has(old.code)) {
      codes.set(lesson.slug, old.code);
      taken.add(old.code);
    }
  }
  for (const lesson of lessons) {
    if (matched.has(lesson.slug)) continue;
    const old = bySlug.get(lesson.slug);
    if (
      old === undefined ||
      claimed.has(old.slug) ||
      (old.id !== undefined && lesson.lessonId !== undefined)
    ) {
      continue;
    }
    claimed.add(old.slug);
    matched.add(lesson.slug);
    if (old.code !== undefined && !taken.has(old.code)) {
      codes.set(lesson.slug, old.code);
      taken.add(old.code);
    }
  }
  for (const lesson of lessons) {
    if (codes.has(lesson.slug)) continue;
    const code = yield* connectedLessonCode(courseId, lesson.slug);
    if (taken.has(code)) continue;
    codes.set(lesson.slug, code);
    taken.add(code);
  }
  return codes;
});

export const makeConnectedCourseFile = Effect.fnUntraced(function* (input: {
  readonly tree: ConnectedTree;
  readonly text: string | ((codes: ReadonlyMap<string, string>) => string);
  readonly takenAt: string;
  readonly previous?: ReadonlyArray<LearnConnectedLesson> | undefined;
}) {
  const { tree } = input;
  const lessons = tree.nodes.filter((node) => node.isOverlaySplit !== true);
  const codes = yield* assignConnectedCodes(tree.courseId, lessons, input.previous);
  const picture = learnConnectedCoursePicture(tree, codes);
  const text = typeof input.text === "function" ? input.text(codes) : input.text;
  return {
    version: 1,
    takenAt: input.takenAt,
    fingerprint: yield* sha256Hex(learnConnectedFingerprintText(picture)),
    courseId: tree.courseId,
    pinned: tree.courseIdSource === "pinned",
    text,
    ...picture,
    results: learnConnectedResults(tree),
  } satisfies LearnConnectedCourseFile;
});

export type ConnectedCourseIdentity = Pick<LearnConnectedCourseFile, "courseId" | "pinned">;

/**
 * What the folder must still identify as. Without the saved file we cannot know whether the
 * original course was pinned, so only a pinned course matching the indexed ID can repair it.
 */
export const expectedConnectedCourse = (input: {
  readonly file: ConnectedCourseIdentity | undefined;
  readonly courseId: string | undefined;
}): ConnectedCourseIdentity | undefined => {
  if (input.file !== undefined) {
    if (input.courseId !== undefined && input.courseId !== input.file.courseId) return undefined;
    return { courseId: input.file.courseId, pinned: input.file.pinned };
  }
  return input.courseId === undefined ? undefined : { courseId: input.courseId, pinned: true };
};

/** The caller checks the UID. A pinned ID stays the same only while pinned: a folder can share it. */
export const isSameConnectedCourse = (
  saved: ConnectedCourseIdentity,
  fresh: Pick<LearnTreeSnapshot, "courseId" | "courseIdSource">,
) => saved.courseId === fresh.courseId && (!saved.pinned || fresh.courseIdSource === "pinned");

/** Codes are not part of the fingerprint, so none are needed. */
export const connectedCourseFingerprint = (tree: ConnectedTree) =>
  sha256Hex(learnConnectedFingerprintText(learnConnectedCoursePicture(tree, new Map())));

/** What reading a connected course's folder found. */
export type ConnectedCourseRead =
  | "missing"
  | "unreadable"
  | (Pick<LearnTreeSnapshot, "courseUid" | "courseId" | "courseIdSource"> & {
      readonly unreadable?: boolean;
    });

/** Another course in the folder is never shown as this one. */
export const connectedCourseSource = (input: {
  readonly courseUid: string;
  readonly file: Pick<LearnConnectedCourseFile, "courseId" | "pinned">;
  readonly isArchived: boolean;
  readonly read: ConnectedCourseRead;
}): LearnConnectedCourseSource => {
  const { read } = input;
  if (read === "missing" || read === "unreadable") return read;
  if (read.courseUid !== input.courseUid || !isSameConnectedCourse(input.file, read)) {
    return "missing";
  }
  if (read.unreadable) return "unreadable";
  return input.isArchived ? "archived" : "available";
};

/**
 * Each saved lesson in the course now, or undefined when it is gone. An id finds a lesson after a
 * rename, and a lesson now stands for one saved lesson at most.
 */
export const matchLessons = <Lesson extends TreeLesson>(
  saved: ReadonlyArray<{ readonly id?: string | undefined; readonly slug: string }>,
  live: ReadonlyArray<Lesson>,
): ReadonlyArray<Lesson | undefined> => {
  const claimed = new Set<string>();
  const byId = new Map<string | undefined, Lesson>(live.map((node) => [node.lessonId, node]));
  const bySlug = new Map<string, Lesson>(live.map((node) => [node.slug, node]));
  const claim = (found: Lesson | undefined) => {
    if (found === undefined || claimed.has(found.slug)) return undefined;
    claimed.add(found.slug);
    return found;
  };
  const foundById = saved.map(({ id }) => claim(id === undefined ? undefined : byId.get(id)));
  return saved.map(({ id, slug }, index) => {
    if (foundById[index] !== undefined) return foundById[index];
    const found = bySlug.get(slug);
    return id === undefined || found?.lessonId === undefined ? claim(found) : undefined;
  });
};

/** A readable map can still link to renamed lessons while the results are unavailable. */
export const connectedLiveResults = (
  picture: ReadonlyArray<Pick<LearnConnectedLesson, "id" | "slug">>,
  tree: Parameters<typeof learnConnectedResults>[0],
) => {
  const live = learnConnectedResults(tree);
  const found = matchLessons(
    picture,
    tree.nodes.filter((node) => node.isOverlaySplit !== true),
  );
  const matched = new Map(
    picture.map(({ slug }, index) => [slug, found[index]?.slug ?? null] as const),
  );
  const liveSlugs = Object.fromEntries(matched);
  if (live === null) return { liveSlugs };
  const results: Record<string, LearnConnectedLessonResult> = {};
  for (const [slug, liveSlug] of matched) {
    const result = liveSlug === null ? undefined : live[liveSlug];
    if (result !== undefined) results[slug] = result;
  }
  return { results, liveSlugs };
};

/**
 * What a course keeps of a course its draft built on. The draft was planned with `saved`, so a
 * fresh read wins only when it draws the same map and still knows the learner's results.
 */
export const chooseClaimedCourse = (
  saved: LearnConnectedCourseFile | undefined,
  fresh: LearnConnectedCourseFile | undefined,
) => {
  if (saved === undefined) return fresh;
  if (fresh === undefined) return saved;
  const isSame =
    isSameConnectedCourse(saved, {
      courseId: fresh.courseId,
      courseIdSource: fresh.pinned ? "pinned" : undefined,
    }) && saved.fingerprint === fresh.fingerprint;
  return isSame && fresh.results !== null ? fresh : saved;
};

/** Undefined while the course's results could not be read. */
export const connectedCourseProgress = ({ lessons, results }: LearnConnectedCourseFile) =>
  results === null
    ? undefined
    : {
        passed: Object.values(results).filter((result) => result === "alone").length,
        total: lessons.length,
      };
