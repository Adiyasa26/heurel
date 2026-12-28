import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { CommandId, EventId, ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import { VcsProcessSpawnError, VcsProcessTimeoutError } from "@heurel/contracts/vcs";
import * as HostProcess from "@heurel/shared/HostProcess";
import { LEGACY_LEARN_DATA_DIR } from "@heurel/shared/legacyNames";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { makeThread } from "../../testkit/PersistenceFixtures.ts";
import * as ServerConfig from "../config.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectService from "./ProjectService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";
import * as LearnGitHistory from "../learn/LearnGitHistory.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";

const layerGitWorkflow = (vcsProcess?: Layer.Layer<VcsProcess.VcsProcess>) =>
  GitWorkflow.layerGitOnly.pipe(
    Layer.provide(VcsDriverRegistry.layer.pipe(Layer.provide(vcsProcess ?? VcsProcess.layer))),
  );

const layerEnrichment = ProjectEnrichmentService.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(RepositoryIdentityResolver.RepositoryIdentityResolver, {
        resolve: () => Effect.succeed(null),
      }),
      Layer.succeed(ProjectFaviconResolver.ProjectFaviconResolver, {
        invalidate: () => Effect.void,
        resolvePath: () => Effect.succeed(null),
      }),
    ),
  ),
);

const layerRealGit = GitVcsDriver.layer.pipe(Layer.provide(VcsProcess.layer));

interface HarnessOptions {
  /** The command lines that the machine's process list shows to Learn's course history. */
  readonly runningProcesses?: () => string;
  readonly beforeCourseCommit?: Effect.Effect<void>;
  readonly vcsProcess?: Layer.Layer<VcsProcess.VcsProcess>;
  readonly projects?: (
    real: ProjectService.ProjectService["Service"],
  ) => ProjectService.ProjectService["Service"];
  readonly databasePath?: string;
}

const layerProcessList = (list: () => string) =>
  Layer.succeed(ProcessRunner.ProcessRunner, {
    run: () =>
      Effect.sync(() => ({
        stdout: list(),
        stderr: "",
        code: ChildProcessSpawner.ExitCode(0),
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
        stdoutInvalidUtf8: false,
        stderrInvalidUtf8: false,
      })),
  });

const layerGitWithPause = (beforeCommit: Effect.Effect<void>) =>
  Layer.effect(
    GitVcsDriver.GitVcsDriver,
    Effect.map(GitVcsDriver.GitVcsDriver, (real) => ({
      ...real,
      execute: (input) =>
        input.operation === "LearnGitHistory.commit"
          ? Effect.andThen(beforeCommit, real.execute(input))
          : real.execute(input),
    })),
  );

const layer = (baseDir: string, options?: HarnessOptions) =>
  ManagedProjectFolders.layer.pipe(
    Layer.provide(
      options?.projects === undefined
        ? Layer.empty
        : Layer.effect(
            ProjectService.ProjectService,
            ProjectService.ProjectService.pipe(Effect.map(options.projects)),
          ),
    ),
    Layer.provideMerge(RuntimeLayer.layerProjectService),
    Layer.provideMerge(
      options?.runningProcesses === undefined
        ? LearnGitHistory.layer
        : Layer.effect(LearnGitHistory.LearnGitHistory, LearnGitHistory.make).pipe(
            Layer.provide(layerProcessList(options.runningProcesses)),
            Layer.provide(layerGitWithPause(options.beforeCourseCommit ?? Effect.void)),
            Layer.provide(Layer.succeed(HostProcess.Platform, "linux")),
          ),
    ),
    Layer.provideMerge(layerEnrichment),
    Layer.provideMerge(WorkspacePaths.layer),
    Layer.provideMerge(layerGitWorkflow(options?.vcsProcess)),
    Layer.provideMerge(layerRealGit),
    Layer.provideMerge(
      options?.databasePath === undefined
        ? SqlitePersistence.layerMemory
        : SqlitePersistence.layerFromPath(options.databasePath),
    ),
    Layer.provideMerge(ServerSettings.layerTest()),
    Layer.provideMerge(ServerConfig.layerTest(baseDir, baseDir)),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

const layerFirstGitCheckTimesOut = Layer.effect(
  VcsProcess.VcsProcess,
  Effect.gen(function* () {
    const real = yield* VcsProcess.VcsProcess;
    let calls = 0;
    return {
      run: (input) =>
        ++calls > 1
          ? real.run(input)
          : Effect.fail(
              new VcsProcessTimeoutError({
                operation: input.operation,
                command: input.command,
                cwd: input.cwd,
                timeoutMs: 5_000,
              }),
            ),
    } satisfies VcsProcess.VcsProcess["Service"];
  }),
).pipe(Layer.provide(VcsProcess.layer), Layer.provide(NodeServices.layer));

const withScratch = <A, E>(
  body: (input: {
    readonly baseDir: string;
  }) => Effect.Effect<
    A,
    E,
    | ManagedProjectFolders.ManagedProjectFolders
    | LearnGitHistory.LearnGitHistory
    | ProjectService.ProjectService
    | GitWorkflow.GitWorkflowService
    | NodeServices.NodeServices
    | Scope.Scope
  >,
  options?: HarnessOptions,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.makeTempDirectoryScoped({
      prefix: "heurel-managed-folders-",
    });
    return yield* body({ baseDir }).pipe(Effect.provide(layer(baseDir, options)));
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

const git = (cwd: string, args: ReadonlyArray<string>) =>
  ProcessRunner.ProcessRunner.pipe(
    Effect.flatMap((runner) => runner.run({ command: "git", args: ["-C", cwd, ...args] })),
    Effect.provide(ProcessRunner.layer),
  );

const requireRoot = Effect.gen(function* () {
  const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
  return Option.getOrThrow(yield* scratch.scratchRoot);
});

it.effect("offers a Scratch folder when Git is not installed", () =>
  withScratch(
    ({ baseDir }) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        assert.equal(yield* requireRoot, path.resolve(baseDir, "scratch"));
      }),
    {
      vcsProcess: Layer.succeed(VcsProcess.VcsProcess, {
        run: (input) =>
          Effect.fail(
            new VcsProcessSpawnError({
              operation: input.operation,
              command: input.command,
              cwd: input.cwd,
              cause: PlatformError.systemError({
                _tag: "NotFound",
                module: "ChildProcess",
                method: "spawn",
                syscall: `spawn ${input.command}`,
              }),
            }),
          ),
      }),
    },
  ),
);

it.effect("waits out timed-out Git checks until Git answers", () =>
  Effect.gen(function* () {
    const secondCheckFailed = yield* Deferred.make<void>();
    let calls = 0;
    const slowAtStartup = Layer.effect(
      VcsProcess.VcsProcess,
      Effect.gen(function* () {
        const real = yield* VcsProcess.VcsProcess;
        return {
          run: (input) =>
            ++calls > 2
              ? real.run(input)
              : Effect.fail(
                  new VcsProcessTimeoutError({
                    operation: input.operation,
                    command: input.command,
                    cwd: input.cwd,
                    timeoutMs: 5_000,
                  }),
                ).pipe(
                  Effect.ensuring(
                    calls === 2 ? Deferred.succeed(secondCheckFailed, undefined) : Effect.void,
                  ),
                ),
        } satisfies VcsProcess.VcsProcess["Service"];
      }),
    ).pipe(Layer.provide(VcsProcess.layer), Layer.provide(NodeServices.layer));
    yield* withScratch(
      ({ baseDir }) =>
        Effect.gen(function* () {
          const path = yield* Path.Path;
          const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
          assert.isTrue(Option.isNone(yield* scratch.scratchRoot));
          const settled = yield* Effect.forkChild(scratch.settledScratchRoot);
          yield* Deferred.await(secondCheckFailed);
          yield* TestClock.adjust("1 second");
          assert.deepEqual(
            yield* Fiber.join(settled),
            Option.some(path.resolve(baseDir, "scratch")),
          );
        }),
      { vcsProcess: slowAtStartup },
    );
  }),
);

it.effect("creates one Scratch project, even for concurrent first requests", () =>
  withScratch(() =>
    Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const projects = yield* ProjectService.ProjectService;
      const racers = yield* Effect.all(
        Array.from({ length: 8 }, () => scratch.ensureScratchProject),
        { concurrency: "unbounded" },
      );
      const again = yield* scratch.ensureScratchProject;
      assert.deepEqual(
        new Set(racers.map((result) => result.projectId)),
        new Set([again.projectId]),
      );

      const snapshot = yield* projects.snapshot;
      const root = yield* requireRoot;
      const scratchProjects = snapshot.projects.filter((project) => project.workspaceRoot === root);
      assert.lengthOf(scratchProjects, 1);
      assert.equal(scratchProjects[0]?.title, "No project");
      assert.deepEqual(scratchProjects[0]?.projectIcon, {
        kind: "lucide",
        name: "message-square-dashed",
        color: "gray",
      });
    }),
  ),
);

it.effect("keeps the same Scratch project and thread folders after the data folder moves", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-moved-home-" });
    const oldBaseDir = path.join(home, "old");
    const newBaseDir = path.join(home, "new");
    yield* fileSystem.makeDirectory(oldBaseDir);
    const ensure = ManagedProjectFolders.ManagedProjectFolders.pipe(
      Effect.flatMap((scratch) => scratch.ensureScratchProject),
    );
    const threadId = ThreadId.make("thread-before-move");
    let updates = 0;
    const before = yield* Effect.gen(function* () {
      const project = yield* ensure;
      const now = yield* DateTime.now;
      const events = yield* EventSink.EventSinkV2;
      yield* events.write({
        events: [
          {
            id: EventId.make("thread-before-move-created"),
            type: "thread.created",
            threadId,
            occurredAt: now,
            payload: makeThread(threadId, now, {
              projectId: project.projectId,
              worktreePath: path.join(oldBaseDir, "scratch", "notes"),
            }),
          },
        ],
      });
      return project;
    }).pipe(
      Effect.provide(
        RuntimeLayer.layerEventSink.pipe(
          Layer.provideMerge(
            layer(oldBaseDir, { databasePath: path.join(oldBaseDir, "state.sqlite") }),
          ),
        ),
      ),
    );

    yield* fileSystem.rename(oldBaseDir, newBaseDir);

    yield* Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      // The first Git check fails, so the move waits for the next caller.
      yield* scratch.relocateScratchProject;
      // A failed move must not create a second project, and is tried again.
      assert.isTrue(Exit.isFailure(yield* Effect.exit(ensure)));
      assert.equal((yield* ensure).projectId, before.projectId);
      const threads = yield* ProjectionStore.ProjectionStoreV2;
      assert.equal(
        (yield* threads.getThread(threadId)).worktreePath,
        path.join(newBaseDir, "scratch", "notes"),
      );
      const folder = yield* scratch.folderForThread({
        projectId: before.projectId,
        threadId: ThreadId.make("thread-after-move"),
        text: "Hello",
      });
      assert.equal(path.dirname(Option.getOrThrow(folder)), path.join(newBaseDir, "scratch"));
    }).pipe(
      Effect.provide(
        ProjectionStore.layer.pipe(
          Layer.provideMerge(
            layer(newBaseDir, {
              databasePath: path.join(newBaseDir, "state.sqlite"),
              vcsProcess: layerFirstGitCheckTimesOut,
              projects: (real) => ({
                ...real,
                update: (input) =>
                  ++updates > 1
                    ? real.update(input)
                    : Effect.fail(
                        new ProjectService.ProjectOperationError({
                          operation: "dispatch-project-command",
                          projectId: input.projectId,
                          cause: "database is locked",
                        }),
                      ),
              }),
            }),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("leaves the Scratch project alone when the data folder moves into a Git checkout", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-moved-checkout-" });
    const oldBaseDir = path.join(home, "old");
    const checkout = path.join(home, "checkout");
    const newBaseDir = path.join(checkout, "data");
    yield* fileSystem.makeDirectory(oldBaseDir);
    yield* fileSystem.makeDirectory(checkout);
    const { projectId } = yield* ManagedProjectFolders.ManagedProjectFolders.pipe(
      Effect.flatMap((scratch) => scratch.ensureScratchProject),
      Effect.provide(layer(oldBaseDir, { databasePath: path.join(oldBaseDir, "state.sqlite") })),
    );
    yield* git(checkout, ["init"]);
    yield* fileSystem.rename(oldBaseDir, newBaseDir);

    yield* Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const projects = yield* ProjectService.ProjectService;
      yield* scratch.relocateScratchProject;
      const project = Option.getOrThrow(yield* projects.getById(projectId));
      assert.equal(project.workspaceRoot, path.join(oldBaseDir, "scratch"));
    }).pipe(
      Effect.provide(layer(newBaseDir, { databasePath: path.join(newBaseDir, "state.sqlite") })),
    );
  }).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))),
);

it.effect("gives each Scratch thread its own folder, named from its message", () =>
  withScratch(() =>
    Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { projectId } = yield* scratch.ensureScratchProject;
      const root = yield* requireRoot;
      const text = "Convert these PNGs to WebP, please!";
      const first = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread:a:0123456789abcdef"),
          text,
        }),
      );
      const second = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread:b:0123456789abcdef"),
          text,
        }),
      );

      const third = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread:b0123456789abcdef"),
          text,
        }),
      );

      assert.equal(new Set([first, second, third]).size, 3);
      for (const folder of [first, second, third]) {
        assert.equal(path.dirname(folder), root);
        assert.match(path.basename(folder), /^\d{4}-\d{2}-\d{2}-convert-these-pngs-to-webp-/);
        assert.isTrue(yield* fileSystem.exists(folder));
      }

      const pasted = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread-pasted"),
          text: `${"word ".repeat(10_000)}../../etc`,
        }),
      );
      assert.equal(path.dirname(pasted), root);
      assert.isAtMost(path.basename(pasted).length, 80);

      const accented = Option.getOrThrow(
        yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread-diacritics"),
          text: "tìm kiếm skill",
        }),
      );
      assert.match(path.basename(accented), /^\d{4}-\d{2}-\d{2}-tim-kiem-skill-/);
    }),
  ),
);

it.effect(
  "does not give a Scratch thread a folder inside a repository that contains the data folder",
  () =>
    withScratch(({ baseDir }) =>
      Effect.gen(function* () {
        const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
        const gitWorkflow = yield* GitWorkflow.GitWorkflowService;
        const { projectId } = yield* scratch.ensureScratchProject;
        // Someone runs `git init` in a folder above the data folder, such as the home folder.
        yield* git(baseDir, ["init", "--quiet"]);

        const folder = yield* scratch.folderForThread({
          projectId,
          threadId: ThreadId.make("thread-after-home-git-init"),
          text: "Summarize this",
        });

        if (Option.isSome(folder)) {
          assert.notEqual(yield* gitWorkflow.repositoryRoot(folder.value), baseDir);
        }
      }),
    ),
);

it.effect("leaves threads in other projects alone", () =>
  withScratch(({ baseDir }) =>
    Effect.gen(function* () {
      const scratch = yield* ManagedProjectFolders.ManagedProjectFolders;
      const projects = yield* ProjectService.ProjectService;
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { projectId: scratchId } = yield* scratch.ensureScratchProject;
      const other = yield* projects.create({
        commandId: CommandId.make("command:other"),
        projectId: ProjectId.make("project:other"),
        title: "Other",
        workspaceRoot: path.join(baseDir, "other"),
        createWorkspaceRootIfMissing: true,
      });

      const folder = yield* scratch.folderForThread({
        projectId: other.id,
        threadId: ThreadId.make("thread-other"),
        text: "Hello",
      });
      assert.isTrue(Option.isNone(folder));
      assert.deepEqual(yield* fileSystem.readDirectory(yield* requireRoot), []);
      assert.isTrue(yield* scratch.isScratchProject(scratchId));
      assert.isFalse(yield* scratch.isScratchProject(other.id));
    }),
  ),
);

const GIT_IDENTITY_KEYS = [
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
  "EMAIL",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_NOSYSTEM",
] as const;

const withGitEnv = <A, E, R>(
  env: Partial<Record<(typeof GIT_IDENTITY_KEYS)[number], string>>,
  effect: Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const emptyConfig = yield* fileSystem.makeTempFileScoped({ prefix: "heurel-gitconfig-" });
    const hostEnv: NodeJS.ProcessEnv = { ...(yield* HostProcess.Environment) };
    for (const key of GIT_IDENTITY_KEYS) delete hostEnv[key];
    return yield* effect.pipe(
      Effect.provideService(HostProcess.Environment, {
        ...hostEnv,
        GIT_CONFIG_GLOBAL: emptyConfig,
        GIT_CONFIG_NOSYSTEM: "1",
        ...env,
      }),
    );
  });

const TEST_IDENTITY = {
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@test.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@test.com",
};

const gitOutput = (cwd: string, args: ReadonlyArray<string>) =>
  git(cwd, args).pipe(Effect.map((result) => result.stdout.trim()));

it.effect("starts a named project as a committed repository, and suffixes a taken name", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const projects = yield* ProjectService.ProjectService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = path.resolve(baseDir, "projects");
        assert.equal(folders.namedProjectsRoot, root);
        const attributes = path.join(baseDir, "crlf.gitattributes");
        const crlfConfig = path.join(baseDir, "crlf.gitconfig");
        yield* fileSystem.writeFileString(attributes, "* text=auto eol=crlf\n");
        yield* git(baseDir, ["config", "--file", crlfConfig, "core.safecrlf", "true"]);
        yield* git(baseDir, ["config", "--file", crlfConfig, "core.attributesFile", attributes]);
        (yield* HostProcess.Environment).GIT_CONFIG_GLOBAL = crlfConfig;

        const first = yield* folders.createNamedProject({ name: "Pinball Stats" });
        const second = yield* folders.createNamedProject({ name: "pinball stats" });

        assert.equal(first.workspaceRoot, path.join(root, "pinball-stats"));
        assert.equal(second.workspaceRoot, path.join(root, "pinball-stats-2"));
        assert.isUndefined(first.commitError);
        const project = Option.getOrThrow(yield* projects.getById(first.projectId));
        assert.equal(project.title, "Pinball Stats");
        assert.equal(project.workspaceRoot, first.workspaceRoot);

        const readme = yield* fileSystem.readFileString(
          path.join(first.workspaceRoot, "README.md"),
        );
        assert.include(readme, "# Pinball Stats");
        assert.include(readme, `src="assets/icon.svg"`);
        const icon = yield* fileSystem.readFileString(
          path.join(first.workspaceRoot, "assets", "icon.svg"),
        );
        assert.include(icon, ">PS</text>");
        assert.equal(
          yield* gitOutput(first.workspaceRoot, ["log", "--format=%s"]),
          "Initial commit",
        );
        assert.equal(
          yield* gitOutput(first.workspaceRoot, ["rev-parse", "--abbrev-ref", "HEAD"]),
          "main",
        );
        assert.equal(yield* gitOutput(first.workspaceRoot, ["status", "--porcelain"]), "");

        // The first project still owns its path after its folder is deleted from disk.
        yield* fileSystem.remove(first.workspaceRoot, { recursive: true });
        const third = yield* folders.createNamedProject({ name: "Pinball Stats" });
        assert.equal(third.workspaceRoot, path.join(root, "pinball-stats-3"));
        assert.isFalse(yield* fileSystem.exists(first.workspaceRoot));
      }),
    ),
  ),
);

it.effect("keeps a named project and reports why when Git cannot commit", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      {},
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const projects = yield* ProjectService.ProjectService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fileSystem.writeFileString(
          path.join(baseDir, "no-identity.gitconfig"),
          "[user]\n\tuseConfigOnly = true\n",
        );
        (yield* HostProcess.Environment).GIT_CONFIG_GLOBAL = path.join(
          baseDir,
          "no-identity.gitconfig",
        );

        const result = yield* folders.createNamedProject({ name: "No Identity" });

        assert.include(result.commitError ?? "", "no name or email");
        assert.isTrue(Option.isSome(yield* projects.getById(result.projectId)));
        assert.isTrue(yield* fileSystem.exists(path.join(result.workspaceRoot, "README.md")));
        assert.isTrue(yield* fileSystem.exists(path.join(result.workspaceRoot, ".git")));
      }),
    ),
  ),
);

it.effect(
  "removes an unowned named project folder on interrupt before commit so retry reuses the slug",
  () =>
    Effect.gen(function* () {
      const entered = yield* Deferred.make<void>();
      let attempts = 0;
      yield* withScratch(
        ({ baseDir }) =>
          withGitEnv(
            TEST_IDENTITY,
            Effect.gen(function* () {
              const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
              const fileSystem = yield* FileSystem.FileSystem;
              const path = yield* Path.Path;
              const expectedFolder = path.resolve(baseDir, "projects", "pinball-stats");

              const fiber = yield* folders
                .createNamedProject({ name: "Pinball Stats" })
                .pipe(Effect.forkChild);
              yield* Deferred.await(entered);
              yield* Fiber.interrupt(fiber);

              const exit = yield* Fiber.await(fiber);
              assert.isTrue(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
              assert.isFalse(yield* fileSystem.exists(expectedFolder));

              const retried = yield* folders.createNamedProject({ name: "Pinball Stats" });
              assert.equal(retried.workspaceRoot, expectedFolder);
              assert.isTrue(yield* fileSystem.exists(expectedFolder));
            }),
          ),
        {
          projects: (real) => ({
            ...real,
            create: (input) => {
              attempts += 1;
              return attempts === 1
                ? Deferred.succeed(entered, undefined).pipe(Effect.andThen(Effect.never))
                : real.create(input);
            },
          }),
        },
      );
    }),
);

it.effect("preserves an owned named project folder when interrupted after commit", () =>
  Effect.gen(function* () {
    const committed = yield* Deferred.make<void>();
    yield* withScratch(
      ({ baseDir }) =>
        withGitEnv(
          TEST_IDENTITY,
          Effect.gen(function* () {
            const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
            const projects = yield* ProjectService.ProjectService;
            const fileSystem = yield* FileSystem.FileSystem;
            const path = yield* Path.Path;
            const expectedFolder = path.resolve(baseDir, "projects", "pinball-stats");

            const fiber = yield* folders
              .createNamedProject({ name: "Pinball Stats" })
              .pipe(Effect.forkChild);
            yield* Deferred.await(committed);
            yield* Fiber.interrupt(fiber);

            const exit = yield* Fiber.await(fiber);
            assert.isTrue(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause));
            assert.isTrue(yield* fileSystem.exists(expectedFolder));
            assert.isTrue(Option.isSome(yield* projects.getByWorkspaceRoot(expectedFolder)));
          }),
        ),
      {
        projects: (real) => ({
          ...real,
          create: (input) =>
            real.create(input).pipe(
              Effect.tap(() => Deferred.succeed(committed, undefined)),
              Effect.andThen(Effect.never),
            ),
        }),
      },
    );
  }),
);

it.effect("gives each Learn course its own folder and commits its history as Heurel", () =>
  withScratch(({ baseDir }) =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const projects = yield* ProjectService.ProjectService;
        const history = yield* LearnGitHistory.LearnGitHistory;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = path.resolve(baseDir, "learn");

        const first = yield* folders.createLearnCourse({ title: "Rust Ownership Basics" });
        const second = yield* folders.createLearnCourse({ title: "rust ownership basics" });
        assert.equal(first.workspaceRoot, path.join(root, "rust-ownership-basics"));
        assert.equal(second.workspaceRoot, path.join(root, "rust-ownership-basics-2"));
        assert.isUndefined(first.historyError);
        const project = Option.getOrThrow(yield* projects.getById(first.projectId));
        assert.equal(project.title, "Rust Ownership Basics");

        const course = first.workspaceRoot;
        const log = () => gitOutput(course, ["log", "--format=%s|%an <%ae>|%cn <%ce>"]);
        assert.equal(yield* gitOutput(course, ["rev-parse", "--abbrev-ref", "HEAD"]), "master");
        assert.equal(
          yield* log(),
          "learn(init): Rust Ownership Basics|Heurel <heurel@local>|Heurel <heurel@local>",
        );

        const write = (relative: string, text: string) =>
          Effect.gen(function* () {
            const file = path.join(course, ...relative.split("/"));
            yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
            yield* fileSystem.writeFileString(file, text);
          });
        yield* write(
          "course/tree.json",
          JSON.stringify({ nodes: [{ slug: "moves", kind: "article" }] }),
        );
        yield* write("course/nodes/moves/material.md", "# Moves\n");
        yield* write(".heurel-learn/progress.json", "{}");
        yield* write(`${LEGACY_LEARN_DATA_DIR}/progress.json`, "{}");
        yield* write(".env", "TOKEN=secret\n");
        yield* write("screenshots/check.png", "png");
        yield* write("draft.tmp", "temp");

        const planned = yield* history.commitChanges({ workspaceRoot: course, trigger: "turn" });
        assert.deepStrictEqual(planned, {
          _tag: "Committed",
          kind: "plan",
          message: "learn(plan): moves, tree",
        });
        assert.equal(
          yield* gitOutput(course, ["ls-files"]),
          [".gitignore", "course/nodes/moves/material.md", "course/tree.json"].join("\n"),
        );

        yield* write("course/nodes/moves/material.md", "# Moves, fixed\n");
        assert.deepStrictEqual(
          yield* history.commitChanges({ workspaceRoot: course, trigger: "turn" }),
          { _tag: "Committed", kind: "repair", message: "learn(repair): moves" },
        );
        yield* write("notes.md", "my notes\n");
        assert.deepStrictEqual(
          yield* history.commitChanges({ workspaceRoot: course, trigger: "check" }),
          { _tag: "Committed", kind: "progress", message: "learn(progress): notes.md" },
        );
        // Writing lesson ids changed the map only, so other changes wait for their own commit.
        yield* write("course/tree.json", JSON.stringify({ nodes: [{ slug: "moves", id: "a" }] }));
        yield* write("notes.md", "my longer notes\n");
        assert.deepStrictEqual(
          yield* history.commitChanges({ workspaceRoot: course, trigger: "ids" }),
          { _tag: "Committed", kind: "update", message: "learn(update): tree" },
        );
        assert.deepStrictEqual(
          yield* history.commitChanges({ workspaceRoot: course, trigger: "check" }),
          { _tag: "Committed", kind: "progress", message: "learn(progress): notes.md" },
        );
        assert.deepStrictEqual(
          yield* history.commitChanges({ workspaceRoot: course, trigger: "resume" }),
          { _tag: "Clean" },
        );

        yield* git(course, ["switch", "-c", "manual"]);
        yield* write("notes.md", "manual edit");
        const offBranch = yield* Effect.flip(
          history.commitChanges({ workspaceRoot: course, trigger: "turn" }),
        );
        assert.equal(offBranch._tag, "LearnHistoryError");
        assert.equal(yield* gitOutput(course, ["branch", "--show-current"]), "manual");
        yield* git(course, ["switch", "master"]);

        // Work the learner staged is theirs to commit.
        yield* write("staged.md", "mine\n");
        yield* git(course, ["add", "staged.md"]);
        const refused = yield* Effect.flip(
          history.commitChanges({ workspaceRoot: course, trigger: "check" }),
        );
        assert.equal(refused._tag, "LearnHistoryError");
        assert.equal(yield* gitOutput(course, ["diff", "--cached", "--name-only"]), "staged.md");

        const named = yield* folders.createNamedProject({ name: "Not A Course" });
        yield* fileSystem.writeFileString(path.join(named.workspaceRoot, "extra.md"), "x");
        assert.deepStrictEqual(
          yield* history.commitChanges({ workspaceRoot: named.workspaceRoot, trigger: "turn" }),
          { _tag: "Unmanaged" },
        );
        assert.equal(yield* gitOutput(course, ["rev-list", "--count", "HEAD"]), "6");
      }),
    ),
  ),
);

it.effect("saves a course again after a save was cut off, but never while Git runs", () => {
  let running = "";
  return withScratch(
    () =>
      withGitEnv(
        TEST_IDENTITY,
        Effect.gen(function* () {
          const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
          const history = yield* LearnGitHistory.LearnGitHistory;
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const { workspaceRoot } = yield* folders.createLearnCourse({ title: "Cut Off" });
          const at = (file: string) => path.join(workspaceRoot, file);
          const commit = history.commitChanges({ workspaceRoot, trigger: "check" });
          const locks = [".git/index.lock", ".git/HEAD.lock", ".git/refs/heads/master.lock"];

          // A save killed after `git add`, during `git commit`.
          yield* fileSystem.writeFileString(at("notes.md"), "mine\n");
          yield* git(workspaceRoot, ["add", "notes.md"]);
          yield* fileSystem.writeFileString(at(".git/heurel-saving"), "notes.md\0");
          for (const lock of locks) yield* fileSystem.writeFileString(at(lock), "");

          // Any Git older than the lock may own it.
          for (const line of [
            "Wed Jan  1 00:00:00 2020 /usr/bin/git add .",
            "Wed Jan  1 00:00:00 2020 /Applications/GitHub Desktop.app/git/bin/git commit",
            "Wed Jan  1 00:00:00 2020 git commit -m fix git fsmonitor--daemon",
            "git status",
          ]) {
            running = `Wed Jan  1 00:00:00 2020 /sbin/init\n${line}\n`;
            assert.include((yield* Effect.flip(commit)).message, "may still be running");
          }
          for (const lock of locks) assert.isTrue(yield* fileSystem.exists(at(lock)));

          running = [
            "Wed Jan  1 00:00:00 2020 git fsmonitor--daemon run --detach",
            "Wed Jan  1 00:00:00 2020 /opt/github-desktop",
            "Thu Jan  1 00:00:00 2099 git status",
          ].join("\n");
          assert.deepStrictEqual(yield* commit, {
            _tag: "Committed",
            kind: "progress",
            message: "learn(progress): notes.md",
          });
          assert.isFalse(yield* fileSystem.exists(at(".git/heurel-saving")));

          // Without a cut-off save of Heurel, a lock belongs to someone else.
          yield* fileSystem.writeFileString(at("notes.md"), "longer\n");
          for (const lock of locks) {
            yield* fileSystem.writeFileString(at(lock), "");
            assert.include((yield* Effect.flip(commit)).message, "operation is in progress");
            assert.isTrue(yield* fileSystem.exists(at(lock)));
            yield* fileSystem.remove(at(lock));
          }

          // Only what the save staged is undone, not what the learner staged. A note that was
          // itself cut off names nothing, and undoes nothing.
          yield* fileSystem.writeFileString(at("theirs.md"), "staged by the learner\n");
          yield* git(workspaceRoot, ["add", "notes.md", "theirs.md"]);
          for (const note of ["notes.md\0", "", "\0\0", "theirs.m"]) {
            yield* fileSystem.writeFileString(at(".git/heurel-saving"), note);
            assert.include((yield* Effect.flip(commit)).message, "1 staged change(s)");
            assert.isFalse(yield* fileSystem.exists(at(".git/heurel-saving")));
          }
          assert.equal(
            yield* gitOutput(workspaceRoot, ["diff", "--cached", "--name-only"]),
            "theirs.md",
          );
        }),
      ),
    { runningProcesses: () => running },
  );
});

it.effect("finishes the running course save before a stop and starts no new one", () =>
  Effect.gen(function* () {
    const committing = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    let isPaused = false;
    yield* withScratch(
      () =>
        withGitEnv(
          TEST_IDENTITY,
          Effect.gen(function* () {
            const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
            const history = yield* LearnGitHistory.LearnGitHistory;
            const fileSystem = yield* FileSystem.FileSystem;
            const path = yield* Path.Path;
            const [first, second] = yield* Effect.forEach(["First", "Second"], (title) =>
              Effect.gen(function* () {
                const { workspaceRoot } = yield* folders.createLearnCourse({ title });
                yield* fileSystem.writeFileString(path.join(workspaceRoot, "notes.md"), "mine\n");
                return history.commitChanges({ workspaceRoot, trigger: "check" });
              }),
            );
            isPaused = true;
            const running = yield* Effect.forkChild(first!);
            yield* Deferred.await(committing);
            const stop = yield* Effect.forkChild(history.finishSaves, { startImmediately: true });
            const rejected = yield* Effect.exit(second!);
            const stoppedEarly = stop.pollUnsafe();
            yield* Deferred.succeed(release, undefined);
            assert.isTrue(
              Exit.isFailure(rejected) &&
                Cause.pretty(rejected.cause).includes("Heurel is stopping"),
            );
            assert.isUndefined(stoppedEarly);
            yield* Fiber.join(stop);
            assert.equal((yield* Fiber.join(running))._tag, "Committed");
          }),
        ),
      {
        runningProcesses: () => "",
        beforeCourseCommit: Effect.suspend(() => {
          if (!isPaused) return Effect.void;
          isPaused = false;
          return Deferred.succeed(committing, undefined).pipe(
            Effect.andThen(Deferred.await(release)),
          );
        }),
      },
    );
  }),
);

it.effect("drains an accepted background save through its lesson ID commit on stop", () =>
  withScratch(() =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const history = yield* LearnGitHistory.LearnGitHistory;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { workspaceRoot } = yield* folders.createLearnCourse({ title: "Last save" });
        const course = path.join(workspaceRoot, "course");
        const tree = path.join(course, "tree.json");
        yield* fileSystem.makeDirectory(course);
        const before = JSON.stringify({ nodes: [{ slug: "moves" }] });
        const after = JSON.stringify({ nodes: [{ slug: "moves", id: "a" }] });
        yield* fileSystem.writeFileString(tree, before);
        yield* history.commitInBackground({
          workspaceRoot,
          trigger: "turn",
          writeLessonIds: fileSystem
            .writeFileString(tree, after)
            .pipe(Effect.orDie, Effect.as(true)),
        });
        yield* history.finishSaves;
        assert.equal(yield* gitOutput(workspaceRoot, ["show", "HEAD~1:course/tree.json"]), before);
        assert.equal(yield* gitOutput(workspaceRoot, ["show", "HEAD:course/tree.json"]), after);
        const late = yield* Effect.flip(folders.createLearnCourse({ title: "Too Late" }));
        assert.equal(late._tag, "NamedProjectCreateError");
        assert.isFalse(yield* fileSystem.exists(path.join(history.coursesRoot, "too-late")));
      }),
    ),
  ),
);

it.effect("takes over the history of an older course and leaves likely secrets out", () =>
  withScratch(() =>
    withGitEnv(
      TEST_IDENTITY,
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const history = yield* LearnGitHistory.LearnGitHistory;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const makeOlderCourse = Effect.fnUntraced(function* (name: string) {
          const { workspaceRoot } = yield* folders.createNamedProject({ name });
          const write = Effect.fnUntraced(function* (relative: string, text: string) {
            const file = path.join(workspaceRoot, ...relative.split("/"));
            yield* fileSystem.makeDirectory(path.dirname(file), { recursive: true });
            yield* fileSystem.writeFileString(file, text);
          });
          yield* git(workspaceRoot, ["branch", "-M", "master"]);
          yield* write(
            "course/tree.json",
            '{"title":"Moves","nodes":[{"slug":"moves","title":"Moves","kind":"article"}]}',
          );
          yield* write("course/nodes/moves/material.md", "# Moves\n");
          const commit = history.commitChanges({ workspaceRoot, trigger: "resume" });
          return { workspaceRoot, write, commit };
        });

        const { workspaceRoot, write, commit } = yield* makeOlderCourse("Older Course");
        const firstCommit = yield* gitOutput(workspaceRoot, ["rev-parse", "HEAD"]);
        yield* write("exercises/moves/index.mjs", "export {};\n");
        yield* write("exercises/moves/config.json", '{"apiKey": "q8Zr41LmXv07TbNc"}\n');
        yield* write("exercises/moves/dist/index.js", "built\n");
        yield* write("course/nodes/build/material.md", "# Build\n");
        yield* write(".env", "A=b\n");
        yield* write(".heurel-learn/progress.sqlite", "progress");
        yield* write("README.md", "my own edit\n");

        assert.deepStrictEqual(yield* commit, {
          _tag: "Committed",
          kind: "update",
          message: "learn(update): build, moves, tree",
          leftOut: [".env", "exercises/moves/config.json", "exercises/moves/dist/"],
        });
        assert.equal(yield* gitOutput(workspaceRoot, ["rev-parse", "HEAD~1"]), firstCommit);
        assert.equal(
          yield* gitOutput(workspaceRoot, ["show", "--format=", "--name-only", "HEAD"]),
          [
            "course/nodes/build/material.md",
            "course/nodes/moves/material.md",
            "course/tree.json",
            "exercises/moves/index.mjs",
          ].join("\n"),
        );
        assert.equal(yield* gitOutput(workspaceRoot, ["diff", "--name-only"]), "README.md");

        // From now on it is saved like any other course, and the secret still stays out.
        yield* write("course/nodes/moves/material.md", "# Moves, longer\n");
        assert.deepStrictEqual(yield* commit, {
          _tag: "Committed",
          kind: "update",
          message: "learn(update): README.md, moves",
          leftOut: ["exercises/moves/config.json"],
        });
        assert.deepStrictEqual(yield* commit, {
          _tag: "Clean",
          leftOut: ["exercises/moves/config.json"],
        });

        const own = yield* makeOlderCourse("Own History");
        yield* git(own.workspaceRoot, [
          "-c",
          "user.name=Me",
          "-c",
          "user.email=me@test.com",
          "commit",
          "--allow-empty",
          "-m",
          "mine",
        ]);
        assert.deepStrictEqual(yield* own.commit, { _tag: "Unmanaged" });

        const busy = yield* makeOlderCourse("Busy");
        yield* busy.write(".git/index.lock", "");
        assert.include((yield* Effect.flip(busy.commit)).message, "operation is in progress");
      }),
    ),
  ),
);
