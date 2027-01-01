import { useAtomValue } from "@effect/atom-react";
import {
  type LearnHomeCourse,
  learnHomeQueues,
  learnLandLesson,
} from "@heurel/client-runtime/state/learn-home";
import type {
  LearnIdeaChange,
  LearnIdeaLesson,
  LearnIdeaLessonRef,
  LearnIdeaSuggestion,
  LearnKnowledge,
  LearnKnowledgeCourse,
  LearnKnowledgeLesson,
} from "@heurel/contracts/learn";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { type LearnCallResult, learnKnowledgeQuery } from "~/rpc/learn";
import type { LearnIdeaSpot } from "./learnHomeIdeas";
import { refreshLearnLibrary, learnRequestError, type useLearnLibrary } from "./useLearnLibrary";
import type { LearnHome } from "./useLearnHome";

export type LearnHomeTab = "reviews" | "mistakes" | "ideas";

/** A lesson in a list over several courses. */
export interface LearnHomeLessonRow {
  readonly course: LearnKnowledgeCourse;
  readonly lesson: LearnKnowledgeLesson;
}

export interface LearnHomeIdeaRow {
  readonly id: string;
  /** An idea has no name of its own: these are its lessons' titles, each once. */
  readonly titles: ReadonlyArray<string>;
  readonly lessons: ReadonlyArray<{
    readonly ref: LearnIdeaLesson;
    readonly courseTitle: string | undefined;
    /** Missing when the lesson is gone or its course cannot be read. */
    readonly lesson: LearnKnowledgeLesson | undefined;
  }>;
  /** Where its line goes. Fewer than two make no line. */
  readonly spots: ReadonlyArray<LearnIdeaSpot>;
}

const NO_KNOWLEDGE = Atom.make(AsyncResult.initial<LearnKnowledge, never>());
const SEARCH_LESSONS = 6;

/** What waits over all courses, and what they share, for the lists beside the map of all courses. */
export function useLearnHomeLists(
  studio: ReturnType<typeof useLearnLibrary>,
  { entries, land }: Pick<LearnHome, "entries" | "land">,
  /** Titles and ideas are read only for a list or a search that shows them. */
  isOpen: boolean,
) {
  const gt = useGT();
  const navigate = useNavigate();
  const { actions, environmentId, permissions } = studio;
  const [openedAt] = useState(() => new Date().toISOString());
  const query = learnKnowledgeQuery({ environmentId, input: { live: false } });
  const result = useAtomValue(isOpen && land ? query : NO_KNOWLEDGE);
  const knowledge = AsyncResult.getOrElse(result, () => null);
  const courses = new Map(knowledge?.courses.map((course) => [course.courseUid as string, course]));
  const shown = new Map(
    entries.flatMap(({ island }) =>
      island.kind === "course" ? [[island.key, island] as const] : [],
    ),
  );
  const canOpen = (island: LearnHomeCourse | undefined) =>
    island !== undefined && !island.isMissing && !island.isUnreadable;

  const queues = learnHomeQueues(
    entries.map(({ island }) => island),
    openedAt,
  );
  const rowsOf = (queue: typeof queues.reviews) =>
    queue.flatMap(({ courseUid, lessons }) => {
      const course = courses.get(courseUid);
      const land = shown.get(courseUid)?.land?.island;
      const first = course?.lessons[0];
      // The island is from another list of lessons, so its numbers would name wrong ones.
      if (!course || !land || !first || learnLandLesson(land, course.lessons, first) === undefined)
        return [];
      const rows = lessons.flatMap((index) => {
        const lesson = course.lessons[index];
        return lesson ? [{ course, lesson }] : [];
      });
      return rows.length > 0 ? [{ course, rows }] : [];
    });
  const countOf = (queue: typeof queues.reviews) =>
    queue.reduce((sum, { lessons }) => sum + lessons.length, 0);

  const findLesson = ({ courseUid, lessonId, slug }: LearnIdeaLesson) => {
    const lessons = courses.get(courseUid)?.lessons ?? [];
    return (
      (lessonId && lessons.find((lesson) => lesson.lessonId === lessonId)) ||
      lessons.find((lesson) => lesson.slug === slug)
    );
  };
  const toRows = (lessons: ReadonlyArray<LearnIdeaLesson>) =>
    lessons.map((ref) => ({
      ref,
      courseTitle: courses.get(ref.courseUid)?.title,
      lesson: ref.status === "here" ? findLesson(ref) : undefined,
    }));
  const toSpots = (lessons: ReadonlyArray<LearnIdeaLesson>) =>
    lessons.flatMap((ref): LearnIdeaSpot[] => {
      const course = courses.get(ref.courseUid);
      const land = shown.get(ref.courseUid)?.land?.island;
      if (!course || !land || ref.status !== "here") return [];
      const lesson = learnLandLesson(land, course.lessons, ref);
      return lesson === undefined ? [] : [{ key: ref.courseUid, lesson }];
    });
  const titlesOf = (lessons: ReadonlyArray<LearnIdeaLesson>) => [
    ...new Map(lessons.map(({ title }) => [title.toLocaleLowerCase(), title])).values(),
  ];

  const change = async (call: Promise<LearnCallResult<LearnIdeaChange>>) => {
    const answer = await call;
    refreshLearnLibrary(environmentId);
    appAtomRegistry.refresh(query);
    if (!answer.ok) return { message: learnRequestError(gt, answer), canForce: false };
    switch (answer.data.outcome) {
      case "saved":
        return null;
      case "changed":
        return {
          message: gt`These lessons have changed. Look again, then choose.`,
          canForce: false,
        };
      case "kept-apart":
        return { message: gt`You said before that two of these are not the same.`, canForce: true };
      case "one-per-course":
        return { message: gt`An idea can have only one lesson of each course.`, canForce: false };
    }
  };

  return {
    /** What the middle piece says. Known without reading titles. */
    counts: {
      reviews: countOf(queues.reviews),
      mistakes: countOf(queues.mistakes),
      ideas: (land?.ideas ?? 0) + (land?.suggestions ?? 0),
    },
    /** How many lessons wait on each island. */
    waiting: {
      reviews: new Map(queues.reviews.map(({ courseUid, lessons }) => [courseUid, lessons.length])),
      mistakes: new Map(
        queues.mistakes.map(({ courseUid, lessons }) => [courseUid, lessons.length]),
      ),
    },
    isReady: knowledge !== null,
    hasFailed: AsyncResult.isFailure(result) && knowledge === null,
    retry: () => appAtomRegistry.refresh(query),
    reviews: rowsOf(queues.reviews),
    mistakes: rowsOf(queues.mistakes),
    ideas: (knowledge?.ideas ?? []).map(({ id, lessons }): LearnHomeIdeaRow => ({
      id,
      titles: titlesOf(lessons),
      lessons: toRows(lessons),
      spots: toSpots(lessons),
    })),
    suggestions: (knowledge?.suggestions ?? []).map((suggestion) => {
      const lessons = [suggestion.lesson, ...suggestion.others];
      return {
        id: `${suggestion.lesson.courseUid}:${suggestion.lesson.slug}`,
        suggestion,
        titles: titlesOf(lessons),
        lessons: toRows(lessons),
        spots: toSpots(lessons),
      };
    }),
    areIdeasDamaged: knowledge?.areIdeasDamaged === true,
    /** Written lessons of courses that can be opened, for the search field and for linking two. */
    findLessons(words: string, limit = SEARCH_LESSONS): ReadonlyArray<LearnHomeLessonRow> {
      const needle = words.trim().toLowerCase();
      const found: LearnHomeLessonRow[] = [];
      if (!needle) return found;
      for (const course of courses.values()) {
        if (!canOpen(shown.get(course.courseUid))) continue;
        for (const lesson of course.lessons) {
          if (!lesson.written || !lesson.title.toLowerCase().includes(needle)) continue;
          found.push({ course, lesson });
          if (found.length === limit) return found;
        }
      }
      return found;
    },
    openLesson: (courseUid: string, slug: string) =>
      void navigate({
        to: "/learn",
        search: { env: environmentId, course: courseUid, view: "lesson", node: slug },
      }),
    canChangeIdeas: permissions.canChangeIdeas,
    join: (lessons: ReadonlyArray<LearnIdeaLessonRef>, evenIfKeptApart = false) =>
      change(
        actions.joinIdeas({
          lessons: lessons.map(toRef),
          ...(evenIfKeptApart ? { evenIfKeptApart } : {}),
        }),
      ),
    joinSuggestion: ({ lesson, others }: LearnIdeaSuggestion) =>
      change(actions.joinIdeas({ lessons: [lesson, ...others].map(toRef) })),
    keepApart: ({ lesson, others }: LearnIdeaSuggestion) =>
      change(actions.keepApart({ lesson: toRef(lesson), others: others.map(toRef) })),
    separate: (lesson: LearnIdeaLesson, { lessons }: LearnHomeIdeaRow) =>
      change(
        actions.separateIdea({
          lesson: toRef(lesson),
          lessons: lessons.map(({ ref }) => toRef(ref)),
        }),
      ),
  };
}

export const toRef = ({ courseUid, lessonId, slug }: LearnIdeaLessonRef) => ({
  courseUid,
  slug,
  ...(lessonId ? { lessonId } : {}),
});

export type LearnHomeLists = ReturnType<typeof useLearnHomeLists>;
