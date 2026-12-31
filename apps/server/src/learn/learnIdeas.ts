import {
  LearnCourseUid,
  type LearnIdeaChange,
  type LearnIdeaLesson,
  type LearnIdeaLessonRef,
  type LearnIdeaSuggestion,
  type LearnKnowledge,
  type LearnKnowledgeCourse,
  type LearnKnowledgeLesson,
  LearnLessonId,
  LearnSlug,
} from "@heurel/contracts/learn";
import * as Schema from "effect/Schema";

import { matchLessons } from "./learnConnectedCourseFile.ts";

/** A lesson as a decision keeps it. The title is for a lesson that is gone from its course. */
const SavedLesson = Schema.Struct({
  courseUid: LearnCourseUid,
  lessonId: Schema.optional(LearnLessonId),
  slug: LearnSlug,
  title: Schema.String,
});
type SavedLesson = typeof SavedLesson.Type;

/** What the learner decided about ideas: lessons of different courses that are one, or are not. */
export const LearnIdeaLinks = Schema.Struct({
  version: Schema.Literal(1),
  ideas: Schema.Array(Schema.Struct({ id: Schema.String, lessons: Schema.Array(SavedLesson) })),
  apart: Schema.Array(Schema.Tuple([SavedLesson, SavedLesson])),
});
export type LearnIdeaLinks = typeof LearnIdeaLinks.Type;

export const EMPTY_IDEA_LINKS: LearnIdeaLinks = { version: 1, ideas: [], apart: [] };

/** The course's own answer, with where a copy came from, which the reply does not need. */
export type LearnIdeaCourse = Pick<LearnKnowledgeCourse, "courseUid" | "courseId" | "lessons"> & {
  /** False while nothing of the course is saved, so its lessons are not known to be gone. */
  readonly wasRead: boolean;
  /** The first course in a chain of copies; its own uid when it is no copy. */
  readonly originUid: string;
};

type IdeaCourses = ReadonlyMap<string, LearnIdeaCourse>;

export const learnIdeaCourses = (
  courses: ReadonlyArray<LearnKnowledgeCourse>,
  forkedFrom: ReadonlyMap<string, string>,
): IdeaCourses =>
  new Map(
    courses.map((course) => {
      const seen = new Set<string>([course.courseUid]);
      let originUid: string = course.courseUid;
      for (let from = forkedFrom.get(originUid); from !== undefined; from = forkedFrom.get(from)) {
        if (seen.has(from)) break;
        seen.add(from);
        originUid = from;
      }
      return [course.courseUid, { ...course, wasRead: course.readAt !== undefined, originUid }];
    }),
  );

const savedKey = ({ courseUid, lessonId, slug }: LearnIdeaLessonRef) =>
  `${courseUid}\n${lessonId ?? ""}\n${slug}`;

const pairKey = (a: LearnIdeaLessonRef, b: LearnIdeaLessonRef) =>
  [savedKey(a), savedKey(b)].toSorted().join(" ");

/**
 * The decisions with every lesson as its course has it now. Lessons are looked up together, so that
 * two of them never become one. After this, equal lessons are equal in every field.
 */
const resolveLinks = (links: LearnIdeaLinks, courses: IdeaCourses) => {
  const byCourse = new Map<string, Map<string, SavedLesson>>();
  for (const lesson of [...links.ideas.flatMap((idea) => idea.lessons), ...links.apart.flat()]) {
    const lessons = byCourse.get(lesson.courseUid) ?? new Map<string, SavedLesson>();
    byCourse.set(lesson.courseUid, lessons.set(savedKey(lesson), lesson));
  }
  const now = new Map<string, LearnIdeaLesson>();
  for (const [courseUid, lessons] of byCourse) {
    const course = courses.get(courseUid);
    const saved = [...lessons.values()];
    const found = matchLessons(
      saved.map(({ lessonId, slug }) => ({ id: lessonId, slug })),
      course?.lessons ?? [],
    );
    saved.forEach((lesson, index) => {
      const live = found[index];
      now.set(
        savedKey(lesson),
        live === undefined
          ? { ...lesson, status: course?.wasRead === true ? "gone" : "unknown" }
          : ideaLesson(lesson.courseUid, live),
      );
    });
  }
  const resolve = (lesson: SavedLesson): LearnIdeaLesson =>
    now.get(savedKey(lesson)) ?? { ...lesson, status: "unknown" };
  return {
    ideas: links.ideas.map((idea) => ({ id: idea.id, lessons: idea.lessons.map(resolve) })),
    apart: links.apart.map(([a, b]) => [resolve(a), resolve(b)] as const),
  };
};
type ResolvedLinks = ReturnType<typeof resolveLinks>;

const ideaLesson = (courseUid: LearnCourseUid, lesson: LearnKnowledgeLesson): LearnIdeaLesson => ({
  courseUid,
  ...(lesson.lessonId === undefined ? {} : { lessonId: lesson.lessonId }),
  slug: lesson.slug,
  title: lesson.title,
  status: "here",
});

const toLinks = ({ apart, ideas }: ResolvedLinks): LearnIdeaLinks => {
  const save = ({ status: _status, ...lesson }: LearnIdeaLesson): SavedLesson => lesson;
  return {
    version: 1,
    ideas: ideas.map(({ id, lessons }) => ({ id, lessons: lessons.map(save) })),
    apart: apart.map(([a, b]) => [save(a), save(b)] as const),
  };
};

/** A check-in is about a chapter, and a final project about the course: neither is one idea. */
const canBeIdea = ({ kind, role }: LearnKnowledgeLesson) => kind !== "quiz" && role !== "capstone";

const SMALL_WORDS = new Set("a an the of for and or in on to with".split(" "));

/** The words that two titles must share, all of them, to be suggested. Empty when there are none. */
const titleWords = (title: string) =>
  (
    title
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}+#]+/gu) ?? []
  )
    .filter((word) => !SMALL_WORDS.has(word))
    .map((word) => {
      if (word.length <= 3 || !word.endsWith("s") || word.endsWith("ss")) return word;
      return word.endsWith("ies") ? `${word.slice(0, -3)}y` : word.slice(0, -1);
    })
    .join(" ");

const apartKeys = ({ apart }: ResolvedLinks) => new Set(apart.map(([a, b]) => pairKey(a, b)));

const areCopies = (a: LearnIdeaCourse | undefined, b: LearnIdeaCourse | undefined) =>
  a !== undefined && b !== undefined && (a.originUid === b.originUid || a.courseId === b.courseId);

const mayJoinIn = (links: ResolvedLinks, courses: IdeaCourses) => {
  const keptApart = apartKeys(links);
  return (a: LearnIdeaLesson, b: LearnIdeaLesson) =>
    a.courseUid !== b.courseUid &&
    !areCopies(courses.get(a.courseUid), courses.get(b.courseUid)) &&
    !keptApart.has(pairKey(a, b));
};

/** A course's lesson for each title: the article when the title is there twice, then the first. */
const ideaCandidates = (course: LearnIdeaCourse) => {
  const byWords = new Map<string, LearnKnowledgeLesson>();
  for (const lesson of course.lessons) {
    if (!canBeIdea(lesson)) continue;
    const words = titleWords(lesson.title);
    if (words === "") continue;
    const first = byWords.get(words);
    if (first === undefined || (first.kind !== "article" && lesson.kind === "article")) {
      byWords.set(words, lesson);
    }
  }
  return byWords;
};

/**
 * For each title, the first lesson that could be the same idea as another lesson, or as a whole idea
 * of the learner. Two ideas are never suggested as one: the learner made both by hand.
 */
const suggest = (links: ResolvedLinks, courses: IdeaCourses) => {
  const mayJoin = mayJoinIn(links, courses);
  const ideaOf = new Map(
    links.ideas.flatMap((idea) => idea.lessons.map((lesson) => [savedKey(lesson), idea])),
  );
  const isAlone = new Set<string>();
  const byTitle = new Map<string, Array<LearnIdeaLesson>>();
  for (const course of courses.values()) {
    for (const lesson of course.lessons) {
      if (lesson.state === "alone") {
        isAlone.add(savedKey(ideaLesson(course.courseUid, lesson)));
      }
    }
    for (const [words, lesson] of ideaCandidates(course)) {
      const lessons = byTitle.get(words) ?? [];
      lessons.push(ideaLesson(course.courseUid, lesson));
      byTitle.set(words, lessons);
    }
  }
  const hasAlone = ({ lesson, others }: LearnIdeaSuggestion) =>
    [lesson, ...others].some((one) => isAlone.has(savedKey(one)));

  const found = [...byTitle.values()].flatMap((lessons) => {
    const ideas = [...new Set(lessons.flatMap((lesson) => ideaOf.get(savedKey(lesson)) ?? []))].map(
      (idea) => idea.lessons,
    );
    const free = lessons.filter((lesson) => !ideaOf.has(savedKey(lesson)));
    let first: LearnIdeaSuggestion | undefined;
    for (const [index, lesson] of free.entries()) {
      for (const others of [...ideas, ...free.slice(0, index).map((earlier) => [earlier])]) {
        const suggestion = { lesson, others };
        const isProven = hasAlone(suggestion);
        if (first !== undefined && !isProven) continue;
        if (!others.every((other) => mayJoin(lesson, other))) continue;
        if (isProven) return [{ suggestion, isProven }];
        first = suggestion;
      }
    }
    return first === undefined ? [] : [{ suggestion: first, isProven: false }];
  });
  return found
    .toSorted((a, b) => Number(b.isProven) - Number(a.isProven))
    .map(({ suggestion }) => suggestion);
};

/** The learner's ideas and what may be one, made again for every answer. */
export const learnIdeasAnswer = (
  links: LearnIdeaLinks,
  courses: IdeaCourses,
): Pick<LearnKnowledge, "ideas" | "suggestions"> => {
  const resolved = resolveLinks(links, courses);
  return { ideas: resolved.ideas, suggestions: suggest(resolved, courses) };
};

/**
 * Notes the ids that the lessons of a course got since the learner decided, because only an id
 * finds a lesson after a rename. Undefined when there are none.
 */
export const rememberLessonIds = (
  links: LearnIdeaLinks,
  course: Pick<LearnKnowledgeCourse, "courseUid" | "courseId" | "lessons">,
): LearnIdeaLinks | undefined => {
  const { courseUid } = course;
  const saved = [...links.ideas.flatMap((idea) => idea.lessons), ...links.apart.flat()];
  if (!saved.some((one) => one.courseUid === courseUid && one.lessonId === undefined)) {
    return undefined;
  }
  const next = toLinks(
    resolveLinks(links, new Map([[courseUid, { ...course, wasRead: true, originUid: courseUid }]])),
  );
  const countIds = ({ apart, ideas }: LearnIdeaLinks) =>
    [...ideas.flatMap((idea) => idea.lessons), ...apart.flat()].filter(
      (one) => one.lessonId !== undefined,
    ).length;
  return countIds(next) > countIds(links) ? next : undefined;
};

/**
 * What the learner may know already of an article: the lessons of its idea that they passed alone,
 * or a lesson with the same title words that could be the same idea. `courses` leaves out nothing;
 * `isReachable` says which can be a source now.
 */
export const findKnownIdea = (
  current: LearnIdeaLinks,
  courses: IdeaCourses,
  article: LearnIdeaLessonRef,
  isReachable: (courseUid: string) => boolean,
) => {
  const links = resolveLinks(current, courses);
  const [self] = findLessons([article], links, courses)?.values() ?? [];
  if (self === undefined) return undefined;
  const proven = new Map<string, LearnIdeaLesson>();
  for (const { courseUid, lessons } of courses.values()) {
    if (courseUid === self.courseUid || !isReachable(courseUid)) continue;
    for (const lesson of lessons) {
      if (lesson.state !== "alone") continue;
      const found = ideaLesson(courseUid, lesson);
      proven.set(savedKey(found), found);
    }
  }
  const has = (lessons: ReadonlyArray<LearnIdeaLesson>, one: LearnIdeaLesson) =>
    lessons.some((lesson) => savedKey(lesson) === savedKey(one));
  const sourceIn = (lessons: ReadonlyArray<LearnIdeaLesson>) =>
    [...proven.values()].find((lesson) => has(lessons, lesson));

  const own = links.ideas.find(({ lessons }) => has(lessons, self))?.lessons;
  const joined = own === undefined ? undefined : sourceIn(own);
  if (joined !== undefined) return { isJoined: true as const, source: joined };

  const words = titleWords(self.title);
  if (words === "") return undefined;
  const mayJoin = mayJoinIn(links, courses);
  for (const course of courses.values()) {
    const same = ideaCandidates(course).get(words);
    if (same === undefined || course.courseUid === self.courseUid) continue;
    const found = ideaLesson(course.courseUid, same);
    const theirs = links.ideas.find(({ lessons }) => has(lessons, found))?.lessons;
    if (own !== undefined && theirs !== undefined) continue;
    const source = sourceIn(theirs ?? [found]);
    if (source === undefined) continue;
    const [lesson, others] = own === undefined ? [self, theirs ?? [found]] : [found, own];
    if (others.every((other) => mayJoin(lesson, other))) {
      return { isJoined: false as const, source, lesson, others };
    }
  }
  return undefined;
};

/** Whether the learner joined these two, by the decisions as they are now. */
export const areJoined = (
  current: LearnIdeaLinks,
  courses: IdeaCourses,
  a: LearnIdeaLessonRef,
  b: LearnIdeaLessonRef,
) => {
  const links = resolveLinks(current, courses);
  const pair = findLessons([a, b], links, courses);
  return (
    pair?.size === 2 &&
    links.ideas.some(
      ({ lessons }) => lessons.filter((lesson) => pair.has(savedKey(lesson))).length === 2,
    )
  );
};

type LinksChange = {
  readonly outcome: LearnIdeaChange["outcome"];
  /** Missing when nothing changes. */
  readonly next?: LearnIdeaLinks;
};

const CHANGED: LinksChange = { outcome: "changed" };

/** The lessons that the learner saw, or undefined when one of them is not there like that now. */
const findLessons = (
  refs: ReadonlyArray<LearnIdeaLessonRef>,
  links: ResolvedLinks,
  courses: IdeaCourses,
) => {
  const inIdeas = new Map(
    links.ideas.flatMap((idea) => idea.lessons.map((lesson) => [savedKey(lesson), lesson])),
  );
  const lessons = new Map<string, LearnIdeaLesson>();
  for (const ref of refs) {
    const live = matchLessons(
      [{ id: ref.lessonId, slug: ref.slug }],
      courses.get(ref.courseUid)?.lessons ?? [],
    )[0];
    const lesson =
      live !== undefined && canBeIdea(live)
        ? ideaLesson(ref.courseUid, live)
        : inIdeas.get(savedKey(ref));
    if (lesson === undefined) return undefined;
    lessons.set(savedKey(lesson), lesson);
  }
  return lessons;
};

/** `lessons` is all that the learner saw, so an idea never grows behind their back. */
export const joinIdeas = (
  current: LearnIdeaLinks,
  courses: IdeaCourses,
  input: {
    readonly lessons: ReadonlyArray<LearnIdeaLessonRef>;
    readonly evenIfKeptApart: boolean;
    /** For an idea that is new. */
    readonly id: string;
  },
): LinksChange => {
  const links = resolveLinks(current, courses);
  const lessons = findLessons(input.lessons, links, courses);
  if (lessons === undefined || lessons.size < 2) return CHANGED;
  const touched = links.ideas.filter((idea) =>
    idea.lessons.some((lesson) => lessons.has(savedKey(lesson))),
  );
  if (touched.some((idea) => idea.lessons.some((lesson) => !lessons.has(savedKey(lesson))))) {
    return CHANGED;
  }
  if (touched[0]?.lessons.length === lessons.size) return { outcome: "saved" };
  const all = [...lessons.values()];
  if (new Set(all.map((lesson) => lesson.courseUid)).size < all.length) {
    return { outcome: "one-per-course" };
  }
  const isInside = ([a, b]: ResolvedLinks["apart"][number]) =>
    lessons.has(savedKey(a)) && lessons.has(savedKey(b));
  if (!input.evenIfKeptApart && links.apart.some(isInside)) return { outcome: "kept-apart" };
  const joined = { id: touched[0]?.id ?? input.id, lessons: all };
  return {
    outcome: "saved",
    next: toLinks({
      ideas: [...links.ideas.filter((idea) => !touched.includes(idea)), joined],
      apart: links.apart.filter((pair) => !isInside(pair)),
    }),
  };
};

const keepingApart = (
  links: ResolvedLinks,
  lesson: LearnIdeaLesson,
  others: ReadonlyArray<LearnIdeaLesson>,
): ResolvedLinks["apart"] => {
  const known = apartKeys(links);
  return [
    ...links.apart,
    ...others
      .filter((other) => !known.has(pairKey(lesson, other)))
      .map((other) => [lesson, other] as const),
  ];
};

/** Answers a suggestion with "Not the same". It only notes the pairs, and changes no idea. */
export const keepIdeasApart = (
  current: LearnIdeaLinks,
  courses: IdeaCourses,
  input: {
    readonly lesson: LearnIdeaLessonRef;
    readonly others: ReadonlyArray<LearnIdeaLessonRef>;
  },
): LinksChange => {
  const links = resolveLinks(current, courses);
  const [lesson] = findLessons([input.lesson], links, courses)?.values() ?? [];
  const others = findLessons(input.others, links, courses);
  if (lesson === undefined || others === undefined || others.has(savedKey(lesson))) return CHANGED;
  const idea = links.ideas.find(({ lessons }) =>
    lessons.some((one) => savedKey(one) === savedKey(lesson)),
  );
  if (idea?.lessons.some((one) => others.has(savedKey(one)))) return CHANGED;
  const apart = keepingApart(links, lesson, [...others.values()]);
  return { outcome: "saved", next: toLinks({ ideas: links.ideas, apart }) };
};

/** Takes one lesson out of the idea that the learner saw, and keeps it apart from the others. */
export const separateIdea = (
  current: LearnIdeaLinks,
  courses: IdeaCourses,
  input: {
    readonly lesson: LearnIdeaLessonRef;
    readonly lessons: ReadonlyArray<LearnIdeaLessonRef>;
  },
): LinksChange => {
  const links = resolveLinks(current, courses);
  const [lesson] = findLessons([input.lesson], links, courses)?.values() ?? [];
  const seen = findLessons(input.lessons, links, courses);
  if (lesson === undefined || seen === undefined) return CHANGED;
  const idea = links.ideas.find(({ lessons }) =>
    lessons.some((one) => savedKey(one) === savedKey(lesson)),
  );
  if (
    idea === undefined ||
    idea.lessons.length !== seen.size ||
    idea.lessons.some((one) => !seen.has(savedKey(one)))
  ) {
    return CHANGED;
  }
  const others = idea.lessons.filter((one) => savedKey(one) !== savedKey(lesson));
  return {
    outcome: "saved",
    next: toLinks({
      ideas: links.ideas.flatMap((one) =>
        one !== idea ? [one] : others.length < 2 ? [] : [{ id: idea.id, lessons: others }],
      ),
      apart: keepingApart(links, lesson, others),
    }),
  };
};

/** Without a deleted course. An idea with one lesson left is none. */
export const removeCourseFromIdeas = (
  links: LearnIdeaLinks,
  courseUid: string,
): LearnIdeaLinks | undefined => {
  const isOther = (lesson: SavedLesson) => lesson.courseUid !== courseUid;
  if ([...links.ideas.flatMap((idea) => idea.lessons), ...links.apart.flat()].every(isOther)) {
    return undefined;
  }
  return {
    version: 1,
    ideas: links.ideas
      .map(({ id, lessons }) => ({ id, lessons: lessons.filter(isOther) }))
      .filter(({ lessons }) => lessons.length > 1),
    apart: links.apart.filter((pair) => pair.every(isOther)),
  };
};
