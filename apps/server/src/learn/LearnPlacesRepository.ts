import {
  LEARN_LAND_COLORS,
  type LearnIslandLesson,
  type LearnLandPlace,
  keepsLearnIsland,
  layoutLearnIsland,
  nextLearnLandPlace,
  turnLearnIsland,
} from "@heurel/shared/learnIsland";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { LearnStorageError } from "./LearnErrors.ts";

/** Lesson places are kept in hundredths of a map unit, which no eye can tell from the exact one. */
const UNIT = 100;

const SavedLesson = Schema.Struct({
  slug: Schema.String,
  /** Finds the lesson after a rename. */
  lessonId: Schema.optionalKey(Schema.String),
  x: Schema.Int,
  y: Schema.Int,
});
type SavedLesson = typeof SavedLesson.Type;

const LearnPlace = Schema.Struct({
  /** A course's `courseUid`, or the id of a draft whose course is not ready. */
  key: Schema.String,
  x: Schema.Finite,
  y: Schema.Finite,
  color: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: LEARN_LAND_COLORS - 1 })),
  lessons: Schema.optionalKey(Schema.Array(SavedLesson)),
});
export type LearnPlace = typeof LearnPlace.Type;

const LearnPlacesJson = Schema.fromJsonString(
  Schema.Struct({ version: Schema.Literal(1), places: Schema.Array(LearnPlace) }),
);
const decodePlaces = Schema.decodeUnknownEffect(LearnPlacesJson);
const encodePlaces = Schema.encodeEffect(LearnPlacesJson);

export interface LearnPlaceOwner {
  readonly key: string;
  /** The draft that held the place while this course was written. */
  readonly formerKey?: string | undefined;
}

/**
 * Gives every owner one place. A place that someone has never changes; it only goes over from a
 * draft to its course. `inUse` frees all others, and is left out when the list may be incomplete.
 */
export function settleLearnPlaces(
  places: ReadonlyArray<LearnPlace>,
  /** The oldest first. */
  owners: ReadonlyArray<LearnPlaceOwner>,
  inUse?: ReadonlySet<string>,
): ReadonlyArray<LearnPlace> {
  const byKey = new Map(places.map((place) => [place.key, place]));
  let changed = false;
  for (const { formerKey, key } of owners) {
    const former = formerKey === undefined ? undefined : byKey.get(formerKey);
    if (former === undefined) continue;
    byKey.delete(former.key);
    if (!byKey.has(key)) byKey.set(key, { ...former, key });
    changed = true;
  }
  for (const key of byKey.keys()) {
    if (inUse === undefined || inUse.has(key)) continue;
    byKey.delete(key);
    changed = true;
  }
  for (const { key } of owners) {
    if (byKey.has(key)) continue;
    byKey.set(key, { key, ...nextLearnLandPlace([...byKey.values()]) });
    changed = true;
  }
  return changed ? [...byKey.values()] : places;
}

export interface LearnPlacedLesson extends LearnIslandLesson {
  readonly lessonId?: string | undefined;
}

const isSameList = (saved: ReadonlyArray<SavedLesson>, lessons: ReadonlyArray<LearnPlacedLesson>) =>
  saved.length === lessons.length &&
  saved.every(
    ({ lessonId, slug }, index) =>
      slug === lessons[index]!.id && lessonId === lessons[index]!.lessonId,
  );

/** Lessons that were there stay where they are, also under a new name. */
const placeLessons = (
  saved: ReadonlyArray<SavedLesson>,
  lessons: ReadonlyArray<LearnPlacedLesson>,
  links: Parameters<typeof layoutLearnIsland>[1],
  turn: number,
): ReadonlyArray<SavedLesson> => {
  const bySlug = new Map(saved.map((lesson) => [lesson.slug, lesson]));
  const byId = new Map(
    saved.flatMap((lesson) => (lesson.lessonId === undefined ? [] : [[lesson.lessonId, lesson]])),
  );
  const previous = new Map(
    lessons.flatMap(({ id, lessonId }) => {
      const before = (lessonId === undefined ? undefined : byId.get(lessonId)) ?? bySlug.get(id);
      return before === undefined ? [] : [[id, { x: before.x / UNIT, y: before.y / UNIT }]];
    }),
  );
  const laidOut = layoutLearnIsland(lessons, links, previous);
  const points = keepsLearnIsland(lessons, previous) ? laidOut : turnLearnIsland(laidOut, turn);
  return lessons.map(({ id, lessonId }) => {
    const { x, y } = points.get(id)!;
    return {
      slug: id,
      ...(lessonId === undefined ? {} : { lessonId }),
      x: Math.round(x * UNIT),
      y: Math.round(y * UNIT),
    };
  });
};

/**
 * `<stateDir>/learn-state/places.json`: where each island stands on the map of all courses, and
 * where its lessons stand on it. One writer at a time; reads come from memory. Until the next start
 * a place that could not be written is only in memory, so a full disk never costs the map.
 */
export class LearnPlacesRepository extends Context.Service<
  LearnPlacesRepository,
  {
    readonly settle: (
      owners: ReadonlyArray<LearnPlaceOwner>,
      inUse?: ReadonlySet<string>,
    ) => Effect.Effect<ReadonlyMap<string, LearnPlace>>;
    /** For owners with a place. Only what has another lesson list than before is laid out. */
    readonly settleLessons: (
      islands: ReadonlyArray<{
        readonly key: string;
        readonly lessons: ReadonlyArray<LearnPlacedLesson>;
        readonly links: Parameters<typeof layoutLearnIsland>[1];
      }>,
    ) => Effect.Effect<ReadonlyMap<string, LearnPlace>>;
    /** Where the next course will stand. */
    readonly next: Effect.Effect<LearnLandPlace>;
  }
>()("heurel/learn/LearnPlacesRepository") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(config.stateDir, "learn-state", "places.json");

  const setAsideCorrupt = Effect.fnUntraced(function* (cause: unknown) {
    const stamp = (yield* DateTime.now).epochMilliseconds;
    const backup = path.join(path.dirname(filePath), `places.corrupt.${stamp}.json`);
    yield* Effect.logError("The Learn map's places are unreadable and were set aside.", {
      path: filePath,
      backup,
      cause,
    });
    yield* fileSystem.rename(filePath, backup).pipe(
      Effect.catch((renameCause) =>
        Effect.logWarning("Could not set the unreadable Learn places aside.", {
          path: filePath,
          cause: renameCause,
        }),
      ),
    );
    return [];
  });

  const initial = yield* fileSystem.readFileString(filePath).pipe(
    Effect.flatMap(decodePlaces),
    Effect.map(({ places }): ReadonlyArray<LearnPlace> => places),
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeed([])
          : Effect.fail(new LearnStorageError({ operation: "read", path: filePath, cause })),
      SchemaError: setAsideCorrupt,
    }),
  );
  const places = yield* Ref.make(initial);
  const writes = yield* Semaphore.make(1);

  const modify = (
    change: (current: ReadonlyArray<LearnPlace>) => Effect.Effect<ReadonlyArray<LearnPlace>>,
  ) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* Ref.get(places);
        const next = yield* change(current);
        if (next !== current) {
          yield* Ref.set(places, next);
          yield* encodePlaces({ version: 1, places: next }).pipe(
            Effect.flatMap((contents) => writeFileStringAtomically({ filePath, contents })),
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.provideService(Path.Path, path),
            Effect.catch((cause) =>
              Effect.logWarning("Could not save the Learn map's places.", {
                path: filePath,
                cause,
              }),
            ),
          );
        }
        return new Map(next.map((place) => [place.key, place]));
      }),
    );

  const settle: LearnPlacesRepository["Service"]["settle"] = Effect.fn(
    "LearnPlacesRepository.settle",
  )(function* (owners, inUse) {
    return yield* modify((current) => Effect.sync(() => settleLearnPlaces(current, owners, inUse)));
  });

  const settleLessons: LearnPlacesRepository["Service"]["settleLessons"] = Effect.fn(
    "LearnPlacesRepository.settleLessons",
  )(function* (islands) {
    return yield* modify((current) =>
      Effect.gen(function* () {
        const byKey = new Map(current.map((place) => [place.key, place]));
        let changed = false;
        const turns = new Map(current.map(({ key }, index) => [key, index]));
        for (const { key, lessons, links } of islands) {
          const place = byKey.get(key);
          if (place === undefined || isSameList(place.lessons ?? [], lessons)) continue;
          byKey.set(key, {
            ...place,
            lessons: placeLessons(place.lessons ?? [], lessons, links, turns.get(key)!),
          });
          changed = true;
          // A layout takes milliseconds, and the same thread answers the chats.
          yield* Effect.yieldNow;
        }
        return changed ? [...byKey.values()] : current;
      }),
    );
  });

  return LearnPlacesRepository.of({
    settle,
    settleLessons,
    next: Effect.map(Ref.get(places), nextLearnLandPlace),
  });
});

export const layer = Layer.effect(LearnPlacesRepository, make);
