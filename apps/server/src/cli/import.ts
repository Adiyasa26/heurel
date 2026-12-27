import { AuthStandardClientScopes } from "@heurel/contracts/auth";
import { LEGACY_APP_NAME, LEGACY_HOME_FOLDER } from "@heurel/shared/legacyNames";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as References from "effect/References";
import * as Schema from "effect/Schema";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as GlobalFlag from "effect/cli/GlobalFlag";
import * as Prompt from "effect/cli/Prompt";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import * as ServerConfig from "../config.ts";
import {
  type LearnImportPlan,
  type LearnImportResult,
  planLearnImport,
  runLearnImport,
} from "../learn/learnImport.ts";
import * as LearnDraftRepository from "../learn/LearnDraftRepository.ts";
import * as LearnRegistryRepository from "../learn/LearnRegistryRepository.ts";
import * as LearnShelfRepository from "../learn/LearnShelfRepository.ts";
import { expandHomePath } from "../os-jank.ts";
import { authLocationFlags, resolveCliAuthConfig } from "./config.ts";
import * as RunningServer from "./runningServer.ts";

export class ImportServerRunningError extends Schema.TaggedError<ImportServerRunningError>()(
  "ImportServerRunningError",
  {},
) {
  override get message(): string {
    return "Heurel is running, so nothing was copied. Close it, then run this again.";
  }
}

export class ImportUnconfirmedError extends Schema.TaggedError<ImportUnconfirmedError>()(
  "ImportUnconfirmedError",
  {},
) {
  override get message(): string {
    return "Not a terminal, so nothing was copied. Rerun with --yes to confirm from a script.";
  }
}

export class ImportIncompleteError extends Schema.TaggedError<ImportIncompleteError>()(
  "ImportIncompleteError",
  { failed: Schema.Number },
) {
  override get message(): string {
    return `${this.failed} ${this.failed === 1 ? "course was" : "courses were"} not copied. Run this again to retry only ${this.failed === 1 ? "that one" : "those"}.`;
  }
}

const count = (amount: number, one: string) => `${amount} ${one}${amount === 1 ? "" : "s"}`;

const formatPlan = (plan: LearnImportPlan, base: string) => {
  const section = (
    title: string,
    status: LearnImportPlan["courses"][number]["status"],
    place: "source" | "target",
  ) => {
    const courses = plan.courses.filter((course) => course.status === status);
    if (courses.length === 0) return [];
    return ["", title, ...courses.map((course) => `  ${course.title}\n    ${course[place]}`)];
  };
  return [
    `From: ${plan.from}  (only read, never changed)`,
    `To:   ${base}`,
    ...section("Courses to copy, with their progress:", "copy", "source"),
    ...section("Already here, left alone:", "imported", "target"),
    ...section("Already copied, still to be added to the library:", "unfinished", "target"),
    ...section("Skipped, the folder is gone:", "missing", "source"),
    ...section(
      `Skipped, the folder is outside ${plan.from}. Open it in Heurel instead:`,
      "outside",
      "source",
    ),
    ...(plan.drafts.length === 0 ? [] : ["", `Course plans to copy: ${plan.drafts.length}`]),
    ...(plan.materials.length === 0
      ? []
      : ["", `Folders with your attached files to copy: ${plan.materials.length}`]),
    ...(plan.unreadableDrafts.length === 0
      ? []
      : ["", "Skipped, could not be read:", ...plan.unreadableDrafts.map((file) => `  ${file}`)]),
    "",
    "Not copied: chats, settings, and sign-ins.",
  ].join("\n");
};

const formatResult = (result: LearnImportResult) =>
  [
    "",
    `Copied and checked ${count(result.copied.length, "course")} and ${count(result.drafts, "course plan")}.`,
    ...result.failed.map(({ course, reason }) => `Not copied: ${course.title}. ${reason}`),
    ...(result.skippedLinks.length === 0
      ? []
      : [
          "Links are not copied, because they would lead back to the old folder:",
          ...result.skippedLinks.map((link) => `  ${link}`),
        ]),
  ].join("\n");

const confirmImport = Effect.fnUntraced(function* () {
  if (!(process.stdin.isTTY && process.stdout.isTTY)) return yield* new ImportUnconfirmedError({});
  return yield* Prompt.run(Prompt.Confirm({ message: "Copy these now?", initial: true })).pipe(
    Effect.catchTags({ QuitError: () => Effect.succeed(false) }),
  );
});

const layerLearnState = Layer.mergeAll(
  LearnRegistryRepository.layer,
  LearnDraftRepository.layer,
  LearnShelfRepository.layer,
);

export const importCommand = Command.make("import", {
  ...authLocationFlags,
  from: Flag.String("from").pipe(
    Flag.withDescription(
      `The ${LEGACY_APP_NAME} data folder to copy from. Defaults to ~/${LEGACY_HOME_FOLDER}.`,
    ),
    Flag.optional,
  ),
  dryRun: Flag.Boolean("dry-run").pipe(
    Flag.withDescription("Show what would be copied and stop."),
    Flag.withDefault(false),
  ),
  yes: Flag.Boolean("yes").pipe(
    Flag.withDescription("Copy without asking."),
    Flag.withDefault(false),
  ),
}).pipe(
  Command.withDescription(
    `Copy your courses, progress, and course plans from ${LEGACY_APP_NAME}. Its own folder is only read, and running this again copies only what is new.`,
  ),
  Command.withHandler(
    Effect.fn("cli.import")(function* (flags) {
      const config = yield* resolveCliAuthConfig(flags, yield* GlobalFlag.LogLevel);
      const path = yield* Path.Path;
      const from = path.resolve(
        yield* expandHomePath(Option.getOrElse(flags.from, () => `~/${LEGACY_HOME_FOLDER}`)),
      );
      const layerConfig = ServerConfig.layer(config);
      const layerLogLevel = Layer.succeed(References.MinimumLogLevel, config.logLevel);

      const plan = yield* planLearnImport(from).pipe(
        Effect.provide(layerLearnState.pipe(Layer.provideMerge(layerConfig))),
      );
      yield* Console.log(formatPlan(plan, config.baseDir));
      const pending =
        plan.courses.filter((course) => course.status === "copy").length +
        plan.drafts.length +
        plan.materials.length;
      const unfinished = plan.courses.some((course) => course.status === "unfinished");
      if (pending === 0 && !unfinished) {
        yield* Console.log("\nNothing new to copy.");
        return;
      }
      if (flags.dryRun) return;
      if (!flags.yes && !(yield* confirmImport())) {
        yield* Console.log("Nothing was copied.");
        return;
      }

      const result = yield* RunningServer.changeState({
        scopes: AuthStandardClientScopes,
        // The server holds the course list in memory and would write its own copy back.
        viaServer: () => Effect.fail(new ImportServerRunningError({})),
        locally: Effect.promise(() => import("./projectOffline.ts")).pipe(
          Effect.flatMap(({ layerProjectOffline }) =>
            // Read again under the lock: the list may have changed while the question was open.
            planLearnImport(from).pipe(
              Effect.flatMap(runLearnImport),
              Effect.provide(
                Layer.merge(layerLearnState, layerProjectOffline).pipe(
                  Layer.provideMerge(layerConfig),
                  Layer.provide(layerLogLevel),
                ),
              ),
            ),
          ),
        ),
      }).pipe(
        Effect.scoped,
        Effect.provide(
          EnvironmentAuth.layerRuntime.pipe(
            Layer.provideMerge(layerConfig),
            Layer.provide(layerLogLevel),
          ),
        ),
      );
      yield* Console.log(formatResult(result));
      if (result.failed.length > 0) {
        return yield* new ImportIncompleteError({ failed: result.failed.length });
      }
    }),
  ),
);
