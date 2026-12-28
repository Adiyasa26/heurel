// oxlint-disable-next-line effecttsgo/node-builtin-import -- test fixture writes staged course files directly
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { OrchestrationV2DomainEvent } from "@heurel/contracts/orchestrationV2";
import type { Project } from "@heurel/contracts/project";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS, type ProjectSettingsOverrides } from "@heurel/contracts/settings";
import type { ProviderInstance } from "@heurel/provider-core/server/driver";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { makeLearnChatFixtures } from "../../testkit/learnChatFixtures.ts";
import * as ServerConfig from "../config.ts";
import * as PublicPage from "../net/PublicPage.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as FirecrawlLocal from "../webReader/FirecrawlLocal.ts";
import * as LearnChapterWriter from "./LearnChapterWriter.ts";
import * as LearnChats from "./LearnChats.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import * as LearnDraftService from "./LearnDraftService.ts";
import { LearnStorageError } from "./LearnErrors.ts";
import * as LearnGitHistory from "./LearnGitHistory.ts";
import * as LearnHistoryReactor from "./LearnHistoryReactor.ts";
import * as LearnIntakeService from "./LearnIntakeService.ts";
import * as LearnLibraryService from "./LearnLibraryService.ts";
import * as LearnMapIds from "./LearnMapIds.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnOverlayService from "./LearnOverlayService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";

const platformLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

const defaultModel: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-default",
};
const codexModel: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-test",
};

interface AgentStub {
  readonly instanceId: string;
  readonly driver: string;
  readonly models: ReadonlyArray<string>;
  readonly ready?: boolean;
}

const agentInstance = (agent: AgentStub) =>
  ({
    instanceId: ProviderInstanceId.make(agent.instanceId),
    driverKind: agent.driver,
    enabled: true,
    snapshot: {
      getSnapshot: Effect.succeed({
        instanceId: agent.instanceId,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: agent.ready === false ? "unauthenticated" : "authenticated" },
        models: agent.models.map((slug) => ({ slug })),
      }),
    },
  }) as unknown as ProviderInstance;

const defaultAgents: ReadonlyArray<AgentStub> = [
  { instanceId: "claudeAgent", driver: "claudeAgent", models: ["claude-default"] },
  { instanceId: "codex", driver: "codex", models: ["gpt-test"] },
];

const writeStagedCourse = (
  workspaceRoot: string,
  options: {
    readonly courseUid: string;
    readonly courseId: string;
    readonly title?: string;
    readonly functionsTitle?: string;
    readonly writtenSlugs?: ReadonlyArray<string>;
  },
) => {
  const title = options.title ?? "TypeScript Basics";
  const written = new Set(options.writtenSlugs ?? ["vars"]);
  NodeFS.mkdirSync(`${workspaceRoot}/course/nodes`, { recursive: true });
  NodeFS.mkdirSync(`${workspaceRoot}/.heurel-learn`, { recursive: true });
  NodeFS.writeFileSync(
    `${workspaceRoot}/.heurel-learn/identity.json`,
    JSON.stringify({
      version: 2,
      courseUid: options.courseUid,
      courseId: options.courseId,
      createdAt: "2026-12-27T00:00:00.000Z",
    }),
  );
  NodeFS.writeFileSync(
    `${workspaceRoot}/course/tree.json`,
    JSON.stringify({
      version: 1,
      title,
      goal: "Learn TypeScript",
      clusters: [
        { id: "basics", title: "Variables", color: "blue" },
        { id: "functions", title: options.functionsTitle ?? "Functions", color: "amber" },
        { id: "closures", title: "Closures", color: "emerald" },
      ],
      nodes: [
        { slug: "vars", title: "Variables", kind: "article", cluster: "basics", prerequisites: [] },
        {
          slug: "fn-intro",
          title: "Intro to functions",
          kind: "article",
          cluster: "functions",
          prerequisites: ["vars"],
        },
        {
          slug: "fn-types",
          title: "Function types",
          kind: "article",
          cluster: "functions",
          prerequisites: ["fn-intro"],
        },
        {
          slug: "closure-basics",
          title: "Closures",
          kind: "article",
          cluster: "closures",
          prerequisites: ["fn-types"],
        },
      ],
    }),
  );
  for (const slug of written) {
    NodeFS.mkdirSync(`${workspaceRoot}/course/nodes/${slug}`, { recursive: true });
    NodeFS.writeFileSync(
      `${workspaceRoot}/course/nodes/${slug}/material.md`,
      `---\ntitle: ${slug}\nkind: article\n---\n\n# ${slug}\n\nExplanation for ${slug}.\n`,
    );
  }
};

interface LaunchRecord {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly modelSelection: ModelSelection;
  readonly runtimeMode: string;
  readonly title: string;
  readonly message: string;
}

const makeHarness = (
  baseDir: string,
  options: {
    readonly agents?: ReadonlyArray<AgentStub>;
    readonly defaultModelSelection?: ModelSelection;
    readonly projectDisabledInstances?: Readonly<Record<string, ReadonlyArray<string>>>;
    readonly projectSettingsOverrides?: Readonly<Record<string, ProjectSettingsOverrides>>;
    readonly onLaunch?: (input: {
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly modelSelection: ModelSelection;
    }) => Effect.Effect<void, LearnStorageError>;
    readonly gitExecute?: (input: {
      readonly cwd: string;
      readonly args: ReadonlyArray<string>;
    }) => Effect.Effect<{
      readonly exitCode: number;
      readonly stdout: string;
      readonly stderr: string;
    }>;
    readonly historyLayer?: Layer.Layer<LearnGitHistory.LearnGitHistory>;
  } = {},
) => {
  const projects = new Map<string, string>();
  const launches: Array<LaunchRecord> = [];
  const chats = makeLearnChatFixtures();

  const projectService = Layer.succeed(ProjectService.ProjectService, {
    listPage: () =>
      Effect.succeed({
        projects: [...projects].map(
          ([id, workspaceRoot]) => ({ id, workspaceRoot }) as unknown as Project,
        ),
        nextCursor: null,
      }),
    getByWorkspaceRoot: (workspaceRoot: string) => {
      const target = LearnRegistryRepository.learnRegistryPathKey(workspaceRoot);
      const found = [...projects].find(
        ([, root]) => LearnRegistryRepository.learnRegistryPathKey(root) === target,
      );
      return Effect.succeed(
        found
          ? Option.some({ id: found[0], workspaceRoot: found[1] } as unknown as Project)
          : Option.none(),
      );
    },
    getById: (projectId: string) =>
      Effect.succeed(
        projects.has(projectId)
          ? Option.some({
              id: projectId,
              workspaceRoot: projects.get(projectId),
            } as unknown as Project)
          : Option.none(),
      ),
    create: (input: { readonly projectId: ProjectId; readonly workspaceRoot: string }) => {
      projects.set(input.projectId, input.workspaceRoot);
      return Effect.succeed({
        id: input.projectId,
        workspaceRoot: input.workspaceRoot,
      } as unknown as Project);
    },
    delete: (input: { readonly projectId: ProjectId }) => {
      projects.delete(input.projectId);
      return Effect.succeed({ id: input.projectId } as unknown as Project);
    },
  } as unknown as ProjectService.ProjectService["Service"]);

  const folders = Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
    isScratchProject: () => Effect.succeed(false),
  } as unknown as ManagedProjectFolders.ManagedProjectFolders["Service"]);

  const threadLaunch = Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
    launch: (input: {
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly title: string;
      readonly modelSelection: ModelSelection;
      readonly runtimeMode: string;
      readonly initialMessage?: { readonly text: string };
    }) =>
      Effect.gen(function* () {
        if (options.onLaunch !== undefined) {
          yield* options.onLaunch({
            threadId: input.threadId,
            projectId: input.projectId,
            modelSelection: input.modelSelection,
          });
        } else {
          chats.add(input.threadId, {
            projectId: input.projectId,
            modelSelection: input.modelSelection,
          });
        }
        launches.push({
          threadId: input.threadId,
          projectId: input.projectId,
          modelSelection: input.modelSelection,
          runtimeMode: input.runtimeMode,
          title: input.title,
          message: input.initialMessage?.text ?? "",
        });
      }),
  } as unknown as ThreadLaunchService.ThreadLaunchService["Service"]);

  const disabledOverrides =
    options.projectDisabledInstances === undefined
      ? {}
      : Object.fromEntries(
          Object.entries(options.projectDisabledInstances).map(([projectId, ids]) => [
            projectId,
            {
              providerInstances: Object.fromEntries(ids.map((id) => [id, { enabled: false }])),
            },
          ]),
        );
  const settings = ServerSettings.layerTest({
    ...DEFAULT_SERVER_SETTINGS,
    defaultModelSelection: options.defaultModelSelection ?? defaultModel,
    projectSettingsOverrides: {
      ...disabledOverrides,
      ...options.projectSettingsOverrides,
    },
  });
  const agents = (options.agents ?? defaultAgents).map(agentInstance);
  const providers = Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
    getInstance: (instanceId: string) =>
      Effect.succeed(agents.find((agent) => agent.instanceId === instanceId)),
    listInstances: Effect.succeed(agents),
  } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]);

  const git = Layer.succeed(GitVcsDriver.GitVcsDriver, {
    execute: (input: { readonly cwd: string; readonly args: ReadonlyArray<string> }) =>
      options.gitExecute !== undefined
        ? options.gitExecute(input)
        : Effect.succeed({ exitCode: 0, stdout: "", stderr: "" }),
  } as unknown as GitVcsDriver.GitVcsDriver["Service"]);

  const intake = Layer.succeed(LearnIntakeService.LearnIntakeService, {
    planWizard: () => Effect.die("unused"),
  } as unknown as LearnIntakeService.LearnIntakeService["Service"]);

  const textGeneration = Layer.succeed(TextGeneration.TextGeneration, {
    generateThreadTitle: () => Effect.succeed({ title: "Title" }),
  } as unknown as TextGeneration.TextGeneration["Service"]);

  const layer = Layer.mergeAll(
    LearnChapterWriter.layer,
    LearnLibraryService.layer,
    LearnDraftService.layer,
    LearnChats.layer,
    LearnMapIds.layer,
    LearnDraftRepository.layer,
    LearnOverlayService.layer,
  ).pipe(
    Layer.provideMerge(options.historyLayer ?? LearnGitHistory.layer),
    Layer.provideMerge(LearnMaterialService.layer),
    Layer.provideMerge(LearnService.layer),
    Layer.provideMerge(LearnRegistryRepository.layer),
    Layer.provide(PublicPage.layer),
    Layer.provide(FirecrawlLocal.layer.pipe(Layer.provide(FetchHttpClient.layer))),
    Layer.provideMerge(
      Layer.mergeAll(
        projectService,
        folders,
        chats.layer,
        threadLaunch,
        settings,
        providers,
        git,
        intake,
        textGeneration,
      ),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
    Layer.provideMerge(platformLayer),
  );

  return { layer, projects, launches, chats };
};

const withBaseDir = <A, E, R>(use: (baseDir: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-chapter-writer-" }),
    );
    return yield* use(baseDir);
  }).pipe(Effect.scoped, Effect.provide(platformLayer));

describe("LearnChapterWriter", () => {
  it.effect(
    "starts one writer for two concurrent clicks, auto-registers a direct-open course, and rejects stale stages",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const harness = makeHarness(baseDir);
          const courseRoot = `${baseDir}/learn/ts-course`;
          writeStagedCourse(courseRoot, { courseUid: "uid-1", courseId: "ts-course" });
          const projectId = ProjectId.make("proj-1");
          harness.projects.set(projectId, courseRoot);

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            const stage = "continue:fn-intro,fn-types";

            const streamEvents = yield* writer.stream.pipe(
              Stream.take(2),
              Stream.runCollect,
              Effect.forkChild,
            );

            // Two windows click Write now at the same time: one writer is created.
            const [first, second] = yield* Effect.all(
              [
                writer.start({ workspaceRoot: courseRoot, courseUid: "uid-1", stage }),
                writer.start({ workspaceRoot: courseRoot, courseUid: "uid-1", stage }),
              ],
              { concurrency: 2 },
            );
            expect(first._tag).toBe("Started");
            expect(second._tag).toBe("Started");
            if (first._tag === "Started" && second._tag === "Started") {
              expect(first.writing.threadId).toBe(second.writing.threadId);
              expect(first.writing.clusterTitle).toBe("Functions");
              expect(first.writing.slugs).toEqual(["fn-intro", "fn-types"]);
            }
            expect(harness.launches).toHaveLength(1);
            expect(harness.chats.chat(harness.launches[0]!.threadId).isAutoSettleOff).toBe(true);

            // Course was auto-registered and holds writing + authoringThreadIds.
            const entry = (yield* registry.list).find((item) => item.courseUid === "uid-1");
            expect(entry?.authoringThreadIds).toEqual([harness.launches[0]!.threadId]);

            // Stream received Snapshot then Upsert.
            const collected = [...(yield* Fiber.join(streamEvents))];
            expect(collected[0]?._tag).toBe("Snapshot");
            expect(collected[1]?._tag).toBe("Upsert");

            // Finish Functions, then request the old Functions stage -> Stale with Closures nextStage.
            writeStagedCourse(courseRoot, {
              courseUid: "uid-1",
              courseId: "ts-course",
              writtenSlugs: ["vars", "fn-intro", "fn-types"],
            });
            harness.chats.endRun(harness.launches[0]!.threadId, "completed");
            // Write now in the same second as the end of a run: follow runs first and sees Closures.
            const stale = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-1",
              stage,
            });
            expect(stale).toEqual({ _tag: "Stale", nextStage: "continue:closure-basics" });
            expect(harness.launches).toHaveLength(1);
            expect(harness.chats.chat(harness.launches[0]!.threadId).isAutoSettleOff).toBe(false);
          }).pipe(Effect.provide(harness.layer));
        }),
      ),
  );

  it.effect(
    "marks partial output unfinished, retries after closing old chat, and clears stopped when all lessons finished",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const harness = makeHarness(baseDir);
          const courseRoot = `${baseDir}/learn/ts-partial`;
          writeStagedCourse(courseRoot, { courseUid: "uid-partial", courseId: "ts-partial" });
          const projectId = ProjectId.make("proj-partial");
          harness.projects.set(projectId, courseRoot);

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            const stage = "continue:fn-intro,fn-types";

            const started = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-partial",
              stage,
            });
            expect(started._tag).toBe("Started");
            const firstThread =
              started._tag === "Started" ? started.writing.threadId : ThreadId.make("x");

            // Only 1 of 2 lessons written when the run ends -> unfinished.
            writeStagedCourse(courseRoot, {
              courseUid: "uid-partial",
              courseId: "ts-partial",
              writtenSlugs: ["vars", "fn-intro"],
            });
            harness.chats.endRun(firstThread, "completed");
            yield* writer.follow(firstThread);
            const unfinished = (yield* registry.list).find(
              (item) => item.courseUid === "uid-partial",
            );
            expect(unfinished?.writing?.ended?.outcome).toBe("unfinished");

            // Retry with updated remaining stage closes firstThread and launches a second writer.
            const retry = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-partial",
              stage: "continue:fn-types",
            });
            expect(retry._tag).toBe("Started");
            expect(harness.chats.chat(firstThread).isClosed).toBe(true);
            const secondThread =
              retry._tag === "Started" ? retry.writing.threadId : ThreadId.make("y");
            expect(secondThread).not.toBe(firstThread);

            // Stop in the exact second the last lesson finishes -> ready, nothing says "stopped".
            writeStagedCourse(courseRoot, {
              courseUid: "uid-partial",
              courseId: "ts-partial",
              writtenSlugs: ["vars", "fn-intro", "fn-types"],
            });
            harness.chats.endRun(secondThread, "completed");
            const stopResult = yield* writer.stop({
              workspaceRoot: courseRoot,
              courseUid: "uid-partial",
            });
            expect(stopResult.writing).toBeUndefined();
            const after = (yield* registry.list).find((item) => item.courseUid === "uid-partial");
            expect(after?.writing).toBeUndefined();
          }).pipe(Effect.provide(harness.layer));
        }),
      ),
  );

  it.effect(
    "rolls back record and authoringThreadIds on launch failure before thread creation, but keeps it if thread exists",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          let mode: "fail-before" | "fail-after" = "fail-before";
          const harness = makeHarness(baseDir, {
            onLaunch: ({ threadId, projectId, modelSelection }) =>
              Effect.gen(function* () {
                if (mode === "fail-after") {
                  harness.chats.add(threadId, { projectId, modelSelection });
                }
                return yield* new LearnStorageError({
                  operation: "write",
                  path: "launch",
                  cause: "boom",
                });
              }),
          });
          const courseRoot = `${baseDir}/learn/ts-crash`;
          writeStagedCourse(courseRoot, { courseUid: "uid-crash", courseId: "ts-crash" });
          harness.projects.set(ProjectId.make("proj-crash"), courseRoot);

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            const stage = "continue:fn-intro,fn-types";

            const failed = yield* Effect.flip(
              writer.start({ workspaceRoot: courseRoot, courseUid: "uid-crash", stage }),
            );
            expect(failed._tag).toBe("LearnStorageError");
            const afterFailBefore = (yield* registry.list).find(
              (item) => item.courseUid === "uid-crash",
            );
            expect(afterFailBefore?.writing).toBeUndefined();
            expect(afterFailBefore?.authoringThreadIds).toEqual([]);

            mode = "fail-after";
            const kept = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-crash",
              stage,
            });
            expect(kept._tag).toBe("Started");
            const afterFailAfter = (yield* registry.list).find(
              (item) => item.courseUid === "uid-crash",
            );
            expect(afterFailAfter?.writing).toBeDefined();
            expect(afterFailAfter?.authoringThreadIds).toHaveLength(1);
          }).pipe(Effect.provide(harness.layer));
        }),
      ),
  );

  it.effect(
    "waits for a hanging save in one course without blocking another, and lets staged Git files pass through",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const courseA = `${baseDir}/learn/course-a`;
          const courseB = `${baseDir}/learn/course-b`;
          writeStagedCourse(courseA, { courseUid: "uid-a", courseId: "course-a" });
          writeStagedCourse(courseB, { courseUid: "uid-b", courseId: "course-b" });
          // Mark both as managed Git repos so LearnGitHistory actually runs git on them.
          for (const root of [courseA, courseB]) {
            NodeFS.mkdirSync(`${root}/.git`, { recursive: true });
            NodeFS.writeFileSync(`${root}/.git/heurel-course`, "1\n");
          }
          const gateA = Deferred.makeUnsafe<void>();
          const startedA = Deferred.makeUnsafe<void>();
          const harness = makeHarness(baseDir, {
            gitExecute: ({ cwd, args }) =>
              Effect.gen(function* () {
                const isA = cwd.endsWith("course-a");
                const isB = cwd.endsWith("course-b");
                if (isA && args.includes("--show-current")) {
                  yield* Deferred.succeed(startedA, undefined);
                  yield* Deferred.await(gateA);
                }
                if (args.includes("--show-current")) {
                  return { exitCode: 0, stdout: "master\n", stderr: "" };
                }
                if (args.includes("--porcelain=v1")) {
                  // Course B has a staged change so its save fails — must still unblock whenSaved.
                  return isB
                    ? { exitCode: 0, stdout: "M  exercises/a.ts\0", stderr: "" }
                    : { exitCode: 0, stdout: "", stderr: "" };
                }
                return { exitCode: 0, stdout: "", stderr: "" };
              }),
          });
          harness.projects.set(ProjectId.make("proj-a"), courseA);
          harness.projects.set(ProjectId.make("proj-b"), courseB);

          yield* Effect.gen(function* () {
            const history = yield* LearnGitHistory.LearnGitHistory;
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const stage = "continue:fn-intro,fn-types";

            // Start a hanging save in course A and a failing staged-change save in course B.
            yield* history.commitInBackground({ workspaceRoot: courseA, trigger: "turn" });
            yield* Deferred.await(startedA);
            yield* history.commitInBackground({ workspaceRoot: courseB, trigger: "turn" });

            // Course A's start waits on its hanging save, while course B starts immediately!
            const fiberA = yield* Effect.forkChild(
              writer.start({ workspaceRoot: courseA, courseUid: "uid-a", stage }),
            );
            const resultB = yield* writer.start({
              workspaceRoot: courseB,
              courseUid: "uid-b",
              stage,
            });
            expect(resultB._tag).toBe("Started");
            expect(harness.launches).toHaveLength(1);

            // Releasing course A's save lets course A start.
            yield* Deferred.succeed(gateA, undefined);
            const resultA = yield* Fiber.join(fiberA);
            expect(resultA._tag).toBe("Started");
            expect(harness.launches).toHaveLength(2);
          }).pipe(Effect.provide(harness.layer));
        }),
      ),
  );

  it.effect("refuses when an older-app tutor or background task works in the course folder", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const harness = makeHarness(baseDir);
        const courseRoot = `${baseDir}/learn/ts-busy`;
        writeStagedCourse(courseRoot, { courseUid: "uid-busy", courseId: "ts-busy" });
        const projectId = ProjectId.make("proj-busy");
        harness.projects.set(projectId, courseRoot);
        const oldTutor = ThreadId.make("old-app-tutor");
        harness.chats.add(oldTutor, { projectId, initialStatus: "running" });

        yield* Effect.gen(function* () {
          const writer = yield* LearnChapterWriter.LearnChapterWriter;
          const stage = "continue:fn-intro,fn-types";

          const busyRun = yield* Effect.flip(
            writer.start({ workspaceRoot: courseRoot, courseUid: "uid-busy", stage }),
          );
          expect(busyRun).toMatchObject({
            _tag: "LearnChapterWriteConflictError",
            reason: "tutor-busy",
          });

          // Run finishes, but background work stays active -> still refused.
          harness.chats.endRun(oldTutor, "completed");
          harness.chats.chat(oldTutor).pendingBackgroundTasks.push({ id: "bg-1" });
          const busyBg = yield* Effect.flip(
            writer.start({ workspaceRoot: courseRoot, courseUid: "uid-busy", stage }),
          );
          expect(busyBg).toMatchObject({
            _tag: "LearnChapterWriteConflictError",
            reason: "tutor-busy",
          });

          // Once background work clears, Write now succeeds.
          harness.chats.chat(oldTutor).pendingBackgroundTasks = [];
          const started = yield* writer.start({
            workspaceRoot: courseRoot,
            courseUid: "uid-busy",
            stage,
          });
          expect(started._tag).toBe("Started");
        }).pipe(Effect.provide(harness.layer));
      }),
    ),
  );

  it.effect(
    "enforces rename, pause, archive, delete, move, and duplicate rules while writing",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const harness = makeHarness(baseDir);
          const courseRoot = `${baseDir}/learn/ts-actions`;
          writeStagedCourse(courseRoot, { courseUid: "uid-act", courseId: "ts-actions" });
          const projectId = ProjectId.make("proj-act");
          harness.projects.set(projectId, courseRoot);

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const library = yield* LearnLibraryService.LearnLibraryService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            const stage = "continue:fn-intro,fn-types";

            const started = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-act",
              stage,
            });
            expect(started._tag).toBe("Started");
            const threadId =
              started._tag === "Started" ? started.writing.threadId : ThreadId.make("x");

            // Rename refused while writing.
            const renameBusy = yield* Effect.flip(
              library.renameCourse({ courseUid: "uid-act", title: "Renamed" }),
            );
            expect(renameBusy).toMatchObject({
              _tag: "LearnCourseConflictError",
              reason: "chapter-writing",
            });

            // Usage limit pauses the writer: ended stays undefined, rename STILL refused.
            harness.chats.endRun(threadId, "failed", {
              class: "usage_limit",
              message: "Limit reached",
              resetAt: null,
            });
            yield* writer.follow(threadId);
            const pausedEntry = (yield* registry.list).find((item) => item.courseUid === "uid-act");
            expect(pausedEntry?.writing?.ended).toBeUndefined();
            const renamePaused = yield* Effect.flip(
              library.renameCourse({ courseUid: "uid-act", title: "Renamed" }),
            );
            expect(renamePaused).toMatchObject({
              _tag: "LearnCourseConflictError",
              reason: "chapter-writing",
            });

            // Archive closes the chat and marks writing stopped; returned course reflects the updated writing.
            const archivedRow = yield* library.setCourseArchived({
              courseUid: "uid-act",
              archived: true,
            });
            expect(archivedRow.writing?.closedAt).toBeDefined();
            expect(archivedRow.writing?.ended?.outcome).toBe("stopped");
            expect(harness.chats.chat(threadId).isClosed).toBe(true);
            const startArchived = yield* Effect.flip(
              writer.start({ workspaceRoot: courseRoot, courseUid: "uid-act", stage }),
            );
            expect(startArchived).toMatchObject({
              _tag: "LearnChapterWriteConflictError",
              reason: "archived",
            });
            const renamed = yield* library.renameCourse({ courseUid: "uid-act", title: "Renamed" });
            expect(renamed.title).toBe("Renamed");

            // Unarchive, start again, then move folder -> marks moved, hides writing, closes chat, clears record.
            yield* library.setCourseArchived({ courseUid: "uid-act", archived: false });
            const started2 = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-act",
              stage,
            });
            expect(started2._tag).toBe("Started");
            const thread2 =
              started2._tag === "Started" ? started2.writing.threadId : ThreadId.make("y");
            const movedRoot = `${baseDir}/learn/ts-moved`;
            NodeFS.renameSync(courseRoot, movedRoot);
            harness.projects.set(projectId, movedRoot);

            const moveCleanupDone = yield* writer.stream.pipe(
              Stream.filter((event) => event._tag === "Removed" && event.courseUid === "uid-act"),
              Stream.take(2),
              Stream.runDrain,
              Effect.forkChild,
            );
            const snapshot = yield* library.listLibrary({});
            const movedRow = snapshot.courses.find((course) => course.courseUid === "uid-act");
            expect(movedRow?.writing).toBeUndefined();
            // Second Removed fires once finishMovedCourse closes the chat and clears the record.
            yield* Fiber.join(moveCleanupDone);
            const afterMove = (yield* registry.list).find((item) => item.courseUid === "uid-act");
            expect(harness.chats.chat(thread2).isClosed).toBe(true);
            expect(afterMove?.writing).toBeUndefined();

            // A copy at another folder with the same uid is refused as duplicate.
            const copyRoot = `${baseDir}/learn/ts-copy`;
            writeStagedCourse(copyRoot, { courseUid: "uid-act", courseId: "ts-actions" });
            const dupErr = yield* Effect.flip(
              writer.start({ workspaceRoot: copyRoot, courseUid: "uid-act", stage }),
            );
            expect(dupErr).toMatchObject({
              _tag: "LearnChapterWriteConflictError",
              reason: "duplicate",
            });

            // Paused writer can be deleted cleanly by deleteCourse (closing its chat first).
            const started3 = yield* writer.start({
              workspaceRoot: movedRoot,
              courseUid: "uid-act",
              stage,
            });
            expect(started3._tag).toBe("Started");
            const thread3 =
              started3._tag === "Started" ? started3.writing.threadId : ThreadId.make("z");
            harness.chats.endRun(thread3, "failed", {
              class: "usage_limit",
              message: "Limit reached",
              resetAt: null,
            });
            yield* writer.follow(thread3);
            yield* library.deleteCourse({ courseUid: "uid-act" });
            expect(harness.chats.chat(thread3).isClosed).toBe(true);
            expect(NodeFS.existsSync(movedRoot)).toBe(false);
          }).pipe(Effect.provide(harness.layer));
        }),
      ),
  );

  it.effect(
    "reuses the previous chapter's tutor when usable and falls back to project default otherwise",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const projectId = ProjectId.make("proj-tutor");
          const harness = makeHarness(baseDir, {
            defaultModelSelection: defaultModel,
            agents: [
              { instanceId: "claudeAgent", driver: "claudeAgent", models: ["claude-default"] },
              { instanceId: "codex", driver: "codex", models: ["gpt-test"] },
            ],
          });
          const courseRoot = `${baseDir}/learn/ts-tutor`;
          writeStagedCourse(courseRoot, { courseUid: "uid-tutor", courseId: "ts-tutor" });
          harness.projects.set(projectId, courseRoot);
          const chapter1 = ThreadId.make("chapter-1-thread");
          harness.chats.add(chapter1, {
            projectId,
            modelSelection: codexModel,
            initialStatus: "completed",
          });

          yield* Effect.gen(function* () {
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            yield* registry.modify((entries) =>
              Effect.succeed({
                next: [
                  ...entries,
                  {
                    ...LearnRegistryRepository.createLearnRegistryEntry({
                      courseUid: "uid-tutor",
                      courseId: "ts-tutor",
                      workspaceRoot: courseRoot,
                      projectId,
                      title: "TypeScript Basics",
                      at: "2026-12-27T00:00:00.000Z",
                    }),
                    authoringThreadIds: [chapter1],
                  },
                ],
                result: undefined,
              }),
            );
            const started = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-tutor",
              stage: "continue:fn-intro,fn-types",
            });
            expect(started._tag).toBe("Started");
            // Reused codexModel from chapter 1 rather than claude default.
            expect(harness.launches[0]?.modelSelection).toEqual(codexModel);
          }).pipe(Effect.provide(harness.layer));

          // Now disable codex for this project -> falls back to defaultModel.
          const fallbackHarness = makeHarness(baseDir, {
            defaultModelSelection: defaultModel,
            projectDisabledInstances: { [projectId]: ["codex"] },
          });
          fallbackHarness.projects.set(projectId, courseRoot);
          fallbackHarness.chats.add(chapter1, {
            projectId,
            modelSelection: codexModel,
            initialStatus: "completed",
          });
          writeStagedCourse(courseRoot, {
            courseUid: "uid-tutor",
            courseId: "ts-tutor",
            writtenSlugs: ["vars", "fn-intro", "fn-types"],
          });

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            yield* writer.reconcileOnStart;
            const started = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-tutor",
              stage: "continue:closure-basics",
            });
            expect(started._tag).toBe("Started");
            expect(fallbackHarness.launches[0]?.modelSelection).toEqual(defaultModel);
          }).pipe(Effect.provide(fallbackHarness.layer));
        }),
      ),
  );

  it.effect(
    "reconcileOnStart clears missing chats from both writing and authoringThreadIds, and hands over saves before clearing completed chapters",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const harness = makeHarness(baseDir);
          const rootGone = `${baseDir}/learn/ts-gone`;
          const rootDone = `${baseDir}/learn/ts-done`;
          writeStagedCourse(rootGone, { courseUid: "uid-gone", courseId: "ts-gone" });
          writeStagedCourse(rootDone, {
            courseUid: "uid-done",
            courseId: "ts-done",
            writtenSlugs: ["vars", "fn-intro", "fn-types"],
          });
          const doneThread = ThreadId.make("done-thread");
          const goneThread = ThreadId.make("gone-thread");
          harness.chats.add(doneThread, {
            projectId: ProjectId.make("proj-done"),
            initialStatus: "completed",
          });
          const commits: Array<{
            readonly workspaceRoot: string;
            readonly chapterSlugs?: ReadonlyArray<string>;
          }> = [];
          const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
          const engine = Layer.succeed(Orchestrator.OrchestratorV2, {
            streamReactorEvents: () => Stream.fromQueue(events),
          } as unknown as Orchestrator.OrchestratorV2["Service"]);
          const sink = Layer.succeed(EventSink.EventSinkV2, {
            latestSequence: () => Effect.succeed(0),
          } as unknown as EventSink.EventSinkV2["Service"]);

          yield* Effect.gen(function* () {
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* registry.modify(() =>
              Effect.succeed({
                next: [
                  {
                    ...LearnRegistryRepository.createLearnRegistryEntry({
                      courseUid: "uid-gone",
                      courseId: "ts-gone",
                      workspaceRoot: rootGone,
                      at: "2026-12-27T00:00:00.000Z",
                    }),
                    authoringThreadIds: [goneThread],
                    writing: {
                      stage: "continue:fn-intro,fn-types",
                      slugs: ["fn-intro", "fn-types"],
                      threadId: goneThread,
                      startedBy: "learner",
                      startedAt: "2026-12-27T00:00:00.000Z",
                    },
                  },
                  {
                    ...LearnRegistryRepository.createLearnRegistryEntry({
                      courseUid: "uid-done",
                      courseId: "ts-done",
                      workspaceRoot: rootDone,
                      at: "2026-12-27T00:00:00.000Z",
                    }),
                    authoringThreadIds: [doneThread],
                    writing: {
                      stage: "continue:fn-intro,fn-types",
                      slugs: ["fn-intro", "fn-types"],
                      threadId: doneThread,
                      startedBy: "learner",
                      startedAt: "2026-12-27T00:00:00.000Z",
                    },
                  },
                ],
                result: undefined,
              }),
            );
          }).pipe(Effect.provide(harness.layer));

          // Restart against the same baseDir with a recording LearnGitHistory to verify save handoff order.
          const recordingHistory = Layer.succeed(LearnGitHistory.LearnGitHistory, {
            coursesRoot: `${baseDir}/learn`,
            initCourse: () => Effect.void,
            commitChanges: () => Effect.succeed({ _tag: "Clean" as const }),
            commitInBackground: (input) =>
              Effect.sync(() => {
                commits.push({
                  workspaceRoot: input.workspaceRoot,
                  ...(input.chapterSlugs === undefined ? {} : { chapterSlugs: input.chapterSlugs }),
                });
              }),
            whenSaved: () => Effect.void,
            hasPendingSave: () => Effect.succeed(false),
            finishSaves: Effect.void,
          });
          const restartHarness = makeHarness(baseDir, { historyLayer: recordingHistory });
          restartHarness.chats.add(doneThread, {
            projectId: ProjectId.make("proj-done"),
            initialStatus: "completed",
          });
          const restartLayer = LearnHistoryReactor.layer.pipe(
            Layer.provideMerge(restartHarness.layer),
            Layer.provide(Layer.merge(engine, sink)),
          );

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* writer.reconcileOnStart;
            const list = yield* registry.list;
            const gone = list.find((item) => item.courseUid === "uid-gone");
            expect(gone?.writing).toBeUndefined();
            expect(gone?.authoringThreadIds).toEqual([]);
            const done = list.find((item) => item.courseUid === "uid-done");
            expect(done?.writing).toBeUndefined();
            expect(done?.authoringThreadIds).toEqual([doneThread]);
            // Even after reconcileOnStart clears `writing`, chapterForThread remembers the chapter slugs
            // so a replayed `run.updated(completed)` event still excludes other chapters' exercises.
            expect(yield* writer.chapterForThread(doneThread)).toEqual(["fn-intro", "fn-types"]);
            expect(commits).toContainEqual({
              workspaceRoot: rootDone,
              chapterSlugs: ["fn-intro", "fn-types"],
            });

            // Live reactor event on a completed chapter-writer run passes chapterSlugs and clears writing.
            const liveRoot = `${baseDir}/learn/ts-live`;
            writeStagedCourse(liveRoot, { courseUid: "uid-live", courseId: "ts-live" });
            const liveProjectId = ProjectId.make("proj-live");
            restartHarness.projects.set(liveProjectId, liveRoot);
            const liveStarted = yield* writer.start({
              workspaceRoot: liveRoot,
              courseUid: "uid-live",
              stage: "continue:fn-intro,fn-types",
            });
            expect(liveStarted._tag).toBe("Started");
            const liveThread =
              liveStarted._tag === "Started" ? liveStarted.writing.threadId : ThreadId.make("z");
            const cleared = yield* writer.stream.pipe(
              Stream.filter((event) => event._tag === "Removed" && event.courseUid === "uid-live"),
              Stream.runHead,
              Effect.forkChild,
            );
            writeStagedCourse(liveRoot, {
              courseUid: "uid-live",
              courseId: "ts-live",
              writtenSlugs: ["vars", "fn-intro", "fn-types"],
            });
            restartHarness.chats.endRun(liveThread, "completed");
            yield* Queue.offer(events, {
              type: "run.updated",
              threadId: liveThread,
              payload: { id: "run-live-1", status: "completed" },
            } as unknown as OrchestrationV2DomainEvent);
            expect(Option.isSome(yield* Fiber.join(cleared))).toBe(true);
            expect(commits).toContainEqual({
              workspaceRoot: liveRoot,
              chapterSlugs: ["fn-intro", "fn-types"],
            });
          }).pipe(Effect.provide(restartLayer));
        }),
      ),
  );

  it.effect("serializes renameCourse and start through the same per-course lock", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const harness = makeHarness(baseDir);
        const courseRoot = `${baseDir}/learn/ts-race`;
        writeStagedCourse(courseRoot, { courseUid: "uid-race", courseId: "ts-race" });
        const projectId = ProjectId.make("proj-race");
        harness.projects.set(projectId, courseRoot);

        yield* Effect.gen(function* () {
          const library = yield* LearnLibraryService.LearnLibraryService;
          const writer = yield* LearnChapterWriter.LearnChapterWriter;
          yield* library.listLibrary({});

          const [renameOutcome, startOutcome] = yield* Effect.all(
            [
              Effect.result(library.renameCourse({ courseUid: "uid-race", title: "Renamed Race" })),
              writer.start({
                workspaceRoot: courseRoot,
                courseUid: "uid-race",
                stage: "continue:fn-intro,fn-types",
              }),
            ],
            { concurrency: 2 },
          );
          expect(startOutcome._tag).toBe("Started");
          if (renameOutcome._tag === "Failure") {
            expect(renameOutcome.failure).toMatchObject({
              _tag: "LearnCourseConflictError",
              reason: "chapter-writing",
            });
          } else {
            expect(renameOutcome.success.title).toBe("Renamed Race");
            expect(harness.launches[0]?.message).toContain("Renamed Race");
          }
        }).pipe(Effect.provide(harness.layer));
      }),
    ),
  );

  it.effect(
    "retry after stop or unfinished helper reaches Step 7 to close the previous writer instead of refusing as tutor-busy",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const harness = makeHarness(baseDir);
          const courseRoot = `${baseDir}/learn/ts-retry-helper`;
          writeStagedCourse(courseRoot, {
            courseUid: "uid-retry-helper",
            courseId: "ts-retry-helper",
          });
          const projectId = ProjectId.make("proj-retry-helper");
          harness.projects.set(projectId, courseRoot);

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const first = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-retry-helper",
              stage: "continue:fn-intro,fn-types",
            });
            expect(first._tag).toBe("Started");
            const firstThread =
              first._tag === "Started" ? first.writing.threadId : ThreadId.make("z");

            // Add a lingering helper chat owned by the first chapter writer, then end the parent as unfinished.
            const helperThread = ThreadId.make("helper-lingering");
            harness.chats.add(helperThread, {
              helperOf: firstThread,
              projectId,
              initialStatus: "running",
            });
            harness.chats.endRun(firstThread, "completed");
            yield* writer.follow(firstThread);

            // An unrelated busy tutor still refuses with tutor-busy without closing firstThread.
            const otherTutor = ThreadId.make("unrelated-tutor");
            harness.chats.add(otherTutor, { projectId, initialStatus: "running" });
            const blocked = yield* Effect.result(
              writer.start({
                workspaceRoot: courseRoot,
                courseUid: "uid-retry-helper",
                stage: "continue:fn-intro,fn-types",
              }),
            );
            expect(blocked._tag).toBe("Failure");
            if (blocked._tag === "Failure") {
              expect(blocked.failure).toMatchObject({
                _tag: "LearnChapterWriteConflictError",
                reason: "tutor-busy",
              });
            }
            expect(harness.chats.chat(firstThread).isClosed).toBe(false);

            // Once the unrelated tutor ends, retry closes firstThread + its helper and launches a new writer.
            harness.chats.endRun(otherTutor, "completed");
            const retried = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-retry-helper",
              stage: "continue:fn-intro,fn-types",
            });
            expect(retried._tag).toBe("Started");
            expect(harness.chats.chat(firstThread).isClosed).toBe(true);
            expect(harness.chats.chat(helperThread).runs[0]?.status).toBe("interrupted");
            if (retried._tag === "Started") {
              expect(retried.writing.threadId).not.toBe(firstThread);
            }
          }).pipe(Effect.provide(harness.layer));
        }),
      ),
  );

  it.effect(
    "direct-open on a moved course with a stale stage still closes the old chat and clears the moved record",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const harness = makeHarness(baseDir);
          const oldRoot = `${baseDir}/learn/ts-direct-old`;
          const newRoot = `${baseDir}/learn/ts-direct-new`;
          writeStagedCourse(oldRoot, {
            courseUid: "uid-direct-move",
            courseId: "ts-direct-move",
          });
          const projectId = ProjectId.make("proj-direct-move");
          harness.projects.set(projectId, oldRoot);

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            const started = yield* writer.start({
              workspaceRoot: oldRoot,
              courseUid: "uid-direct-move",
              stage: "continue:fn-intro,fn-types",
            });
            expect(started._tag).toBe("Started");
            const oldThread =
              started._tag === "Started" ? started.writing.threadId : ThreadId.make("z");

            // Move folder on disk without calling listLibrary, then call start with a stale stage.
            NodeFS.renameSync(oldRoot, newRoot);
            const movedCleaned = yield* writer.stream.pipe(
              Stream.filter(
                (event) => event._tag === "Removed" && event.courseUid === "uid-direct-move",
              ),
              Stream.take(2),
              Stream.runDrain,
              Effect.forkChild,
            );
            const stale = yield* writer.start({
              workspaceRoot: newRoot,
              courseUid: "uid-direct-move",
              stage: "continue:wrong-stage",
            });
            expect(stale._tag).toBe("Stale");
            if (stale._tag === "Stale") expect(stale.writing).toBeUndefined();
            yield* Fiber.join(movedCleaned);
            expect(harness.chats.chat(oldThread).isClosed).toBe(true);
            const entry = (yield* registry.list).find(
              (item) => item.courseUid === "uid-direct-move",
            );
            expect(LearnRegistryRepository.learnRegistryPathKey(entry?.workspaceRoot ?? "")).toBe(
              LearnRegistryRepository.learnRegistryPathKey(newRoot),
            );
            expect(entry?.projectId).toBeUndefined();
            expect(entry?.writing).toBeUndefined();

            // Starting a valid stage at the moved folder creates a new project for newRoot (never oldRoot).
            const restarted = yield* writer.start({
              workspaceRoot: newRoot,
              courseUid: "uid-direct-move",
              stage: "continue:fn-intro,fn-types",
            });
            expect(restarted._tag).toBe("Started");
            const secondLaunch = harness.launches[1];
            expect(secondLaunch?.projectId).toBeDefined();
            expect(secondLaunch?.projectId).not.toBe(projectId);
            expect(
              LearnRegistryRepository.learnRegistryPathKey(
                harness.projects.get(secondLaunch!.projectId) ?? "",
              ),
            ).toBe(LearnRegistryRepository.learnRegistryPathKey(newRoot));
          }).pipe(Effect.provide(harness.layer));
        }),
      ),
  );

  it.effect(
    "honors project-scoped model and runtimeMode overrides, validates preferred models, and trims blank cluster titles",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const projectId = ProjectId.make("proj-overrides");
          const harness = makeHarness(baseDir, {
            defaultModelSelection: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: "removed-claude-model",
            },
            projectSettingsOverrides: {
              [projectId]: {
                defaultModelSelection: codexModel,
                defaultRuntimeMode: "approval-required",
              },
            },
          });
          const courseRoot = `${baseDir}/learn/ts-overrides`;
          writeStagedCourse(courseRoot, {
            courseUid: "uid-overrides",
            courseId: "ts-overrides",
            functionsTitle: "   Functions   ",
          });
          harness.projects.set(projectId, courseRoot);

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const started = yield* writer.start({
              workspaceRoot: courseRoot,
              courseUid: "uid-overrides",
              stage: "continue:fn-intro,fn-types",
            });
            expect(started._tag).toBe("Started");
            if (started._tag === "Started") {
              expect(started.writing.clusterTitle).toBe("Functions");
            }
            expect(harness.launches[0]?.modelSelection).toEqual(codexModel);
            expect(harness.launches[0]?.runtimeMode).toBe("approval-required");
          }).pipe(Effect.provide(harness.layer));

          // Without project override, a removed preferred model slug falls back to a usable model.
          const fallbackHarness = makeHarness(baseDir, {
            defaultModelSelection: {
              instanceId: ProviderInstanceId.make("claudeAgent"),
              model: "removed-claude-model",
            },
          });
          const fallbackRoot = `${baseDir}/learn/ts-removed-model`;
          writeStagedCourse(fallbackRoot, {
            courseUid: "uid-removed-model",
            courseId: "ts-removed-model",
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const started = yield* writer.start({
              workspaceRoot: fallbackRoot,
              courseUid: "uid-removed-model",
              stage: "continue:fn-intro,fn-types",
            });
            expect(started._tag).toBe("Started");
            expect(fallbackHarness.launches[0]?.modelSelection).toEqual(defaultModel);
          }).pipe(Effect.provide(fallbackHarness.layer));
        }),
      ),
  );

  it.effect(
    "cleans deleted chats even with closedAt set, hands over saves on closedAt + completed runs, and sets ended on markClosedForDelete",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const rootGoneClosed = `${baseDir}/learn/ts-gone-closed`;
          const rootDoneClosed = `${baseDir}/learn/ts-done-closed`;
          const rootDeleteMark = `${baseDir}/learn/ts-delete-mark`;
          writeStagedCourse(rootGoneClosed, {
            courseUid: "uid-gone-closed",
            courseId: "ts-gone-closed",
          });
          writeStagedCourse(rootDoneClosed, {
            courseUid: "uid-done-closed",
            courseId: "ts-done-closed",
            writtenSlugs: ["vars", "fn-intro", "fn-types"],
          });
          writeStagedCourse(rootDeleteMark, {
            courseUid: "uid-delete-mark",
            courseId: "ts-delete-mark",
          });
          const goneClosedThread = ThreadId.make("gone-closed-thread");
          const doneClosedThread = ThreadId.make("done-closed-thread");
          const deleteMarkThread = ThreadId.make("delete-mark-thread");

          const commits: Array<{
            readonly workspaceRoot: string;
            readonly chapterSlugs?: ReadonlyArray<string>;
          }> = [];
          const recordingHistory = Layer.succeed(LearnGitHistory.LearnGitHistory, {
            coursesRoot: `${baseDir}/learn`,
            initCourse: () => Effect.void,
            commitChanges: () => Effect.succeed({ _tag: "Clean" as const }),
            commitInBackground: (input) =>
              Effect.sync(() => {
                commits.push({
                  workspaceRoot: input.workspaceRoot,
                  ...(input.chapterSlugs === undefined ? {} : { chapterSlugs: input.chapterSlugs }),
                });
              }),
            whenSaved: () => Effect.void,
            hasPendingSave: () => Effect.succeed(false),
            finishSaves: Effect.void,
          });
          const testHarness = makeHarness(baseDir, { historyLayer: recordingHistory });
          testHarness.chats.add(doneClosedThread, {
            projectId: ProjectId.make("proj-done-closed"),
            initialStatus: "completed",
          });
          testHarness.chats.add(deleteMarkThread, {
            projectId: ProjectId.make("proj-delete-mark"),
            initialStatus: "failed",
          });

          yield* Effect.gen(function* () {
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            yield* registry.modify(() =>
              Effect.succeed({
                next: [
                  {
                    ...LearnRegistryRepository.createLearnRegistryEntry({
                      courseUid: "uid-gone-closed",
                      courseId: "ts-gone-closed",
                      workspaceRoot: rootGoneClosed,
                      at: "2026-12-27T00:00:00.000Z",
                    }),
                    authoringThreadIds: [goneClosedThread],
                    writing: {
                      stage: "continue:fn-intro,fn-types",
                      slugs: ["fn-intro", "fn-types"],
                      threadId: goneClosedThread,
                      startedBy: "learner",
                      startedAt: "2026-12-27T00:00:00.000Z",
                      closedAt: "2026-12-27T00:05:00.000Z",
                      ended: { at: "2026-12-27T00:05:00.000Z", outcome: "stopped" },
                    },
                  },
                  {
                    ...LearnRegistryRepository.createLearnRegistryEntry({
                      courseUid: "uid-done-closed",
                      courseId: "ts-done-closed",
                      workspaceRoot: rootDoneClosed,
                      at: "2026-12-27T00:00:00.000Z",
                    }),
                    authoringThreadIds: [doneClosedThread],
                    writing: {
                      stage: "continue:fn-intro,fn-types",
                      slugs: ["fn-intro", "fn-types"],
                      threadId: doneClosedThread,
                      startedBy: "learner",
                      startedAt: "2026-12-27T00:00:00.000Z",
                      closedAt: "2026-12-27T00:05:00.000Z",
                    },
                  },
                  {
                    ...LearnRegistryRepository.createLearnRegistryEntry({
                      courseUid: "uid-delete-mark",
                      courseId: "ts-delete-mark",
                      workspaceRoot: rootDeleteMark,
                      at: "2026-12-27T00:00:00.000Z",
                    }),
                    authoringThreadIds: [deleteMarkThread],
                    writing: {
                      stage: "continue:fn-intro,fn-types",
                      slugs: ["fn-intro", "fn-types"],
                      threadId: deleteMarkThread,
                      startedBy: "learner",
                      startedAt: "2026-12-27T00:00:00.000Z",
                    },
                  },
                ],
                result: undefined,
              }),
            );

            // markClosedForDelete populates ended: stopped when ended was undefined.
            yield* writer.markClosedForDelete("uid-delete-mark");
            const marked = (yield* registry.list).find(
              (item) => item.courseUid === "uid-delete-mark",
            );
            expect(marked?.writing?.closedAt).toBeDefined();
            expect(marked?.writing?.ended?.outcome).toBe("stopped");

            // reconcileOnStart cleans gone closedAt chats and hands over completed closedAt saves.
            yield* writer.reconcileOnStart;
            const after = yield* registry.list;
            const gone = after.find((item) => item.courseUid === "uid-gone-closed");
            expect(gone?.writing).toBeUndefined();
            expect(gone?.authoringThreadIds).toEqual([]);
            const done = after.find((item) => item.courseUid === "uid-done-closed");
            expect(done?.writing).toBeUndefined();
            expect(commits).toContainEqual({
              workspaceRoot: rootDoneClosed,
              chapterSlugs: ["fn-intro", "fn-types"],
            });
          }).pipe(Effect.provide(testHarness.layer));
        }),
      ),
  );
});
