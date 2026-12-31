import type { CommandId, ProjectId } from "@heurel/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import { LearnCourseConflictError, type LearnError, LearnStorageError } from "./LearnErrors.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";

export type LearnCourseFolderStatus =
  | { readonly status: "deletable"; readonly realPath: string }
  | { readonly status: "outside"; readonly realPath: string }
  | { readonly status: "missing" };

export const isStrictlyInside = (path: Path.Path, boundary: string, candidate: string) => {
  const relative = path.relative(boundary, candidate);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
};

/**
 * Resolves `workspaceRoot` and checks whether its real path lies strictly inside
 * `<config.baseDir>/learn`. Symlinks escaping the courses folder report `"outside"`.
 */
export const classifyLearnCourseFolder = Effect.fn("learnCourseCleanup.classifyLearnCourseFolder")(
  function* (
    workspaceRoot: string,
  ): Effect.fn.Return<
    LearnCourseFolderStatus,
    LearnStorageError,
    ServerConfig.ServerConfig | FileSystem.FileSystem | Path.Path
  > {
    const config = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const folder = yield* fileSystem.realPath(workspaceRoot).pipe(
      Effect.map((real): string | undefined => real),
      Effect.catchTags({
        PlatformError: (cause) =>
          cause.reason._tag === "NotFound"
            ? Effect.undefined
            : Effect.fail(new LearnStorageError({ operation: "read", path: workspaceRoot, cause })),
      }),
    );
    if (folder === undefined) return { status: "missing" };
    const coursesRoot = yield* fileSystem
      .realPath(path.resolve(config.baseDir, "learn"))
      .pipe(Effect.option);
    if (Option.isNone(coursesRoot)) return { status: "outside", realPath: folder };
    return isStrictlyInside(path, coursesRoot.value, folder)
      ? { status: "deletable", realPath: folder }
      : { status: "outside", realPath: folder };
  },
);

/**
 * Removes a course folder strictly inside `<config.baseDir>/learn`, then its project and registry
 * entry, so a failed folder delete never hides the course from the library. Nothing is removed
 * before `prepareFolder` says so. The folder of another course stays, and so does its project.
 */
export const removeLearnCourseStorage = Effect.fn("learnCourseCleanup.removeLearnCourseStorage")(
  function* (input: {
    readonly courseUid: string;
    readonly workspaceRoot: string;
    readonly projectId?: ProjectId | undefined;
    readonly commandId: CommandId;
    /** Runs right before the folder is removed, which its failure prevents. */
    readonly prepareFolder: Effect.Effect<"remove" | "other-course", LearnError>;
    /** Runs only when the folder was deleted just now, never when it was already missing. */
    readonly afterFolderRemoved: Effect.Effect<void, LearnError>;
    /** `strict` fails on refusal or mid-way error; `best-effort` warns and continues cleanup. */
    readonly mode: "strict" | "best-effort";
    readonly logLabel: string;
    readonly logContext: Record<string, unknown>;
  }): Effect.fn.Return<
    void,
    LearnError,
    | ServerConfig.ServerConfig
    | FileSystem.FileSystem
    | Path.Path
    | ProjectService.ProjectService
    | LearnRegistryRepository.LearnRegistryRepository
  > {
    const fileSystem = yield* FileSystem.FileSystem;
    const projects = yield* ProjectService.ProjectService;
    const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
    const warn = (step: string) => (cause: unknown) =>
      Effect.logWarning(`${input.logLabel} could not ${step}`, { ...input.logContext, cause });

    const inspectFolder = Effect.gen(function* () {
      const folder = yield* classifyLearnCourseFolder(input.workspaceRoot);
      if (folder.status !== "deletable") return folder;
      return (yield* input.prepareFolder) === "remove"
        ? folder
        : { status: "other-course" as const };
    });
    const folderStatus = yield* input.mode === "strict"
      ? inspectFolder
      : inspectFolder.pipe(
          Effect.catch((cause) => Effect.as(warn("inspect its folder")(cause), undefined)),
        );
    if (folderStatus === undefined) return;

    if (folderStatus.status === "outside") {
      if (input.mode === "strict") {
        return yield* new LearnCourseConflictError({
          courseUid: input.courseUid,
          reason: "not-deletable",
        });
      }
      yield* Effect.logWarning(`${input.logLabel} kept a folder outside the courses folder`, {
        ...input.logContext,
        workspaceRoot: folderStatus.realPath,
      });
    } else if (folderStatus.status === "deletable") {
      const removeFolder = fileSystem
        .remove(folderStatus.realPath, { recursive: true, force: true })
        .pipe(
          Effect.mapError(
            (cause) =>
              new LearnStorageError({ operation: "write", path: folderStatus.realPath, cause }),
          ),
          Effect.andThen(
            input.afterFolderRemoved.pipe(Effect.catch(warn("remove the learner's files"))),
          ),
        );
      yield* input.mode === "strict"
        ? removeFolder
        : removeFolder.pipe(Effect.catch(warn("remove its folder")));
    }

    const resolvedProjectId =
      folderStatus.status === "other-course"
        ? undefined
        : (input.projectId ??
          Option.getOrUndefined(
            yield* projects
              .getByWorkspaceRoot(input.workspaceRoot)
              .pipe(Effect.orElseSucceed(() => Option.none())),
          )?.id);

    if (resolvedProjectId !== undefined) {
      const deleteProject = projects
        .delete({
          commandId: input.commandId,
          projectId: resolvedProjectId,
          force: true,
        })
        .pipe(Effect.catchTags({ ProjectNotFoundError: () => Effect.void }));
      yield* input.mode === "strict"
        ? deleteProject.pipe(
            Effect.mapError(
              (cause) =>
                new LearnStorageError({
                  operation: "write",
                  path: resolvedProjectId,
                  cause,
                }),
            ),
          )
        : deleteProject.pipe(Effect.catch(warn("delete its project")));
    }

    const forgetRegistry = registry.modify((entries) => {
      const removed = entries.find((entry) => entry.courseUid === input.courseUid);
      if (removed === undefined) return Effect.succeed({ next: entries, result: undefined });
      const next = entries
        .filter((entry) => entry !== removed)
        // A copy of this copy stays a copy of the original.
        .map((entry) =>
          entry.forkedFrom === removed.courseUid && removed.forkedFrom !== undefined
            ? { ...entry, forkedFrom: removed.forkedFrom }
            : entry,
        );
      return Effect.succeed({ next, result: undefined });
    });
    yield* input.mode === "strict"
      ? forgetRegistry
      : forgetRegistry.pipe(Effect.catch(warn("forget its course")));
  },
);
