import {
  type LearnShelf,
  LearnShelfKey,
  type LearnUpdateShelfInput,
} from "@heurel/contracts/learn";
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

const MAX_SHELF_KEYS = 2_000;

const LearnShelfFile = Schema.Struct({
  version: Schema.Literal(1),
  pinned: Schema.Array(LearnShelfKey),
  order: Schema.Array(LearnShelfKey),
});
const LearnShelfJson = Schema.fromJsonString(LearnShelfFile);
export const decodeShelf = Schema.decodeUnknownEffect(LearnShelfJson);
const encodeShelf = Schema.encodeEffect(LearnShelfJson);

const EMPTY_SHELF: LearnShelf = { pinned: [], order: [] };

const dedupeBounded = (keys: ReadonlyArray<LearnShelfKey>): ReadonlyArray<LearnShelfKey> => {
  const seen = new Set<LearnShelfKey>();
  const kept: Array<LearnShelfKey> = [];
  for (const key of keys) {
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(key);
    if (kept.length >= MAX_SHELF_KEYS) break;
  }
  return kept;
};

const sameKeys = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

const sameShelf = (a: LearnShelf, b: LearnShelf) =>
  sameKeys(a.pinned, b.pinned) && sameKeys(a.order, b.order);

/**
 * `<stateDir>/learn-state/shelf.json`, holding pinned items and cross-section library ordering.
 * One writer at a time; reads come from memory.
 */
export class LearnShelfRepository extends Context.Service<
  LearnShelfRepository,
  {
    readonly get: Effect.Effect<LearnShelf>;
    readonly update: (input: LearnUpdateShelfInput) => Effect.Effect<LearnShelf, LearnStorageError>;
    readonly removeKey: (key: LearnShelfKey) => Effect.Effect<void, LearnStorageError>;
    /** Transfers a key's pin and order slot to `toKey` (e.g. when a draft becomes a ready course). */
    readonly replaceKey: (
      fromKey: LearnShelfKey,
      toKey: LearnShelfKey,
    ) => Effect.Effect<void, LearnStorageError>;
  }
>()("heurel/learn/LearnShelfRepository") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(config.stateDir, "learn-state", "shelf.json");

  const setAsideCorrupt = Effect.fnUntraced(function* (cause: unknown) {
    const stamp = (yield* DateTime.now).epochMilliseconds;
    const backup = path.join(path.dirname(filePath), `shelf.corrupt.${stamp}.json`);
    yield* Effect.logError("Learn shelf is unreadable; starting from an empty shelf.", {
      path: filePath,
      backup,
      cause,
    });
    yield* fileSystem.rename(filePath, backup).pipe(
      Effect.catch((renameCause) =>
        Effect.logWarning("Could not set the unreadable Learn shelf aside.", {
          path: filePath,
          cause: renameCause,
        }),
      ),
    );
    return EMPTY_SHELF;
  });

  const initial = yield* fileSystem.readFileString(filePath).pipe(
    Effect.flatMap(decodeShelf),
    Effect.map((file): LearnShelf => ({
      pinned: dedupeBounded(file.pinned),
      order: dedupeBounded(file.order),
    })),
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeed(EMPTY_SHELF)
          : Effect.fail(new LearnStorageError({ operation: "read", path: filePath, cause })),
      SchemaError: setAsideCorrupt,
    }),
  );
  const shelf = yield* Ref.make(initial);
  const writes = yield* Semaphore.make(1);

  const persist = Effect.fn("LearnShelfRepository.persist")(function* (next: LearnShelf) {
    const toError = (cause: unknown) =>
      new LearnStorageError({ operation: "write", path: filePath, cause });
    const text = yield* encodeShelf({
      version: 1,
      pinned: next.pinned,
      order: next.order,
    }).pipe(Effect.mapError(toError));
    yield* fileSystem
      .makeDirectory(path.dirname(filePath), { recursive: true })
      .pipe(Effect.mapError(toError));
    yield* writeFileStringAtomically({ filePath, contents: text }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(toError),
    );
  });

  const modify = (transform: (current: LearnShelf) => LearnShelf) =>
    writes.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* Ref.get(shelf);
        const next = transform(current);
        if (sameShelf(current, next)) return current;
        yield* persist(next);
        yield* Ref.set(shelf, next);
        return next;
      }),
    );

  const update: LearnShelfRepository["Service"]["update"] = Effect.fn(
    "LearnShelfRepository.update",
  )(function* (input) {
    return yield* modify((current) => {
      if (input._tag === "Pin") {
        if (input.pinned) {
          if (current.pinned.includes(input.key)) return current;
          return {
            pinned: dedupeBounded([input.key, ...current.pinned]),
            order: current.order,
          };
        }
        if (!current.pinned.includes(input.key)) return current;
        return {
          pinned: current.pinned.filter((key) => key !== input.key),
          order: current.order,
        };
      }
      const uniqueKeys = dedupeBounded(input.keys);
      const moved = new Set(uniqueKeys);
      const nextOrder = dedupeBounded([
        ...uniqueKeys,
        ...current.order.filter((key) => !moved.has(key)),
      ]);
      return { pinned: current.pinned, order: nextOrder };
    });
  });

  const removeKey: LearnShelfRepository["Service"]["removeKey"] = Effect.fn(
    "LearnShelfRepository.removeKey",
  )(function* (key) {
    yield* modify((current) => {
      if (!current.pinned.includes(key) && !current.order.includes(key)) return current;
      return {
        pinned: current.pinned.filter((candidate) => candidate !== key),
        order: current.order.filter((candidate) => candidate !== key),
      };
    });
  });

  const replaceKey: LearnShelfRepository["Service"]["replaceKey"] = Effect.fn(
    "LearnShelfRepository.replaceKey",
  )(function* (fromKey, toKey) {
    if (fromKey === toKey) return;
    yield* modify((current) => {
      const inPinned = current.pinned.includes(fromKey);
      const inOrder = current.order.includes(fromKey);
      if (!inPinned && !inOrder) return current;
      return {
        pinned: inPinned
          ? dedupeBounded(current.pinned.map((key) => (key === fromKey ? toKey : key)))
          : current.pinned,
        order: inOrder
          ? dedupeBounded(current.order.map((key) => (key === fromKey ? toKey : key)))
          : current.order,
      };
    });
  });

  return LearnShelfRepository.of({ get: Ref.get(shelf), update, removeKey, replaceKey });
});

export const layer = Layer.effect(LearnShelfRepository, make);
