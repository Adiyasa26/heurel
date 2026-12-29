import { LearnLearnerProfile, type LearnUpdateProfileInput } from "@heurel/contracts/learn";
import { writeFileStringAtomically } from "@heurel/shared/atomicWrite";
import { formatLearnProfileForPrompt } from "@heurel/shared/learnProfile";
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
import { LearnInvalidRequestError, LearnStorageError } from "./LearnErrors.ts";
import { hasLikelySecret } from "./learnSecrets.ts";

const LearnProfileJson = Schema.fromJsonString(LearnLearnerProfile);
const decodeProfile = Schema.decodeUnknownEffect(LearnProfileJson);
const encodeProfile = Schema.encodeEffect(LearnProfileJson);

const EMPTY_PROFILE: LearnLearnerProfile = {
  version: 1,
  updatedAt: "1970-01-01T00:00:00.000Z",
  background: "",
  learningStyle: "",
  goals: "",
  includeInAi: true,
};

const utf8 = new TextEncoder();

const containsLikelySecret = (input: LearnUpdateProfileInput): boolean =>
  [input.background, input.learningStyle, input.goals].some(
    (field) => field.length > 0 && hasLikelySecret(utf8.encode(field)),
  );

/**
 * Private learner profile stored in `<stateDir>/learn-state/profile.json`, never in course folders
 * or Git. One writer at a time; reads come from memory.
 */
export class LearnProfileService extends Context.Service<
  LearnProfileService,
  {
    readonly getProfile: Effect.Effect<LearnLearnerProfile>;
    readonly updateProfile: (
      input: LearnUpdateProfileInput,
    ) => Effect.Effect<LearnLearnerProfile, LearnInvalidRequestError | LearnStorageError>;
    readonly formatForPrompt: (maxChars: number) => Effect.Effect<string | undefined>;
  }
>()("heurel/learn/LearnProfileService") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const filePath = path.join(config.stateDir, "learn-state", "profile.json");

  const setAsideCorrupt = Effect.fnUntraced(function* (cause: unknown) {
    const stamp = (yield* DateTime.now).epochMilliseconds;
    const backup = path.join(path.dirname(filePath), `profile.corrupt.${stamp}.json`);
    yield* Effect.logError("Learn profile is unreadable; starting from an empty profile.", {
      path: filePath,
      backup,
      cause,
    });
    yield* fileSystem.rename(filePath, backup).pipe(
      Effect.catch((renameCause) =>
        Effect.logWarning("Could not set the unreadable Learn profile aside.", {
          path: filePath,
          cause: renameCause,
        }),
      ),
    );
    return EMPTY_PROFILE;
  });

  const initial = yield* fileSystem.readFileString(filePath).pipe(
    Effect.flatMap(decodeProfile),
    Effect.catchTags({
      PlatformError: (cause) =>
        cause.reason._tag === "NotFound"
          ? Effect.succeed(EMPTY_PROFILE)
          : Effect.fail(new LearnStorageError({ operation: "read", path: filePath, cause })),
      SchemaError: setAsideCorrupt,
    }),
  );

  const profile = yield* Ref.make(initial);
  const writes = yield* Semaphore.make(1);

  const persist = Effect.fn("LearnProfileService.persist")(function* (next: LearnLearnerProfile) {
    const toError = (cause: unknown) =>
      new LearnStorageError({ operation: "write", path: filePath, cause });
    const text = yield* encodeProfile(next).pipe(Effect.mapError(toError));
    yield* fileSystem
      .makeDirectory(path.dirname(filePath), { recursive: true })
      .pipe(Effect.mapError(toError));
    yield* writeFileStringAtomically({ filePath, contents: text }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.mapError(toError),
    );
  });

  const updateProfile: LearnProfileService["Service"]["updateProfile"] = Effect.fn(
    "LearnProfileService.updateProfile",
  )(function* (input) {
    if (containsLikelySecret(input)) {
      return yield* new LearnInvalidRequestError({ reason: "likely-secret" });
    }
    return yield* writes.withPermits(1)(
      Effect.gen(function* () {
        const next: LearnLearnerProfile = {
          version: 1,
          updatedAt: DateTime.formatIso(yield* DateTime.now),
          background: input.background,
          learningStyle: input.learningStyle,
          goals: input.goals,
          includeInAi: input.includeInAi,
        };
        yield* persist(next);
        yield* Ref.set(profile, next);
        return next;
      }),
    );
  });

  const formatForPrompt: LearnProfileService["Service"]["formatForPrompt"] = Effect.fnUntraced(
    // Pure in-memory read and string formatting; covered by the caller's operation span.
    function* (maxChars: number) {
      return formatLearnProfileForPrompt(yield* Ref.get(profile), maxChars);
    },
  );

  return LearnProfileService.of({
    getProfile: Ref.get(profile),
    updateProfile,
    formatForPrompt,
  });
});

export const layer = Layer.effect(LearnProfileService, make);
