import type { LearnCourseCompileIssue } from "@heurel/contracts";

/** A lesson as the course map names it, accepted split lessons included. */
export interface LearnMapLesson {
  readonly slug: string;
  /** As written in the map, so possibly wrong, copied or no id at all. */
  readonly id?: string | undefined;
}

/** A lesson as the progress file knows it. */
export interface LearnLesson {
  readonly id: string;
  /** Its name now, or its last one. */
  readonly slug: string;
  readonly removed: boolean;
  /** The saves (`rev`) that added it and that found it gone. */
  readonly addedRev: number;
  readonly removedRev?: number | undefined;
  /** Every name it ever had. */
  readonly names: ReadonlyArray<string>;
  /** What the map had as its id last time, right or wrong. */
  readonly mapId?: string | undefined;
  readonly hasResults: boolean;
}

export interface LearnLessonMatch {
  readonly slug: string;
  readonly mapId?: string | undefined;
  /** The lesson of the progress file, or undefined for a new one. */
  readonly known?: LearnLesson | undefined;
  /** The map's id if a new lesson can have it. */
  readonly newId?: string | undefined;
  /** A lesson without results that had this name until the map gave the name its real lesson. */
  readonly replaces?: LearnLesson | undefined;
}

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const validId = (id: string | undefined) =>
  id !== undefined && UUID.test(id) ? id.toLowerCase() : undefined;

/** A split lesson is named by the proposal that made it. */
export const splitLessonId = (patchId: string) => validId(patchId.replace(/^patch-/, ""));

const countIds = (map: ReadonlyArray<LearnMapLesson>) => {
  const uses = new Map<string, number>();
  for (const lesson of map) {
    const id = validId(lesson.id);
    if (id !== undefined) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  return uses;
};

/**
 * Decides which lesson each name of the map is. It looks at the whole map at once, because a name
 * can be free only after its lesson was found under another one. Names in `map` are unique.
 */
export const matchLessons = (
  known: ReadonlyArray<LearnLesson>,
  map: ReadonlyArray<LearnMapLesson>,
): ReadonlyArray<LearnLessonMatch> => {
  const current = new Map(
    known.filter((lesson) => !lesson.removed).map((lesson) => [lesson.slug, lesson]),
  );
  // The same map as last time means the same lessons, whatever is wrong with its ids.
  if (
    map.length === current.size &&
    map.every(({ id, slug }) => current.has(slug) && current.get(slug)?.mapId === id)
  ) {
    return map.map(({ id, slug }) => ({ slug, mapId: id, known: current.get(slug) }));
  }

  const byId = new Map(known.map((lesson) => [lesson.id, lesson]));
  const idUses = countIds(map);
  const mapNames = new Set(map.map((lesson) => lesson.slug));
  const found = new Map<string, LearnLesson>();
  const replaced = new Map<string, LearnLesson>();
  const used = new Set<LearnLesson>();
  const take = (slug: string, lesson: LearnLesson) => {
    found.set(slug, lesson);
    used.add(lesson);
  };
  const lessonOfId = (entry: LearnMapLesson) => {
    const id = validId(entry.id);
    return id === undefined ? undefined : byId.get(id);
  };
  const holderOf = (slug: string) => {
    const holder = current.get(slug);
    return holder === undefined || used.has(holder) ? undefined : holder;
  };

  for (const entry of map) {
    const lesson = lessonOfId(entry);
    if (lesson !== undefined && current.get(entry.slug) === lesson) take(entry.slug, lesson);
  }

  const renamed = () =>
    map.flatMap((entry) => {
      const lesson = lessonOfId(entry);
      return found.has(entry.slug) ||
        lesson === undefined ||
        used.has(lesson) ||
        idUses.get(lesson.id) !== 1
        ? []
        : [{ slug: entry.slug, lesson, holder: holderOf(entry.slug) }];
    });
  for (;;) {
    const candidates = renamed();
    const rename =
      candidates.find(({ holder }) => holder === undefined) ??
      // Its results came under the old name, and nobody learned under the new one yet.
      candidates.find(
        ({ holder, lesson }) => holder?.hasResults === false && !mapNames.has(lesson.slug),
      );
    if (rename === undefined) break;
    take(rename.slug, rename.lesson);
    if (rename.holder !== undefined) {
      replaced.set(rename.slug, rename.holder);
      used.add(rename.holder);
    }
  }

  for (const { slug } of map) {
    const holder = holderOf(slug);
    if (!found.has(slug) && holder !== undefined) take(slug, holder);
  }

  const comesBack = ({ id, slug }: LearnMapLesson) => {
    if (found.has(slug) || (validId(id) !== undefined && lessonOfId({ id, slug }) === undefined)) {
      return undefined;
    }
    const owners = known.filter((lesson) => lesson.names.includes(slug));
    return owners.length === 1 && !used.has(owners[0]!) ? owners[0] : undefined;
  };
  // A lesson with two of its names in the map comes back under the one it had last.
  for (const isLastName of [true, false]) {
    for (const entry of map) {
      const lesson = comesBack(entry);
      if (lesson !== undefined && (lesson.slug === entry.slug) === isLastName) {
        take(entry.slug, lesson);
      }
    }
  }

  const newIds = new Set<string>();
  return map.map((entry) => {
    const { id: mapId, slug } = entry;
    const lesson = found.get(slug);
    if (lesson !== undefined) return { slug, mapId, known: lesson, replaces: replaced.get(slug) };
    const id = validId(mapId);
    if (id === undefined || byId.has(id) || newIds.has(id)) return { slug, mapId };
    newIds.add(id);
    return { slug, mapId, newId: id };
  });
};

/**
 * The lesson an older text means by `slug`: the one that has this name now, or else the only one
 * that ever had it.
 */
export const findLessonByName = (lessons: ReadonlyArray<LearnLesson>, slug: string) => {
  const current = lessons.find((lesson) => !lesson.removed && lesson.slug === slug);
  if (current !== undefined) return current;
  const owners = lessons.filter((lesson) => lesson.names.includes(slug));
  return owners.length === 1 ? owners[0] : undefined;
};

/** What a tutor should put right in the ids of `course/tree.json`. */
export const checkLessonIds = (
  known: ReadonlyArray<LearnLesson>,
  map: ReadonlyArray<LearnMapLesson>,
): {
  readonly errors: ReadonlyArray<LearnCourseCompileIssue>;
  readonly warnings: ReadonlyArray<LearnCourseCompileIssue>;
} => {
  const matches = matchLessons(known, map);
  const idUses = countIds(map);
  const byId = new Map(known.map((lesson) => [lesson.id, lesson]));
  const errors = matches.flatMap(({ known: lesson, mapId, slug }): LearnCourseCompileIssue[] => {
    if (mapId === undefined) return [];
    const id = validId(mapId);
    const issue = (code: string, problem: string) => [
      {
        code,
        nodeSlug: slug,
        message: `${problem} Remove the "id" from "${slug}": Heurel gives every lesson its own.`,
      },
    ];
    if (id === undefined) return issue("invalid_lesson_id", `"${slug}" has an id that is not one.`);
    if (lesson?.id === id) return [];
    const owner = byId.get(id);
    if (owner !== undefined) {
      return issue("wrong_lesson_id", `"${slug}" has the id of the lesson "${owner.slug}".`);
    }
    if ((idUses.get(id) ?? 0) > 1) {
      // Without a lesson of its own yet, the first one with the id keeps it.
      return matches.find((match) => match.newId === id)?.slug === slug
        ? []
        : issue("duplicate_lesson_id", `"${slug}" has the same id as another lesson.`);
    }
    return lesson === undefined
      ? []
      : issue("wrong_lesson_id", `"${slug}" has an id that Heurel did not give it.`);
  });

  const kept = new Set(matches.map((match) => match.known));
  const warnings = known.flatMap((lesson): LearnCourseCompileIssue[] => {
    if (kept.has(lesson) || !lesson.hasResults || idUses.has(lesson.id)) return [];
    // Only a lesson that came when this one went can be it under a new name.
    const candidates = matches.filter(({ known: match }) =>
      match === undefined
        ? !lesson.removed
        : !match.hasResults && match.addedRev === lesson.removedRev,
    );
    if (candidates.length === 0) return [];
    const names = candidates.slice(0, 5).map(({ slug }) => `"${slug}"`);
    return [
      {
        code: "lesson_with_results_missing",
        message:
          `The lesson "${lesson.slug}" has results and is not in course/tree.json. ` +
          `Renamed, maybe to ${names.join(", ")}? Then give it back this ID: "id": "${lesson.id}". ` +
          "Removed on purpose? Then change nothing; its results are kept.",
      },
    ];
  });
  return { errors, warnings };
};
