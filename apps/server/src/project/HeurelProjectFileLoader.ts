import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import type { HeurelProjectFile } from "@heurel/contracts";
import { HeurelProjectFileFromJson, readProjectFile } from "@heurel/shared/heurelProjectFile";

const decodeHeurelProjectFileJson = Schema.decodeEffect(HeurelProjectFileFromJson);

export class HeurelProjectFileLoadError extends Schema.TaggedError<HeurelProjectFileLoadError>()(
  "HeurelProjectFileLoadError",
  {
    operation: Schema.Literals(["read", "decode"]),
    workspaceRoot: Schema.String,
    filePath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to ${this.operation} the project file at ${this.filePath}.`;
  }
}

export class HeurelProjectFileLoader extends Context.Service<
  HeurelProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<HeurelProjectFile>>;
  }
>()("heurel/project/HeurelProjectFileLoader") {}

const logHeurelProjectFileLoadError = (error: HeurelProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: HeurelProjectFileLoader["Service"]["load"] = Effect.fn(
    "HeurelProjectFileLoader.load",
  )(function* (workspaceRoot) {
    const raw = yield* readProjectFile((fileName) => {
      const filePath = path.join(workspaceRoot, fileName);
      return fileSystem.readFileString(filePath).pipe(
        Effect.map((contents) => ({ filePath, contents: Option.some(contents) })),
        Effect.catchTags({
          PlatformError: (error) =>
            error.reason._tag === "NotFound"
              ? Effect.succeed(null)
              : logHeurelProjectFileLoadError(
                  new HeurelProjectFileLoadError({
                    operation: "read",
                    workspaceRoot,
                    filePath,
                    cause: error,
                  }),
                ).pipe(Effect.as({ filePath, contents: Option.none<string>() })),
        }),
      );
    });
    if (raw === null || Option.isNone(raw.contents)) {
      return Option.none<HeurelProjectFile>();
    }
    const { filePath } = raw;
    return yield* decodeHeurelProjectFileJson(raw.contents.value).pipe(
      Effect.asSome,
      Effect.catchTags({
        SchemaError: (error) =>
          logHeurelProjectFileLoadError(
            new HeurelProjectFileLoadError({
              operation: "decode",
              workspaceRoot,
              filePath,
              cause: error,
            }),
          ).pipe(Effect.as(Option.none<HeurelProjectFile>())),
      }),
    );
  });

  return HeurelProjectFileLoader.of({ load });
});

export const layer = Layer.effect(HeurelProjectFileLoader, make);
