import type { ThreadId } from "@heurel/contracts/baseSchemas";
import { LearnDraft, type LearnDraftStreamEvent } from "@heurel/contracts/learn";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import * as KeyedLock from "@heurel/shared/KeyedLock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { LearnStorageError } from "./LearnErrors.ts";

type LearnDraftChange = Exclude<LearnDraftStreamEvent, { readonly _tag: "Snapshot" }>;

const LearnDraftJson = Schema.fromJsonString(LearnDraft);
export const decodeDraft = Schema.decodeUnknownEffect(LearnDraftJson);
const encodeDraft = Schema.encodeEffect(LearnDraftJson);

// Draft ids are lowercase UUIDs, minted here or by a wizard client; nothing else names a file here.
const DRAFT_ID = /^[a-z0-9-]{1,64}$/;
const DRAFT_SUFFIX = ".json";

/**
 * One JSON file per draft under `<stateDir>/learn-state/drafts/`, held in memory after start.
 * Writers serialize per key with `withLock`; `put` and `remove` publish to `stream`.
 */
export class LearnDraftRepository extends Context.Service<
  LearnDraftRepository,
  {
    readonly list: Effect.Effect<ReadonlyArray<LearnDraft>>;
    readonly get: (draftId: string) => Effect.Effect<LearnDraft | undefined>;
    readonly findByPlanningThread: (threadId: ThreadId) => Effect.Effect<LearnDraft | undefined>;
    readonly put: (draft: LearnDraft) => Effect.Effect<LearnDraft, LearnStorageError>;
    readonly remove: (draftId: string) => Effect.Effect<void, LearnStorageError>;
    /** Runs `effect` holding the lock for `key`; callers use a draft id or a planning thread id. */
    readonly withLock: (
      key: string,
    ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    /** Every draft first, then each change. */
    readonly stream: Stream.Stream<LearnDraftStreamEvent>;
  }
>()("heurel/learn/LearnDraftRepository") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = path.join(config.stateDir, "learn-state", "drafts");
  const fileFor = (draftId: string) =>
    DRAFT_ID.test(draftId)
      ? Effect.succeed(path.join(directory, `${draftId}${DRAFT_SUFFIX}`))
      : Effect.fail(
          new LearnStorageError({
            operation: "write",
            path: directory,
            cause: new Error("Draft id is not a safe file name."),
          }),
        );

  const names = yield* fileSystem.readDirectory(directory).pipe(
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeed<ReadonlyArray<string>>([])
          : Effect.fail(new LearnStorageError({ operation: "read", path: directory, cause })),
    }),
  );
  const loaded = yield* Effect.forEach(
    names.filter(
      (name) => name.endsWith(DRAFT_SUFFIX) && DRAFT_ID.test(name.slice(0, -DRAFT_SUFFIX.length)),
    ),
    (name) => {
      const filePath = path.join(directory, name);
      return fileSystem.readFileString(filePath).pipe(
        Effect.flatMap(decodeDraft),
        Effect.flatMap((draft) =>
          // A file renamed by hand would otherwise be written back under a second name.
          draft.id === name.slice(0, -DRAFT_SUFFIX.length)
            ? Effect.succeed<LearnDraft | undefined>(draft)
            : Effect.logWarning("Skipping a Learn draft whose id does not match its file.", {
                path: filePath,
                draftId: draft.id,
              }).pipe(Effect.as(undefined)),
        ),
        // One unreadable draft must not hide the others; its file stays for inspection.
        Effect.catchTags({
          PlatformError: (cause) =>
            Effect.logWarning("Skipping unreadable Learn draft.", { path: filePath, cause }).pipe(
              Effect.as(undefined),
            ),
          SchemaError: (cause) =>
            Effect.logWarning("Skipping invalid Learn draft.", { path: filePath, cause }).pipe(
              Effect.as(undefined),
            ),
        }),
      );
    },
    { concurrency: 8 },
  );
  const drafts = yield* Ref.make(
    new Map(
      loaded
        .filter((draft): draft is LearnDraft => draft !== undefined)
        .map((draft) => [draft.id, draft] as const),
    ),
  );
  const changes = yield* PubSub.unbounded<LearnDraftChange>();
  const locks = yield* KeyedLock.make<string>();

  const withLock: LearnDraftRepository["Service"]["withLock"] = (key) => (effect) =>
    locks.withLock(key, effect);

  const list = Ref.get(drafts).pipe(
    Effect.map((current) =>
      [...current.values()].toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    ),
  );

  const get: LearnDraftRepository["Service"]["get"] = (draftId) =>
    Ref.get(drafts).pipe(Effect.map((current) => current.get(draftId)));

  const findByPlanningThread: LearnDraftRepository["Service"]["findByPlanningThread"] = (
    threadId,
  ) =>
    Ref.get(drafts).pipe(
      Effect.map((current) =>
        [...current.values()].find((draft) => draft.planningThreadId === threadId),
      ),
    );

  const put: LearnDraftRepository["Service"]["put"] = Effect.fn("LearnDraftRepository.put")(
    function* (draft) {
      const filePath = yield* fileFor(draft.id);
      const toError = (cause: unknown) =>
        new LearnStorageError({ operation: "write", path: filePath, cause });
      const text = yield* encodeDraft(draft).pipe(Effect.mapError(toError));
      yield* fileSystem
        .makeDirectory(directory, { recursive: true })
        .pipe(Effect.mapError(toError));
      yield* writeFileStringAtomically({ filePath, contents: text }).pipe(
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.mapError(toError),
      );
      yield* Ref.update(drafts, (current) => new Map(current).set(draft.id, draft));
      yield* PubSub.publish(changes, { _tag: "Upsert", draft });
      return draft;
    },
  );

  const remove: LearnDraftRepository["Service"]["remove"] = Effect.fn(
    "LearnDraftRepository.remove",
  )(function* (draftId) {
    const filePath = yield* fileFor(draftId);
    yield* fileSystem
      .remove(filePath, { force: true })
      .pipe(
        Effect.mapError(
          (cause) => new LearnStorageError({ operation: "write", path: filePath, cause }),
        ),
      );
    yield* Ref.update(drafts, (current) => {
      const next = new Map(current);
      next.delete(draftId);
      return next;
    });
    yield* PubSub.publish(changes, { _tag: "Removed", draftId });
  });

  const stream: LearnDraftRepository["Service"]["stream"] = Stream.unwrap(
    Effect.gen(function* () {
      // Subscribe before reading so no change is lost; a repeated Upsert is harmless.
      const subscription = yield* PubSub.subscribe(changes);
      const snapshot: LearnDraftStreamEvent = { _tag: "Snapshot", drafts: yield* list };
      return Stream.concat(Stream.make(snapshot), Stream.fromSubscription(subscription));
    }),
  ).pipe(Stream.scoped);

  return LearnDraftRepository.of({
    list,
    get,
    findByPlanningThread,
    put,
    remove,
    withLock,
    stream,
  });
});

export const layer = Layer.effect(LearnDraftRepository, make);
