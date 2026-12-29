import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { AuthFilesystemReadScope, AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import { WS_METHODS } from "@heurel/contracts/rpc";
import {
  LEARN_PROFILE_CONTEXT_MAX_CHARS,
  LEARN_PROFILE_GENERATION_MAX_CHARS,
} from "@heurel/shared/learnProfile";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";
import * as ServerConfig from "../config.ts";
import { LearnInvalidRequestError, toLearnRpcError } from "./LearnErrors.ts";
import * as LearnProfileService from "./LearnProfileService.ts";

const isLearnInvalidRequestError = Schema.is(LearnInvalidRequestError);

const makeLayer = (stateDir: string) =>
  LearnProfileService.layer.pipe(
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), stateDir)),
    Layer.provideMerge(NodeServices.layer),
  );

const withTempStateDir = <A, E, R>(use: (stateDir: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const stateDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-profile-" });
    return yield* use(stateDir);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("LearnProfileService", () => {
  it("declares exact read and operate RPC authorization scopes", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.learnGetProfile)).toBe(AuthFilesystemReadScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.learnUpdateProfile)).toBe(
      AuthOrchestrationOperateScope,
    );
  });

  it.effect("returns empty defaults when missing and adds zero bytes to prompts", () =>
    withTempStateDir((stateDir) =>
      Effect.gen(function* () {
        const service = yield* LearnProfileService.LearnProfileService;
        const profile = yield* service.getProfile;
        expect(profile).toMatchObject({
          version: 1,
          background: "",
          learningStyle: "",
          goals: "",
          includeInAi: true,
        });
        expect(yield* service.formatForPrompt(LEARN_PROFILE_GENERATION_MAX_CHARS)).toBeUndefined();
        expect(yield* service.formatForPrompt(LEARN_PROFILE_CONTEXT_MAX_CHARS)).toBeUndefined();
      }).pipe(Effect.provide(makeLayer(stateDir))),
    ),
  );

  it.effect(
    "persists to <stateDir>/learn-state/profile.json, formats bounded untrusted blocks, and respects includeInAi",
    () =>
      withTempStateDir((stateDir) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const service = yield* LearnProfileService.LearnProfileService;

          const saved = yield* service.updateProfile({
            background: "Senior TypeScript developer, new to Rust",
            learningStyle: "Short concrete examples first, then exercises",
            goals: "Build a fast CLI tool",
            includeInAi: true,
          });
          expect(saved.version).toBe(1);
          expect(saved.background).toBe("Senior TypeScript developer, new to Rust");

          const config = yield* ServerConfig.ServerConfig;
          const profilePath = path.join(config.stateDir, "learn-state", "profile.json");
          expect(yield* fs.exists(profilePath)).toBe(true);
          const onDisk = JSON.parse(yield* fs.readFileString(profilePath));
          expect(onDisk).toEqual(saved);

          const formatted = yield* service.formatForPrompt(LEARN_PROFILE_GENERATION_MAX_CHARS);
          expect(formatted).toBeDefined();
          expect(formatted!.startsWith("<learner_profile>\n")).toBe(true);
          expect(formatted!.endsWith("\n</learner_profile>")).toBe(true);
          expect(formatted).toContain("Background: Senior TypeScript developer, new to Rust");
          expect(formatted).toContain("Learning style: Short concrete examples first");
          expect(formatted).toContain("Goals: Build a fast CLI tool");

          // Reload from disk in a fresh service instance.
          const reloaded = yield* LearnProfileService.LearnProfileService.pipe(
            Effect.flatMap((fresh) => fresh.getProfile),
            Effect.provide(makeLayer(stateDir)),
          );
          expect(reloaded).toEqual(saved);

          // Turning off includeInAi preserves text but omits from prompts.
          const paused = yield* service.updateProfile({
            background: saved.background,
            learningStyle: saved.learningStyle,
            goals: saved.goals,
            includeInAi: false,
          });
          expect(paused.includeInAi).toBe(false);
          expect(paused.background).toBe(saved.background);
          expect(
            yield* service.formatForPrompt(LEARN_PROFILE_GENERATION_MAX_CHARS),
          ).toBeUndefined();
          expect(yield* service.formatForPrompt(LEARN_PROFILE_CONTEXT_MAX_CHARS)).toBeUndefined();
        }).pipe(Effect.provide(makeLayer(stateDir))),
      ),
  );

  it.effect("refuses likely secrets without writing to disk or mutating stored state", () =>
    withTempStateDir((stateDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig.ServerConfig;
        const service = yield* LearnProfileService.LearnProfileService;
        const profilePath = path.join(config.stateDir, "learn-state", "profile.json");

        const assertSecretRejected = (input: {
          readonly background: string;
          readonly learningStyle: string;
          readonly goals: string;
          readonly includeInAi: boolean;
        }) =>
          Effect.gen(function* () {
            const exit = yield* Effect.exit(service.updateProfile(input));
            expect(Exit.isFailure(exit)).toBe(true);
            if (Exit.isFailure(exit)) {
              const failure = exit.cause.reasons[0];
              expect(failure?._tag).toBe("Fail");
              if (failure?._tag === "Fail") {
                expect(failure.error).toBeInstanceOf(LearnInvalidRequestError);
                if (isLearnInvalidRequestError(failure.error)) {
                  expect(failure.error.reason).toBe("likely-secret");
                  const rpcError = toLearnRpcError(failure.error);
                  expect(rpcError.code).toBe("invalid_request");
                  expect(rpcError.profileProblem).toBe("likely-secret");
                }
              }
            }
          });

        // Rejected before any profile exists: nothing written to disk.
        yield* assertSecretRejected({
          background: "My token is sk-1234567890abcdef12345678",
          learningStyle: "",
          goals: "",
          includeInAi: true,
        });
        expect(yield* fs.exists(profilePath)).toBe(false);
        expect((yield* service.getProfile).background).toBe("");

        // Rejected after saving a valid profile: existing disk and memory state stay untouched.
        const saved = yield* service.updateProfile({
          background: "TypeScript developer",
          learningStyle: "Short exercises",
          goals: "Learn Rust",
          includeInAi: true,
        });
        yield* assertSecretRejected({
          background: "TypeScript developer",
          learningStyle: "Use key ghp_1234567890abcdef1234567890abcdef1234",
          goals: "Learn Rust",
          includeInAi: true,
        });
        yield* assertSecretRejected({
          background: "TypeScript developer",
          learningStyle: "Short exercises",
          goals: "Bearer token sk-1234567890abcdef12345678",
          includeInAi: false,
        });
        expect(yield* service.getProfile).toEqual(saved);
        expect(JSON.parse(yield* fs.readFileString(profilePath))).toEqual(saved);
      }).pipe(Effect.provide(makeLayer(stateDir))),
    ),
  );

  it.effect("sets aside a corrupt profile.json and falls back to empty defaults", () =>
    withTempStateDir((baseDir) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig.ServerConfig.pipe(
          Effect.provide(ServerConfig.layerTest(process.cwd(), baseDir)),
        );
        const dir = path.join(config.stateDir, "learn-state");
        yield* fs.makeDirectory(dir, { recursive: true });
        yield* fs.writeFileString(path.join(dir, "profile.json"), "{ not valid json");

        const profile = yield* LearnProfileService.LearnProfileService.pipe(
          Effect.flatMap((service) => service.getProfile),
          Effect.provide(makeLayer(baseDir)),
        );
        expect(profile.background).toBe("");
        expect(profile.includeInAi).toBe(true);
        const entries = yield* fs.readDirectory(dir);
        expect(entries.some((name) => name.startsWith("profile.corrupt."))).toBe(true);
      }),
    ),
  );
});
