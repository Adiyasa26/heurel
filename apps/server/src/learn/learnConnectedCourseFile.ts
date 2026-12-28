import { IsoDateTime } from "@heurel/contracts/baseSchemas";
import {
  LearnConnectedCoursePicture,
  type LearnConnectedLesson,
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
  const earlier = (lesson: TreeLesson) =>
    (lesson.lessonId === undefined
      ? undefined
      : previous.find((old) => old.id === lesson.lessonId)) ??
    previous.find(
      (old) => old.slug === lesson.slug && (old.id === undefined || lesson.lessonId === undefined),
    );
  const codes = new Map<string, string>();
  const taken = new Set<string>();
  const unnamed: Array<TreeLesson> = [];
  for (const lesson of lessons) {
    const code = earlier(lesson)?.code;
    if (code === undefined || taken.has(code)) {
      unnamed.push(lesson);
      continue;
    }
    codes.set(lesson.slug, code);
    taken.add(code);
  }
  for (const lesson of unnamed) {
    const code = yield* connectedLessonCode(courseId, lesson.slug);
    if (taken.has(code)) continue;
    codes.set(lesson.slug, code);
    taken.add(code);
  }
  return codes;
});

export const makeConnectedCourseFile = Effect.fnUntraced(function* (input: {
  readonly tree: ConnectedTree;
  readonly text: string;
  readonly takenAt: string;
  readonly previous?: ReadonlyArray<LearnConnectedLesson> | undefined;
}) {
  const { tree } = input;
  const lessons = tree.nodes.filter((node) => node.isOverlaySplit !== true);
  const codes = yield* assignConnectedCodes(tree.courseId, lessons, input.previous);
  const picture = learnConnectedCoursePicture(tree, codes);
  return {
    version: 1,
    takenAt: input.takenAt,
    fingerprint: yield* sha256Hex(learnConnectedFingerprintText(picture)),
    courseId: tree.courseId,
    pinned: tree.courseIdSource === "pinned",
    text: input.text,
    ...picture,
    results: learnConnectedResults(tree),
  } satisfies LearnConnectedCourseFile;
});

/** The caller checks the UID. A pinned ID stays the same only while pinned: a folder can share it. */
export const isSameConnectedCourse = (
  saved: Pick<LearnConnectedCourseFile, "courseId" | "pinned">,
  fresh: Pick<LearnTreeSnapshot, "courseId" | "courseIdSource">,
) => saved.courseId === fresh.courseId && (!saved.pinned || fresh.courseIdSource === "pinned");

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
