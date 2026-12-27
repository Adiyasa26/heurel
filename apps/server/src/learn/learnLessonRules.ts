import type { LearnCourseCompileIssue } from "@heurel/contracts/learn";

/** A lesson entry from the course map, including accepted split lessons. */
export interface LearnMapLesson {
  readonly slug: string;
  /** Raw ID from the map, so it may be missing, invalid, or duplicated. */
  readonly id?: string | undefined;
}

/** A lesson stored in `progress.sqlite`. */
export interface LearnLesson {
  readonly id: string;
  /** Current slug, or last slug if removed. */
  readonly slug: string;
  readonly removed: boolean;
  /** Save revisions (`rev`) that added this lesson and marked it removed. */
  readonly addedRev: number;
  readonly removedRev?: number | undefined;
  /** Every slug this lesson ever had. */
  readonly names: ReadonlyArray<string>;
  /** Raw map ID seen on the last sync, right or wrong. */
  readonly mapId?: string | undefined;
  readonly hasResults: boolean;
}

export interface LearnLessonMatch {
  readonly slug: string;
  readonly mapId?: string | undefined;
  /** Matched stored lesson, or undefined for a new lesson. */
  readonly known?: LearnLesson | undefined;
  /** Valid unused ID from the map to assign to a new lesson. */
  readonly newId?: string | undefined;
  /** Unstudied placeholder lesson at this slug that the real lesson replaces. */
  readonly replaces?: LearnLesson | undefined;
}

const UUID_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const normalizeUuid = (id: string | undefined) =>
  id !== undefined && UUID_PATTERN.test(id) ? id.toLowerCase() : undefined;

/** Derives a split lesson's ID from the `patch-<uuid>` proposal that created it. */
export const splitLessonId = (patchId: string) => normalizeUuid(patchId.replace(/^patch-/, ""));

const countIdUses = (map: ReadonlyArray<LearnMapLesson>) => {
  const uses = new Map<string, number>();
  for (const lesson of map) {
    const id = normalizeUuid(lesson.id);
    if (id !== undefined) uses.set(id, (uses.get(id) ?? 0) + 1);
  }
  return uses;
};

/**
 * Matches every entry in `map` against `known` lessons. Evaluates the whole map at once because a
 * slug may only become free after its prior lesson moves elsewhere. Slugs in `map` are unique.
 */
export const matchLessons = (
  known: ReadonlyArray<LearnLesson>,
  map: ReadonlyArray<LearnMapLesson>,
): ReadonlyArray<LearnLessonMatch> => {
  const currentBySlug = new Map(
    known.filter((lesson) => !lesson.removed).map((lesson) => [lesson.slug, lesson]),
  );

  // 0. Unchanged slugs and map IDs always keep the same matches.
  if (
    map.length === currentBySlug.size &&
    map.every(({ id, slug }) => currentBySlug.has(slug) && currentBySlug.get(slug)?.mapId === id)
  ) {
    return map.map(({ id, slug }) => ({ slug, mapId: id, known: currentBySlug.get(slug) }));
  }

  const byId = new Map(known.map((lesson) => [lesson.id, lesson]));
  const idUses = countIdUses(map);
  const mapSlugs = new Set(map.map((lesson) => lesson.slug));
  const matchedBySlug = new Map<string, LearnLesson>();
  const replacedBySlug = new Map<string, LearnLesson>();
  const claimed = new Set<LearnLesson>();

  const claim = (slug: string, lesson: LearnLesson) => {
    matchedBySlug.set(slug, lesson);
    claimed.add(lesson);
  };
  const lessonOfId = (entry: LearnMapLesson) => {
    const id = normalizeUuid(entry.id);
    return id === undefined ? undefined : byId.get(id);
  };
  const unclaimedHolderOf = (slug: string) => {
    const holder = currentBySlug.get(slug);
    return holder === undefined || claimed.has(holder) ? undefined : holder;
  };

  // 1. Exact match: ID and current slug agree.
  for (const entry of map) {
    const lesson = lessonOfId(entry);
    if (lesson !== undefined && currentBySlug.get(entry.slug) === lesson) {
      claim(entry.slug, lesson);
    }
  }

  // With the old name still in the map, IDs that moved by one look the same as a rename.
  const hasLeftOldName = (lesson: LearnLesson, slug: string) =>
    lesson.slug === slug || !mapSlugs.has(lesson.slug);
  const isPlaceholder = (lesson: LearnLesson) => !lesson.hasResults && !idUses.has(lesson.id);

  // 2. Rename by unique ID, repeated until no more slugs free up.
  const findRenameCandidates = () =>
    map.flatMap((entry) => {
      const lesson = lessonOfId(entry);
      return matchedBySlug.has(entry.slug) ||
        lesson === undefined ||
        claimed.has(lesson) ||
        idUses.get(lesson.id) !== 1
        ? []
        : [{ slug: entry.slug, lesson, holder: unclaimedHolderOf(entry.slug) }];
    });
  for (;;) {
    const candidates = findRenameCandidates();
    const nextRename =
      candidates.find(({ holder }) => holder === undefined) ??
      candidates.find(
        ({ holder, lesson, slug }) =>
          holder !== undefined && isPlaceholder(holder) && hasLeftOldName(lesson, slug),
      );
    if (nextRename === undefined) break;
    claim(nextRename.slug, nextRename.lesson);
    if (nextRename.holder !== undefined) {
      replacedBySlug.set(nextRename.slug, nextRename.holder);
      claimed.add(nextRename.holder);
    }
  }

  // 3. Current lesson at the same slug, ignoring a bad or missing ID.
  for (const { slug } of map) {
    const holder = unclaimedHolderOf(slug);
    if (!matchedBySlug.has(slug) && holder !== undefined) claim(slug, holder);
  }

  // 4. Returning lesson whose slug belonged to only one lesson ever (preferring its last slug).
  const findReturningLesson = ({ id, slug }: LearnMapLesson) => {
    const hasUnknownValidId =
      normalizeUuid(id) !== undefined && lessonOfId({ id, slug }) === undefined;
    if (matchedBySlug.has(slug) || hasUnknownValidId) return undefined;
    const owners = known.filter((lesson) => lesson.names.includes(slug));
    return owners.length === 1 && !claimed.has(owners[0]!) ? owners[0] : undefined;
  };
  for (const preferLastSlug of [true, false]) {
    for (const entry of map) {
      const lesson = findReturningLesson(entry);
      if (lesson !== undefined && (lesson.slug === entry.slug) === preferLastSlug) {
        claim(entry.slug, lesson);
      }
    }
  }

  // 5. Remaining entries are new lessons; keep a valid unused ID from the map.
  const assignedNewIds = new Set<string>();
  return map.map(({ id: mapId, slug }) => {
    const lesson = matchedBySlug.get(slug);
    if (lesson !== undefined) {
      return { slug, mapId, known: lesson, replaces: replacedBySlug.get(slug) };
    }
    const id = normalizeUuid(mapId);
    if (id === undefined || byId.has(id) || assignedNewIds.has(id)) return { slug, mapId };
    assignedNewIds.add(id);
    return { slug, mapId, newId: id };
  });
};

/** The lessons as a save with `map` would leave them. A lesson that is new there has no ID yet. */
export const followMap = (
  known: ReadonlyArray<LearnLesson>,
  map: ReadonlyArray<LearnMapLesson>,
): ReadonlyArray<LearnLesson> => {
  const matches = matchLessons(known, map);
  const matched = new Set(matches.map((match) => match.known));
  const replaced = new Set(matches.map((match) => match.replaces));
  return [
    ...matches.map(({ known: lesson, slug }) =>
      lesson === undefined
        ? { id: "", slug, removed: false, addedRev: 0, names: [slug], hasResults: false }
        : { ...lesson, slug, removed: false },
    ),
    ...known
      .filter((lesson) => !matched.has(lesson) && !replaced.has(lesson))
      .map((lesson) => ({ ...lesson, removed: true })),
  ];
};

/** Resolves a historical slug to its current lesson, or else the only lesson that ever had it. */
export const findLessonByName = (lessons: ReadonlyArray<LearnLesson>, slug: string) => {
  const current = lessons.find((lesson) => !lesson.removed && lesson.slug === slug);
  if (current !== undefined) return current;
  const owners = lessons.filter((lesson) => lesson.names.includes(slug));
  return owners.length === 1 ? owners[0] : undefined;
};

const makeIdIssue = (slug: string, code: string, problem: string): LearnCourseCompileIssue => ({
  code,
  nodeSlug: slug,
  message: `${problem} Remove the "id" from "${slug}": Heurel gives every lesson its own.`,
});

/** An ID that belongs to another lesson: a rename that Heurel cannot follow, or a mistake. */
const makeWrongOwnerIssue = (
  { known, slug }: LearnLessonMatch,
  owner: LearnLesson,
  canBeRename: boolean,
  isOldNameInMap: boolean,
): LearnCourseCompileIssue => {
  const problem = `"${slug}" has the id of the lesson "${owner.slug}".`;
  const advice = !canBeRename
    ? ""
    : known?.hasResults === true
      ? ` Renamed "${owner.slug}"? Then keep the id and use another name, because "${slug}" is a lesson with results. Not renamed?`
      : isOldNameInMap
        ? ` Renamed "${owner.slug}" to "${slug}"? Then keep the id and give the lesson that is called "${owner.slug}" now another name. Not renamed?`
        : "";
  return makeIdIssue(slug, "wrong_lesson_id", `${problem}${advice}`);
};

/**
 * Reports ID problems and likely unlinked renames in `course/tree.json`. All that changed after
 * `runStartRev` counts as one change: a save can fall between the two halves of a tutor's rename.
 */
export const checkLessonIds = (
  known: ReadonlyArray<LearnLesson>,
  map: ReadonlyArray<LearnMapLesson>,
  runStartRev = Number.POSITIVE_INFINITY,
): {
  readonly errors: ReadonlyArray<LearnCourseCompileIssue>;
  readonly warnings: ReadonlyArray<LearnCourseCompileIssue>;
} => {
  const matches = matchLessons(known, map);
  const idUses = countIdUses(map);
  const mapSlugs = new Set(map.map((lesson) => lesson.slug));
  const byId = new Map(known.map((lesson) => [lesson.id, lesson]));

  const errors = matches.flatMap((match): LearnCourseCompileIssue[] => {
    const { known: lesson, mapId, slug } = match;
    if (mapId === undefined) return [];
    const id = normalizeUuid(mapId);
    if (id === undefined) {
      return [makeIdIssue(slug, "invalid_lesson_id", `"${slug}" has an id that is not one.`)];
    }
    if (lesson?.id === id) return [];
    const owner = byId.get(id);
    if (owner !== undefined) {
      return [makeWrongOwnerIssue(match, owner, idUses.get(id) === 1, mapSlugs.has(owner.slug))];
    }
    if ((idUses.get(id) ?? 0) > 1) {
      // Without a stored lesson yet, the first entry with this ID keeps it.
      return match.newId === id
        ? []
        : [
            makeIdIssue(
              slug,
              "duplicate_lesson_id",
              `"${slug}" has the same id as another lesson.`,
            ),
          ];
    }
    return lesson === undefined
      ? []
      : [makeIdIssue(slug, "wrong_lesson_id", `"${slug}" has an id that Heurel did not give it.`)];
  });

  const NOT_SAVED_YET = Number.POSITIVE_INFINITY;
  const changedTogether = (added = NOT_SAVED_YET, removed = NOT_SAVED_YET) =>
    added === removed || Math.min(added, removed) > runStartRev;
  const matchedLessons = new Set(matches.map((match) => match.known));
  const warnings = known.flatMap((lesson): LearnCourseCompileIssue[] => {
    if (matchedLessons.has(lesson) || !lesson.hasResults || idUses.has(lesson.id)) return [];
    const unstudied = matches.filter((match) => match.known?.hasResults !== true);
    if (unstudied.some(({ slug }) => slug === lesson.slug)) {
      return [
        {
          code: "lesson_with_results_missing",
          nodeSlug: lesson.slug,
          message:
            `"${lesson.slug}" is a new lesson, and an earlier lesson with this name has results. ` +
            `The same lesson? Then give it back this ID: "id": "${lesson.id}". ` +
            "Another one? Then change nothing; the earlier results are kept.",
        },
      ];
    }
    const candidates = unstudied.filter((match) =>
      changedTogether(match.known?.addedRev, lesson.removedRev),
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
