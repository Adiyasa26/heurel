// oxlint-disable-next-line effecttsgo/node-builtin-import -- test fixture writes staged course files directly
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { CommandId, ProjectId, RunId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { OrchestrationV2DomainEvent } from "@heurel/contracts/orchestrationV2";
import type { Project } from "@heurel/contracts/project";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type { ServerProvider } from "@heurel/contracts/server";
import { DEFAULT_SERVER_SETTINGS, type ProjectSettingsOverrides } from "@heurel/contracts/settings";
import type { ProviderInstance } from "@heurel/provider-core/server/driver";
import { applyUsageLimitsUpdate } from "@heurel/provider-core/server/usageLimits";
import { learnStagedProgress, learnStagedStageKey } from "@heurel/shared/learnAuthoring";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { makeLearnChatFixtures } from "../../testkit/learnChatFixtures.ts";
import * as ServerConfig from "../config.ts";
import * as PublicPage from "../net/PublicPage.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import {
  isRevokedLearnAutoArm,
  makeLearnAutoArmCommandId,
} from "../orchestration-v2/usageLimitRecovery.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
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
import * as LearnProfileService from "./LearnProfileService.ts";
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
  readonly auth?: ServerProvider["auth"];
  usageLimits?: ServerProvider["usageLimits"];
}

const agentInstance = (agent: AgentStub) =>
  ({
    instanceId: ProviderInstanceId.make(agent.instanceId),
    driverKind: agent.driver,
    enabled: true,
    snapshot: {
      getSnapshot: Effect.sync(() => ({
        instanceId: agent.instanceId,
        driver: agent.driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: agent.auth ?? { status: agent.ready === false ? "unauthenticated" : "authenticated" },
        models: agent.models.map((slug) => ({ slug })),
        ...(agent.usageLimits === undefined ? {} : { usageLimits: agent.usageLimits }),
      })),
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
  readonly contextBrief: string;
}

const makeHarness = (
  baseDir: string,
  options: {
    readonly agents?: ReadonlyArray<AgentStub>;
    readonly defaultModelSelection?: ModelSelection;
    readonly autoWriteNextChapter?: boolean;
    readonly autoResumeLimitedThreads?: boolean;
    readonly projectDisabledInstances?: Readonly<Record<string, ReadonlyArray<string>>>;
    readonly projectSettingsOverrides?: Readonly<Record<string, ProjectSettingsOverrides>>;
    readonly onLaunch?: (input: {
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly modelSelection: ModelSelection;
    }) => Effect.Effect<void, LearnStorageError>;
    readonly onLaunchRecorded?: (record: LaunchRecord) => Effect.Effect<void>;
    readonly beforeGetInstance?: (instanceId: string) => Effect.Effect<void>;
    readonly beforeWithSettingsSnapshot?: () => Effect.Effect<void>;
    readonly beforeLaunchClaim?: () => Effect.Effect<void>;
    readonly beforeMaterialFindFolder?: () => Effect.Effect<void>;
    readonly onRegistryFileWritten?: (path: string) => Effect.Effect<void>;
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
      readonly initialMessage?: {
        readonly text: string;
        readonly context?: {
          readonly records?: ReadonlyArray<{ readonly brief?: string }>;
        };
      };
      readonly beforeClaim?: () => Effect.Effect<boolean>;
    }) =>
      Effect.gen(function* () {
        if (options.beforeLaunchClaim !== undefined) {
          yield* options.beforeLaunchClaim();
        }
        if (input.beforeClaim !== undefined) {
          const authorized = yield* input.beforeClaim();
          if (!authorized) {
            return yield* new LearnStorageError({
              operation: "write",
              path: input.threadId,
              cause: "Thread launch aborted before creation.",
            });
          }
        }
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
        const record: LaunchRecord = {
          threadId: input.threadId,
          projectId: input.projectId,
          modelSelection: input.modelSelection,
          runtimeMode: input.runtimeMode,
          title: input.title,
          message: input.initialMessage?.text ?? "",
          contextBrief: input.initialMessage?.context?.records?.[0]?.brief ?? "",
        };
        launches.push(record);
        if (options.onLaunchRecorded !== undefined) {
          yield* options.onLaunchRecorded(record);
        }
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
  const baseSettings = ServerSettings.layerTest({
    ...DEFAULT_SERVER_SETTINGS,
    defaultModelSelection: options.defaultModelSelection ?? defaultModel,
    autoWriteNextChapter: options.autoWriteNextChapter ?? false,
    autoResumeLimitedThreads: options.autoResumeLimitedThreads ?? false,
    projectSettingsOverrides: {
      ...disabledOverrides,
      ...options.projectSettingsOverrides,
    },
  });
  const settings =
    options.beforeWithSettingsSnapshot === undefined
      ? baseSettings
      : Layer.effect(
          ServerSettings.ServerSettingsService,
          Effect.gen(function* () {
            const inner = yield* ServerSettings.ServerSettingsService;
            return {
              ...inner,
              withSettingsSnapshot: (use) =>
                options.beforeWithSettingsSnapshot!().pipe(
                  Effect.andThen(inner.withSettingsSnapshot(use)),
                ),
            };
          }),
        ).pipe(Layer.provide(baseSettings));
  const agents = (options.agents ?? defaultAgents).map(agentInstance);
  const providers = Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
    getInstance: (instanceId: string) =>
      (options.beforeGetInstance ? options.beforeGetInstance(instanceId) : Effect.void).pipe(
        Effect.as(agents.find((agent) => agent.instanceId === instanceId)),
      ),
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

  const fsLayer =
    options.onRegistryFileWritten === undefined && options.beforeMaterialFindFolder === undefined
      ? platformLayer
      : Layer.effect(
          FileSystem.FileSystem,
          Effect.gen(function* () {
            const inner = yield* FileSystem.FileSystem;
            return FileSystem.FileSystem.of({
              ...inner,
              exists: (target) =>
                (options.beforeMaterialFindFolder !== undefined && target.includes("learn-files")
                  ? options.beforeMaterialFindFolder()
                  : Effect.void
                ).pipe(Effect.andThen(inner.exists(target))),
              rename: (from, to) =>
                inner
                  .rename(from, to)
                  .pipe(
                    Effect.tap(() =>
                      options.onRegistryFileWritten !== undefined && to.endsWith("registry.json")
                        ? options.onRegistryFileWritten(to)
                        : Effect.void,
                    ),
                  ),
            });
          }),
        ).pipe(Layer.provideMerge(platformLayer));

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
    Layer.provideMerge(LearnProfileService.layer),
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
    Layer.provideMerge(fsLayer),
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

            const streamEvents = yield* writer
              .stream()
              .pipe(Stream.take(2), Stream.runCollect, Effect.forkChild);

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
    "includes the learner profile in the staged chapter brief when sharing is on, and omits it when off",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const harness = makeHarness(baseDir);
          const firstCourseRoot = `${baseDir}/learn/ts-profile-on`;
          writeStagedCourse(firstCourseRoot, {
            courseUid: "uid-profile-on",
            courseId: "ts-profile-on",
          });
          harness.projects.set(ProjectId.make("proj-profile-on"), firstCourseRoot);

          const secondCourseRoot = `${baseDir}/learn/ts-profile-off`;
          writeStagedCourse(secondCourseRoot, {
            courseUid: "uid-profile-off",
            courseId: "ts-profile-off",
          });
          harness.projects.set(ProjectId.make("proj-profile-off"), secondCourseRoot);

          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const profiles = yield* LearnProfileService.LearnProfileService;
            const stage = "continue:fn-intro,fn-types";

            yield* profiles.updateProfile({
              background: "Experienced Python developer",
              learningStyle: "Hands-on exercises first",
              goals: "Master TypeScript generics",
              includeInAi: true,
            });
            const first = yield* writer.start({
              workspaceRoot: firstCourseRoot,
              courseUid: "uid-profile-on",
              stage,
            });
            expect(first._tag).toBe("Started");
            expect(harness.launches).toHaveLength(1);
            expect(harness.launches[0]!.contextBrief).toContain("<learner_profile>");
            expect(harness.launches[0]!.contextBrief).toContain(
              "Background: Experienced Python developer",
            );

            yield* profiles.updateProfile({
              background: "Experienced Python developer",
              learningStyle: "Hands-on exercises first",
              goals: "Master TypeScript generics",
              includeInAi: false,
            });
            const second = yield* writer.start({
              workspaceRoot: secondCourseRoot,
              courseUid: "uid-profile-off",
              stage,
            });
            expect(second._tag).toBe("Started");
            expect(harness.launches).toHaveLength(2);
            expect(harness.launches[1]!.contextBrief).not.toContain("<learner_profile>");
            expect(harness.launches[1]!.contextBrief).not.toContain("Experienced Python developer");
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

            const moveCleanupDone = yield* writer.stream().pipe(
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
            hasPendingSaveSync: () => false,
            finishSaves: Effect.void,
          });
          const restartHarness = makeHarness(baseDir, { historyLayer: recordingHistory });
          restartHarness.chats.add(doneThread, {
            projectId: ProjectId.make("proj-done"),
            initialStatus: "completed",
          });
          const restartLayer = LearnHistoryReactor.layer.pipe(
            Layer.provideMerge(restartHarness.layer),
            Layer.provide(Layer.mergeAll(engine, sink, Scheduler.layer)),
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
            const cleared = yield* writer.stream().pipe(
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
            const movedCleaned = yield* writer.stream().pipe(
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
            hasPendingSaveSync: () => false,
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

const writeThreeChapterCourse = (
  workspaceRoot: string,
  options: {
    readonly courseUid: string;
    readonly courseId: string;
    readonly writtenSlugs?: ReadonlyArray<string>;
  },
) => {
  const written = new Set(options.writtenSlugs ?? ["v1", "v2", "v3", "v4"]);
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
      title: `Course ${options.courseId}`,
      goal: "Master all 3 chapters",
      clusters: [
        { id: "vars", title: "Variables", color: "blue" },
        { id: "fns", title: "Functions", color: "amber" },
        { id: "closures", title: "Closures", color: "emerald" },
      ],
      nodes: [
        {
          slug: "v1",
          title: "Variables 1",
          kind: "article",
          cognitiveType: "concept",
          cluster: "vars",
          prerequisites: [],
        },
        {
          slug: "v2",
          title: "Variables 2",
          kind: "article",
          cognitiveType: "concept",
          cluster: "vars",
          prerequisites: ["v1"],
        },
        {
          slug: "v3",
          title: "Variables Quiz",
          kind: "quiz",
          cognitiveType: "concept",
          cluster: "vars",
          prerequisites: ["v1"],
        },
        {
          slug: "v4",
          title: "Variables Lab",
          kind: "hands-on",
          cognitiveType: "procedure",
          cluster: "vars",
          prerequisites: ["v2"],
        },
        {
          slug: "f1",
          title: "Functions Intro",
          kind: "article",
          cluster: "fns",
          prerequisites: ["v3"],
        },
        {
          slug: "f2",
          title: "Functions Quiz",
          kind: "quiz",
          cluster: "fns",
          prerequisites: ["f1"],
        },
        {
          slug: "c1",
          title: "Closures Intro",
          kind: "article",
          cluster: "closures",
          prerequisites: ["f2"],
        },
        {
          slug: "c2",
          title: "Closures Quiz",
          kind: "quiz",
          cluster: "closures",
          prerequisites: ["c1"],
        },
      ],
    }),
  );
  const writeLesson = (slug: string) => {
    NodeFS.mkdirSync(`${workspaceRoot}/course/nodes/${slug}`, { recursive: true });
    const isQuiz = slug === "v3" || slug === "f2" || slug === "c2";
    const isLab = slug === "v4";
    const kind = isQuiz ? "quiz" : isLab ? "hands-on" : "article";
    if (isLab) {
      NodeFS.mkdirSync(`${workspaceRoot}/exercises/checks`, { recursive: true });
      NodeFS.writeFileSync(`${workspaceRoot}/exercises/v4.ts`, "export const ok = true;\n");
      NodeFS.writeFileSync(`${workspaceRoot}/exercises/checks/v4.mjs`, "process.exit(0);\n");
    }
    const frontmatter = isQuiz
      ? {
          title: slug,
          kind,
          quiz: {
            passThreshold: 0.7,
            questions: [
              {
                id: "q1",
                kind: "single-choice",
                prompt: `Check ${slug} 1`,
                options: ["A", "B"],
                correctIndices: [0],
                explanation: "A is right.",
              },
              {
                id: "q2",
                kind: "single-choice",
                prompt: `Check ${slug} 2`,
                options: ["A", "B"],
                correctIndices: [0],
                explanation: "A is right.",
              },
              {
                id: "q3",
                kind: "single-choice",
                prompt: `Check ${slug} 3`,
                options: ["A", "B"],
                correctIndices: [0],
                explanation: "A is right.",
              },
            ],
          },
        }
      : isLab
        ? {
            title: slug,
            kind,
            exercise: "exercises/v4.ts",
            check: "node exercises/checks/v4.mjs",
            steps: [
              { id: "s1", title: "Step 1", detail: "Run the first lab step." },
              { id: "s2", title: "Step 2", detail: "Verify the output." },
            ],
          }
        : { title: slug, kind };
    NodeFS.writeFileSync(
      `${workspaceRoot}/course/nodes/${slug}/material.md`,
      `---\n${JSON.stringify(frontmatter, null, 2)}\n---\n\n# ${slug}\n\nLesson body for ${slug}.\n`,
    );
  };
  for (const slug of written) writeLesson(slug);
  return { writeLesson };
};

describe("LearnChapterWriter automatic next chapter (PR 6)", () => {
  it.effect(
    "drives a 3-chapter course to completion automatically, ignoring articles-only and dry-run checks (Cases #27, #28, #58)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const root = `${baseDir}/courses/three-chapters`;
          const course = writeThreeChapterCourse(root, {
            courseUid: "uid-auto-3",
            courseId: "auto-3",
          });
          const testHarness = makeHarness(baseDir, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            // Articles only (2 of 4 = half, but no quiz/exercise) -> nothing starts (Case #28).
            yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
            yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v2" });
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(0);

            // Passing quiz finishes 3/4 with a quiz -> waits 5s debounce, then starts Chapter 2 (Case #27).
            yield* learn.recordExternalCheck({
              workspaceRoot: root,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed quiz",
              verifier: "quiz",
              score: 1,
            });
            yield* Effect.yieldNow;
            // Before 5 seconds elapse, debounce holds it.
            yield* TestClock.adjust("3 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(0);

            yield* TestClock.adjust("3 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(1);
            expect(testHarness.launches[0]!.title).toBe("Write chapter: Functions");

            // Chapter 2 finishes writing.
            course.writeLesson("f1");
            course.writeLesson("f2");
            testHarness.chats.endRun(testHarness.launches[0]!.threadId, "completed");
            yield* writer.follow(testHarness.launches[0]!.threadId);

            // Passing Functions quiz (1 of 2 = half + quiz) starts Chapter 3 automatically.
            yield* learn.markRead({ workspaceRoot: root, nodeSlug: "f1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: root,
              nodeSlug: "f2",
              passed: true,
              summary: "Passed f2",
              verifier: "quiz",
              score: 1,
            });
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(2);
            expect(testHarness.launches[1]!.title).toBe("Write chapter: Closures");
          }).pipe(Effect.provide(testHarness.layer));
        }),
      ),
  );

  it.effect(
    "starts nothing when switch is off or turned on with 5 old courses past halfway, even after opening them (Cases #29, #47)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const roots: Array<string> = [];
          for (let i = 1; i <= 5; i++) {
            const root = `${baseDir}/courses/old-${i}`;
            writeThreeChapterCourse(root, { courseUid: `uid-old-${i}`, courseId: `old-${i}` });
            roots.push(root);
          }
          const testHarness = makeHarness(baseDir, { autoWriteNextChapter: false });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            // Complete >= half + quiz in all 5 courses while switch is OFF.
            for (const root of roots) {
              yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
              yield* learn.recordExternalCheck({
                workspaceRoot: root,
                nodeSlug: "v3",
                passed: true,
                summary: "Passed",
                verifier: "quiz",
                score: 1,
              });
            }
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(0);

            // Turn switch ON and open every single course -> still nothing starts (Cases #29, #47).
            yield* settings.updateSettings({ autoWriteNextChapter: true });
            for (const root of roots) {
              yield* learn.recordOpened({ workspaceRoot: root, nodeSlug: "v1" });
              yield* learn.getTree({ workspaceRoot: root, showsResultsIssue: true });
            }
            yield* Effect.yieldNow;
            yield* TestClock.adjust("10 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(testHarness.layer));
        }),
      ),
  );

  it.effect(
    "runs two qualifying courses one after the other via other-course waiting state (Case #30)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const rootA = `${baseDir}/courses/course-a`;
          const rootB = `${baseDir}/courses/course-b`;
          const courseA = writeThreeChapterCourse(rootA, { courseUid: "uid-a", courseId: "a" });
          writeThreeChapterCourse(rootB, { courseUid: "uid-b", courseId: "b" });
          const testHarness = makeHarness(baseDir, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));

            const events = yield* Queue.unbounded<unknown>();
            const legacyEvents = yield* Queue.unbounded<unknown>();
            const streamFiber = yield* writer.stream({ includeAutoWrite: true }).pipe(
              Stream.runForEach((event) => Queue.offer(events, event)),
              Effect.forkScoped,
            );
            const legacyFiber = yield* writer.stream().pipe(
              Stream.runForEach((event) => Queue.offer(legacyEvents, event)),
              Effect.forkScoped,
            );
            yield* Effect.yieldNow;
            yield* Queue.take(events); // initial Snapshot
            const legacySnap = yield* Queue.take(legacyEvents);
            expect(legacySnap).not.toHaveProperty("autoWrite");

            // Both qualify within the same 5s window.
            for (const root of [rootA, rootB]) {
              yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
              yield* learn.recordExternalCheck({
                workspaceRoot: root,
                nodeSlug: "v3",
                passed: true,
                summary: "Passed",
                verifier: "quiz",
                score: 1,
              });
            }
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;

            // Only one starts; the second waits with `other-course`.
            expect(testHarness.launches).toHaveLength(1);
            const firstRoot = testHarness.launches[0]!.message.includes("Course a") ? rootA : rootB;
            const drained = yield* Queue.clear(events);
            expect(drained).toContainEqual(
              expect.objectContaining({
                _tag: "AutoWriteUpsert",
                course: expect.objectContaining({ autoWrite: "other-course" }),
              }),
            );
            // Older clients without `includeAutoWrite: true` never receive `AutoWrite*` events (M6).
            const drainedLegacy = yield* Queue.clear(legacyEvents);
            expect(
              drainedLegacy.some(
                (event) =>
                  typeof event === "object" &&
                  event !== null &&
                  "_tag" in event &&
                  (event._tag === "AutoWriteUpsert" || event._tag === "AutoWriteRemoved"),
              ),
            ).toBe(false);

            // Once the first finishes, the second wakes and starts automatically.
            expect(firstRoot).toBe(rootA);
            courseA.writeLesson("f1");
            courseA.writeLesson("f2");
            testHarness.chats.endRun(testHarness.launches[0]!.threadId, "completed");
            yield* writer.follow(testHarness.launches[0]!.threadId);
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(2);
            yield* Fiber.interrupt(streamFiber);
            yield* Fiber.interrupt(legacyFiber);
          }).pipe(Effect.provide(testHarness.layer));
        }),
      ),
  );

  it.effect(
    "does not retry failed automatic chapters, ignores half-written next chapters, and wakes from tutor-busy (Cases #31, #32)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const rootHalf = `${baseDir}/courses/half-written`;
          const rootFail = `${baseDir}/courses/fail-retry`;
          // Half-written next chapter (f1 written, f2 planned) -> never auto-finished (Case #32).
          writeThreeChapterCourse(rootHalf, {
            courseUid: "uid-half",
            courseId: "half",
            writtenSlugs: ["v1", "v2", "v3", "v4", "f1"],
          });
          writeThreeChapterCourse(rootFail, { courseUid: "uid-fail", courseId: "fail" });
          const testHarness = makeHarness(baseDir, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootHalf, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootHalf,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(0);

            // Open question on a tutor chat in `rootFail` holds auto-write as `tutor-busy`.
            const projFail = ProjectId.make("proj-fail");
            testHarness.projects.set(projFail, rootFail);
            const tutorThread = ThreadId.make("tutor-q");
            testHarness.chats.add(tutorThread, {
              projectId: projFail,
              initialStatus: "completed",
              pendingRuntimeRequest: { id: "req-1", kind: "user_input" },
            });
            yield* learn.markRead({ workspaceRoot: rootFail, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootFail,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(0);

            // Answering the question wakes the waiter and starts Chapter 2.
            testHarness.chats.chat(tutorThread).pendingRuntimeRequest = null;
            yield* writer.notifyAutoWriteChanged;
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(1);

            // Automatic chapter fails -> never retries on later results without a click (Case #31).
            testHarness.chats.endRun(testHarness.launches[0]!.threadId, "failed", {
              class: "provider_error",
              message: "boom",
            });
            yield* writer.follow(testHarness.launches[0]!.threadId);
            yield* learn.markRead({ workspaceRoot: rootFail, nodeSlug: "v2" });
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(testHarness.layer));
        }),
      ),
  );

  it.effect(
    "waits on known usage limits without switching to a fallback tutor, then starts at reset (Case #33)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const root = `${baseDir}/courses/limited`;
          writeThreeChapterCourse(root, { courseUid: "uid-limit", courseId: "limited" });
          const resetIso = "2026-12-28T15:40:00.000Z";
          const claudeAgent: AgentStub = {
            instanceId: "claudeAgent",
            driver: "claudeAgent",
            models: ["claude-default"],
            usageLimits: {
              checkedAt: "2026-12-28T10:00:00.000Z",
              windows: [
                {
                  id: "five_hour",
                  kind: "session",
                  label: "5-hour",
                  usedPercent: 100,
                  resetsAt: resetIso,
                },
              ],
            },
          };
          const codexFallback: AgentStub = {
            instanceId: "codex",
            driver: "codex",
            models: ["gpt-test"],
          };
          const testHarness = makeHarness(baseDir, {
            autoWriteNextChapter: true,
            agents: [claudeAgent, codexFallback],
            defaultModelSelection: defaultModel,
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));

            const events = yield* Queue.unbounded<unknown>();
            const streamFiber = yield* writer.stream({ includeAutoWrite: true }).pipe(
              Stream.runForEach((event) => Queue.offer(events, event)),
              Effect.forkScoped,
            );
            yield* Effect.yieldNow;
            yield* Queue.take(events); // Snapshot

            yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: root,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;

            // Waits on claudeAgent's limit; NEVER switches to codexFallback!
            expect(testHarness.launches).toHaveLength(0);
            const drained = yield* Queue.clear(events);
            expect(drained).toContainEqual(
              expect.objectContaining({
                _tag: "AutoWriteUpsert",
                course: expect.objectContaining({ autoWrite: { limitUntil: resetIso } }),
              }),
            );

            // Once reset time passes, claudeAgent starts the chapter automatically.
            yield* TestClock.setTime(Date.parse("2026-12-28T15:40:01.000Z"));
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(1);
            expect(testHarness.launches[0]!.modelSelection.instanceId).toBe("claudeAgent");
            yield* Fiber.interrupt(streamFiber);
          }).pipe(Effect.provide(testHarness.layer));
        }),
      ),
  );

  it.effect(
    "arms auto-resume per stopped run, honors Cancel auto-resume across restarts, and disarms on switch off (Cases #34, #35, #54)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const root = `${baseDir}/courses/paused-auto`;
          writeThreeChapterCourse(root, { courseUid: "uid-paused", courseId: "paused-auto" });
          const testHarness = makeHarness(baseDir, {
            autoWriteNextChapter: true,
            autoResumeLimitedThreads: false,
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: root,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(testHarness.launches).toHaveLength(1);
            const threadId = testHarness.launches[0]!.threadId;

            // First limit -> auto-resume armed.
            const reset1 = "2026-12-28T12:00:00.000Z";
            testHarness.chats.endRun(threadId, "failed", {
              class: "usage_limit",
              message: "Limit reached",
              resetAt: reset1,
            });
            yield* writer.follow(threadId);
            expect(testHarness.chats.chat(threadId).limitRecovery).toMatchObject({
              runId: `${threadId}-run-1`,
              resetAt: reset1,
              autoResume: true,
            });

            // Learner clicks Cancel auto-resume -> stays cancelled across follow and reconcileOnStart (Case #54).
            testHarness.chats.chat(threadId).limitRecovery = {
              runId: `${threadId}-run-1`,
              resetAt: reset1,
              autoResume: false,
            };
            yield* writer.follow(threadId);
            yield* writer.reconcileOnStart;
            expect(testHarness.chats.chat(threadId).limitRecovery?.autoResume).toBe(false);

            // Second run hits a second limit -> arms auto-resume again for run-2 (Case #34).
            const reset2 = "2026-12-28T15:00:00.000Z";
            testHarness.chats.startRun(threadId, "running");
            testHarness.chats.endRun(threadId, "failed", {
              class: "usage_limit",
              message: "Limit reached again",
              resetAt: reset2,
            });
            yield* writer.follow(threadId);
            expect(testHarness.chats.chat(threadId).limitRecovery).toMatchObject({
              runId: `${threadId}-run-2`,
              resetAt: reset2,
              autoResume: true,
            });

            // Turning autoWriteNextChapter OFF immediately turns autoResume off (Case #35).
            yield* settings.updateSettings({ autoWriteNextChapter: false });
            yield* Effect.yieldNow;
            expect(testHarness.chats.chat(threadId).limitRecovery).toMatchObject({
              runId: `${threadId}-run-2`,
              resetAt: reset2,
              autoResume: false,
            });

            // Learner manually re-enables Resume at reset; an unrelated settings update must NOT cancel it.
            testHarness.chats.chat(threadId).limitRecovery = {
              runId: `${threadId}-run-2`,
              resetAt: reset2,
              autoResume: true,
            };
            yield* settings.updateSettings({ hideTaggedThreads: true });
            yield* Effect.yieldNow;
            expect(testHarness.chats.chat(threadId).limitRecovery?.autoResume).toBe(true);
          }).pipe(Effect.provide(testHarness.layer));
        }),
      ),
  );

  it.effect("starts the next chapter once when the learner tests out of a chapter (Case #36)", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const root = `${baseDir}/courses/test-out`;
        writeThreeChapterCourse(root, { courseUid: "uid-testout", courseId: "test-out" });
        const testHarness = makeHarness(baseDir, { autoWriteNextChapter: true });
        yield* Effect.gen(function* () {
          const writer = yield* LearnChapterWriter.LearnChapterWriter;
          const learn = yield* LearnService.LearnService;
          yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
          yield* Effect.yieldNow;

          const result = yield* learn.testOutCluster({
            workspaceRoot: root,
            clusterId: "vars",
            score: 0.95,
            unassisted: true,
          });
          expect(result.passed).toBe(true);
          expect(result.testedOutSlugs.length).toBeGreaterThan(0);

          yield* Effect.yieldNow;
          yield* TestClock.adjust("6 seconds");
          yield* writer.sweepAutoWrite;
          expect(testHarness.launches).toHaveLength(1);
          expect(testHarness.launches[0]!.title).toBe("Write chapter: Functions");
        }).pipe(Effect.provide(testHarness.layer));
      }),
    ),
  );

  it.effect(
    "launches through the real Scheduler + LearnHistoryReactor graph, wakes independently on background tasks and held queues, and suppresses disabled-save and dry-run triggers (H1, H2, M3, L1, L2)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const rootBg = `${baseDir}/courses/scheduled-bg`;
          const rootHeld = `${baseDir}/courses/scheduled-held`;
          const rootDryRun = `${baseDir}/courses/dryrun-qualified`;
          const courseBg = writeThreeChapterCourse(rootBg, {
            courseUid: "uid-sched-bg",
            courseId: "sched-bg",
          });
          writeThreeChapterCourse(rootHeld, {
            courseUid: "uid-sched-held",
            courseId: "sched-held",
          });
          writeThreeChapterCourse(rootDryRun, { courseUid: "uid-dryrun", courseId: "dryrun" });
          const launchQueue = yield* Queue.unbounded<LaunchRecord>();
          const testHarness = makeHarness(baseDir, {
            autoWriteNextChapter: false,
            onLaunchRecorded: (record) => Queue.offer(launchQueue, record).pipe(Effect.asVoid),
          });
          const reactorEvents = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
          const engine = Layer.succeed(Orchestrator.OrchestratorV2, {
            streamReactorEvents: () => Stream.fromQueue(reactorEvents),
          } as unknown as Orchestrator.OrchestratorV2["Service"]);
          const sink = Layer.succeed(EventSink.EventSinkV2, {
            latestSequence: () => Effect.succeed(0),
          } as unknown as EventSink.EventSinkV2["Service"]);
          const fullLayer = LearnHistoryReactor.layer.pipe(
            Layer.provideMerge(testHarness.layer),
            Layer.provideMerge(Scheduler.layer),
            Layer.provide(Layer.merge(engine, sink)),
          );

          // Set the test clock BEFORE constructing Scheduler.layer so its 5s repeat loop starts at 2026, not epoch 0.
          yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* Effect.yieldNow;

            // H2 + L1 (Case #58): qualify dry-run course while switch is OFF, immediately turn
            // switch ON (no delayed save event may trigger), then run trial check (`recordProgress: false`),
            // re-read, and setDepth -> zero launches!
            yield* learn.markRead({ workspaceRoot: rootDryRun, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootDryRun,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* settings.updateSettings({ autoWriteNextChapter: true });
            yield* Effect.yieldNow;
            yield* learn.runCheck({
              workspaceRoot: rootDryRun,
              nodeSlug: "v4",
              recordProgress: false,
            });
            yield* learn.markRead({ workspaceRoot: rootDryRun, nodeSlug: "v1" });
            yield* learn.setDepth({ workspaceRoot: rootDryRun, depth: "guided" });
            yield* Effect.yieldNow;
            yield* TestClock.adjust("10 seconds");
            yield* Effect.yieldNow;
            expect(testHarness.launches).toHaveLength(0);

            // H1 + M3 (part 1): background task is the SOLE blocker on `rootBg` -> `provider-thread.updated`
            // wakes Scheduler and launches without any manual `sweepAutoWrite` call.
            const bgProject = ProjectId.make("proj-sched-bg");
            const bgThread = ThreadId.make("thread-sched-bg");
            testHarness.projects.set(bgProject, rootBg);
            testHarness.chats.add(bgThread, {
              projectId: bgProject,
              initialStatus: "completed",
            });
            testHarness.chats.chat(bgThread).pendingBackgroundTasks.push({ id: "bg-1" });

            const waitingBg = yield* writer.stream({ includeAutoWrite: true }).pipe(
              Stream.filter(
                (event) =>
                  event._tag === "AutoWriteUpsert" &&
                  event.course.courseUid === "uid-sched-bg" &&
                  event.course.autoWrite === "tutor-busy",
              ),
              Stream.runHead,
              Effect.forkChild,
            );
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootBg, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootBg,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("10 seconds");
            expect(Option.isSome(yield* Fiber.join(waitingBg))).toBe(true);
            expect(testHarness.launches).toHaveLength(0);

            testHarness.chats.chat(bgThread).pendingBackgroundTasks.length = 0;
            yield* Queue.offer(reactorEvents, {
              type: "provider-thread.updated",
              threadId: bgThread,
              payload: {},
            } as unknown as OrchestrationV2DomainEvent);
            yield* Effect.yieldNow;
            yield* TestClock.adjust("5 seconds");
            const firstLaunch = yield* Queue.take(launchQueue);
            expect(firstLaunch.title).toBe("Write chapter: Functions");

            // Finish the first automatic chapter so `other-course` is clear for part 2.
            courseBg.writeLesson("f1");
            courseBg.writeLesson("f2");
            testHarness.chats.endRun(firstLaunch.threadId, "completed");
            yield* writer.follow(firstLaunch.threadId);

            // M3 (part 2): unheld queued run is the SOLE blocker on `rootHeld` -> `run.updated(queueHeld: true)`
            // wakes Scheduler and launches cleanly.
            const heldProject = ProjectId.make("proj-sched-held");
            const heldThread = ThreadId.make("thread-sched-held");
            testHarness.projects.set(heldProject, rootHeld);
            testHarness.chats.add(heldThread, {
              projectId: heldProject,
              initialStatus: "queued",
            });
            const waitingHeld = yield* writer.stream({ includeAutoWrite: true }).pipe(
              Stream.filter(
                (event) =>
                  event._tag === "AutoWriteUpsert" &&
                  event.course.courseUid === "uid-sched-held" &&
                  event.course.autoWrite === "tutor-busy",
              ),
              Stream.runHead,
              Effect.forkChild,
            );
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootHeld, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootHeld,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("10 seconds");
            expect(Option.isSome(yield* Fiber.join(waitingHeld))).toBe(true);
            expect(testHarness.launches).toHaveLength(1);

            testHarness.chats.chat(heldThread).runs[0]!.queueHeld = true;
            yield* Queue.offer(reactorEvents, {
              type: "run.updated",
              threadId: heldThread,
              payload: { id: `${heldThread}-run-1`, status: "queued", queueHeld: true },
            } as unknown as OrchestrationV2DomainEvent);
            yield* Effect.yieldNow;
            yield* TestClock.adjust("5 seconds");
            const secondLaunch = yield* Queue.take(launchQueue);
            expect(secondLaunch.title).toBe("Write chapter: Functions");
          }).pipe(Effect.provide(fullLayer));
        }),
      ),
  );

  it.effect(
    "defers pending Git saves without blocking unrelated courses and breaks Unicode duplicate ties deterministically (R2 M2, L1)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          // L1: strict ordinal tie-breaking even for Unicode canonically equivalent paths.
          const composed = {
            createdAt: "2026-12-28T09:00:00.000Z",
            workspaceRoot: "/courses/caf\u00e9",
            courseUid: "uid-1",
          };
          const decomposed = {
            createdAt: "2026-12-28T09:00:00.000Z",
            workspaceRoot: "/courses/cafe\u0301",
            courseUid: "uid-2",
          };
          const cmpAB = LearnRegistryRepository.compareLearnCourseOriginal(composed, decomposed);
          const cmpBA = LearnRegistryRepository.compareLearnCourseOriginal(decomposed, composed);
          expect(cmpAB).not.toBe(0);
          expect(cmpAB).toBe(-cmpBA);

          // M2: Course A has a pending Git save; Course B launches immediately while A's save is still
          // blocked on a Deferred barrier, and turning switch off before releasing A's save launches nothing for A.
          const rootSlowA = `${baseDir}/courses/slow-save-a`;
          const rootFastB = `${baseDir}/courses/fast-course-b`;
          writeThreeChapterCourse(rootSlowA, { courseUid: "uid-slow-a", courseId: "slow-a" });
          writeThreeChapterCourse(rootFastB, { courseUid: "uid-fast-b", courseId: "fast-b" });
          const saveEnteredA = yield* Deferred.make<void>();
          const saveReleaseA = yield* Deferred.make<void>();
          let slowAPending = true;
          const slowAKey = LearnRegistryRepository.learnRegistryPathKey(rootSlowA);
          const slowHistory = Layer.succeed(LearnGitHistory.LearnGitHistory, {
            coursesRoot: `${baseDir}/courses`,
            initCourse: () => Effect.void,
            commitChanges: () => Effect.succeed({ _tag: "Clean" as const }),
            commitInBackground: () => Effect.void,
            whenSaved: (root) =>
              LearnRegistryRepository.learnRegistryPathKey(root) === slowAKey && slowAPending
                ? Deferred.succeed(saveEnteredA, undefined).pipe(
                    Effect.andThen(Deferred.await(saveReleaseA)),
                  )
                : Effect.void,
            hasPendingSave: (root) =>
              Effect.succeed(
                LearnRegistryRepository.learnRegistryPathKey(root) === slowAKey && slowAPending,
              ),
            hasPendingSaveSync: (root) =>
              LearnRegistryRepository.learnRegistryPathKey(root) === slowAKey && slowAPending,
            finishSaves: Effect.void,
          });
          const slowHarness = makeHarness(baseDir, {
            autoWriteNextChapter: true,
            historyLayer: slowHistory,
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            for (const root of [rootSlowA, rootFastB]) {
              yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
              yield* learn.recordExternalCheck({
                workspaceRoot: root,
                nodeSlug: "v3",
                passed: true,
                summary: "Passed",
                verifier: "quiz",
                score: 1,
              });
            }
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            yield* Deferred.await(saveEnteredA);
            // Course B launched immediately while Course A's Git save is STILL blocked!
            expect(slowHarness.launches).toHaveLength(1);
            expect(slowHarness.launches[0]!.message).toContain("Course fast-b");

            // Turn switch off before releasing Course A's Git save -> Course A must NOT launch.
            yield* settings.updateSettings({ autoWriteNextChapter: false });
            yield* Effect.yieldNow;
            slowAPending = false;
            yield* Deferred.succeed(saveReleaseA, undefined);
            yield* Effect.yieldNow;
            yield* writer.sweepAutoWrite;
            expect(slowHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(slowHarness.layer));
        }),
      ),
  );

  it.effect(
    "cancels launch on switch-off during tutor selection and aborts on course UID swap (R2 H1, H3)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          // H1 (Round 2): block tutor selection (`providers.getInstance`) on a Deferred barrier,
          // switch OFF while blocked, release barrier -> ZERO reservation and ZERO launch!
          const rootPickRace = `${baseDir}/courses/pick-race`;
          writeThreeChapterCourse(rootPickRace, {
            courseUid: "uid-pick-race",
            courseId: "pick-race",
          });
          const pickEntered = yield* Deferred.make<void>();
          const pickRelease = yield* Deferred.make<void>();
          let pickCount = 0;
          const pickHarness = makeHarness(baseDir, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                pickCount += 1;
                // Call 1 = evaluateAutoWrite pickChapterTutor, Call 2 = evaluateAutoWrite findKnownTutorLimit,
                // Call 3 = startInternal pickChapterTutor (block here after precheck already passed!).
                if (pickCount === 3) {
                  yield* Deferred.succeed(pickEntered, undefined);
                  yield* Deferred.await(pickRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootPickRace, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootPickRace,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(pickEntered);

            // Switch OFF while `startInternal` is blocked inside tutor selection.
            yield* settings.updateSettings({ autoWriteNextChapter: false });
            yield* Effect.yieldNow;
            yield* Deferred.succeed(pickRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(pickHarness.launches).toHaveLength(0);
            const saved = (yield* registry.list).find((item) => item.courseUid === "uid-pick-race");
            expect(saved?.writing).toBeUndefined();
          }).pipe(Effect.provide(pickHarness.layer));

          // H4 (Round 3): folder swap DURING tutor selection aborts at final disk UID revalidation.
          const rootMidSwap = `${baseDir}/courses/mid-swap`;
          const rootMidSwapB = `${baseDir}/courses/mid-swap-b`;
          const rootMidSwapOld = `${baseDir}/courses/mid-swap-old`;
          writeThreeChapterCourse(rootMidSwap, {
            courseUid: "uid-mid-swap-a",
            courseId: "mid-swap-a",
          });
          writeThreeChapterCourse(rootMidSwapB, {
            courseUid: "uid-mid-swap-b",
            courseId: "mid-swap-b",
          });
          const midPickEntered = yield* Deferred.make<void>();
          const midPickRelease = yield* Deferred.make<void>();
          let midPickCount = 0;
          const midSwapHarness = makeHarness(baseDir, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                midPickCount += 1;
                if (midPickCount === 3) {
                  yield* Deferred.succeed(midPickEntered, undefined);
                  yield* Deferred.await(midPickRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootMidSwap, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootMidSwap,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(midPickEntered);

            // Swap the folder to Course B while `startInternal` is mid-flight in tutor selection!
            NodeFS.renameSync(rootMidSwap, rootMidSwapOld);
            NodeFS.renameSync(rootMidSwapB, rootMidSwap);
            yield* Deferred.succeed(midPickRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(midSwapHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(midSwapHarness.layer));

          // H3 (Round 2): saved result in Course A at `/folder` cannot authorize Course B if B replaces `/folder`.
          const rootSwap = `${baseDir}/courses/swap-folder`;
          const rootSwapB = `${baseDir}/courses/swap-folder-b`;
          const rootSwapOld = `${baseDir}/courses/swap-folder-old`;
          writeThreeChapterCourse(rootSwap, { courseUid: "uid-swap-a", courseId: "swap-a" });
          writeThreeChapterCourse(rootSwapB, { courseUid: "uid-swap-b", courseId: "swap-b" });
          const swapHarness = makeHarness(baseDir, { autoWriteNextChapter: false });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            // Qualify Course B while switch is OFF so B is already past halfway on disk.
            yield* learn.markRead({ workspaceRoot: rootSwapB, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootSwapB,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* settings.updateSettings({ autoWriteNextChapter: true });
            yield* Effect.yieldNow;

            // Save a qualifying result in Course A at `rootSwap` -> queues debounced check for `uid-swap-a`.
            yield* learn.markRead({ workspaceRoot: rootSwap, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootSwap,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });

            // Before the 5s debounce fires, move Course A out and move already-qualified Course B into `rootSwap`.
            NodeFS.renameSync(rootSwap, rootSwapOld);
            NodeFS.renameSync(rootSwapB, rootSwap);

            // When `uid-swap-a`'s debounced check fires on `rootSwap`, UID mismatch (`uid-swap-b`) aborts!
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(swapHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(swapHarness.layer));
        }),
      ),
  );

  it.effect(
    "reconciles fresh authoritative usage over stale chat limits, upgrades snooze-only recovery without overwriting learner cancel, and skips equal-timestamp duplicates (R2 M3, M4, M5)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          // M3 (Round 2) + M4 + M5: fresh authoritative usage report clears a stale chat-derived limit
          // without resetAt, snooze-only recovery upgrades, and equal-timestamp duplicates stay skipped.
          const rootOrig = `${baseDir}/courses/copy-a`;
          const rootDup = `${baseDir}/courses/copy-b`;
          writeThreeChapterCourse(rootOrig, { courseUid: "uid-orig", courseId: "same-id" });
          writeThreeChapterCourse(rootDup, { courseUid: "uid-dup", courseId: "same-id" });
          const claudeWithRefresh: AgentStub = {
            instanceId: "claudeAgent",
            driver: "claudeAgent",
            models: ["claude-default"],
          };
          const harness2 = makeHarness(baseDir, {
            autoWriteNextChapter: true,
            agents: [claudeWithRefresh],
            defaultModelSelection: defaultModel,
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            const sharedAt = "2026-12-28T09:00:00.000Z";
            yield* registry.modify((entries) =>
              Effect.succeed({
                next: [
                  ...entries,
                  LearnRegistryRepository.createLearnRegistryEntry({
                    courseUid: "uid-orig",
                    courseId: "same-id",
                    workspaceRoot: rootOrig,
                    title: "Same",
                    at: sharedAt,
                  }),
                  LearnRegistryRepository.createLearnRegistryEntry({
                    courseUid: "uid-dup",
                    courseId: "same-id",
                    workspaceRoot: rootDup,
                    title: "Same",
                    at: sharedAt,
                  }),
                ],
                result: undefined,
              }),
            );

            // Qualifying the duplicate folder (`copy-b`, equal createdAt) must NOT auto-start (M5).
            yield* learn.markRead({ workspaceRoot: rootDup, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootDup,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(harness2.launches).toHaveLength(0);

            // Seed a stale chat-derived usage_limit failure WITHOUT resetAt at 09:30 -> blocks initially.
            const staleChat = ThreadId.make("stale-limit-chat");
            harness2.chats.add(staleChat, {
              modelSelection: defaultModel,
              initialStatus: "failed",
            });
            harness2.chats.chat(staleChat).runs[0]!.completedAt = DateTime.makeUnsafe(
              "2026-12-28T09:30:00.000Z",
            );
            harness2.chats.chat(staleChat).runs[0]!.failure = {
              class: "usage_limit",
              message: "Quota reached",
              resetAt: null,
            };

            yield* learn.markRead({ workspaceRoot: rootOrig, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootOrig,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(harness2.launches).toHaveLength(0);

            // A sparse token tick (`applyUsageLimitsUpdate`) bumps merged `checkedAt` past 09:30
            // without a full probe -> must NOT clear the genuine chat-derived limit (R3 M2)!
            claudeWithRefresh.usageLimits = applyUsageLimitsUpdate({
              previous: {
                checkedAt: "2026-12-28T09:00:00.000Z",
                windows: [
                  {
                    id: "five_hour",
                    kind: "session",
                    label: "5-hour",
                    usedPercent: 80,
                    resetsAt: "2026-12-28T15:00:00.000Z",
                  },
                ],
              },
              update: {
                windows: [
                  {
                    id: "five_hour",
                    kind: "session",
                    label: "5-hour",
                    usedPercent: 85,
                    resetsAt: "2026-12-28T15:00:00.000Z",
                  },
                ],
              },
              checkedAt: "2026-12-28T10:00:02.000Z",
            });
            yield* writer.notifyProviderUsageChanged;
            yield* writer.sweepAutoWrite;
            expect(harness2.launches).toHaveLength(0);

            // Newer full authoritative probe checked AFTER 09:30 confirms available capacity -> clears stale hold!
            claudeWithRefresh.usageLimits = {
              checkedAt: "2026-12-28T10:00:05.000Z",
              windows: [
                {
                  id: "five_hour",
                  kind: "session",
                  label: "5-hour",
                  usedPercent: 15,
                  resetsAt: "2026-12-28T15:00:00.000Z",
                },
              ],
            };
            yield* writer.notifyProviderUsageChanged;
            yield* writer.sweepAutoWrite;
            expect(harness2.launches).toHaveLength(1);

            // M4: general snooze-only recovery (`limit-arm:...`, autoResume: false, snooze: true)
            // is upgraded to autoResume: true; explicit learner cancel is never overwritten.
            const threadId = harness2.launches[0]!.threadId;
            const resetAt = "2026-12-28T15:00:00.000Z";
            harness2.chats.endRun(threadId, "failed", {
              class: "usage_limit",
              message: "Limit reached",
              resetAt,
            });
            harness2.chats.chat(threadId).limitRecovery = {
              runId: `${threadId}-run-1`,
              resetAt,
              autoResume: false,
              snooze: true,
              requestId: `limit-arm:${threadId}:${threadId}-run-1:${Date.parse(resetAt)}`,
            };
            yield* writer.follow(threadId);
            expect(harness2.chats.chat(threadId).limitRecovery).toMatchObject({
              runId: `${threadId}-run-1`,
              resetAt,
              autoResume: true,
            });

            harness2.chats.chat(threadId).limitRecovery = {
              runId: `${threadId}-run-1`,
              resetAt,
              autoResume: false,
              snooze: true,
              requestId: "learner-cancel-cmd",
            };
            yield* writer.follow(threadId);
            expect(harness2.chats.chat(threadId).limitRecovery?.autoResume).toBe(false);
          }).pipe(Effect.provide(harness2.layer));
        }),
      ),
  );

  it.effect(
    "drops stale sweep epochs across off/on cycles, isolates epoch-scoped Git-save waiters, and propagates first-save courseUid (R3 H2, M1, M3)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          // R3 H2: Course A and Course B both enter `toCheck` in one sweep; block Course A inside
          // tutor selection, toggle OFF then ON, release A -> NEITHER A nor B launches!
          const rootEpochA = `${baseDir}/courses/epoch-a`;
          const rootEpochB = `${baseDir}/courses/epoch-b`;
          writeThreeChapterCourse(rootEpochA, { courseUid: "uid-epoch-a", courseId: "epoch-a" });
          writeThreeChapterCourse(rootEpochB, { courseUid: "uid-epoch-b", courseId: "epoch-b" });
          const epochPickEntered = yield* Deferred.make<void>();
          const epochPickRelease = yield* Deferred.make<void>();
          let epochPickCount = 0;
          const epochHarness = makeHarness(baseDir, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                epochPickCount += 1;
                if (epochPickCount === 3) {
                  yield* Deferred.succeed(epochPickEntered, undefined);
                  yield* Deferred.await(epochPickRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            for (const root of [rootEpochA, rootEpochB]) {
              yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
              yield* learn.recordExternalCheck({
                workspaceRoot: root,
                nodeSlug: "v3",
                passed: true,
                summary: "Passed",
                verifier: "quiz",
                score: 1,
              });
            }
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(epochPickEntered);

            // Toggle OFF then immediately back ON while A is blocked and B is still waiting in `toCheck`.
            yield* settings.updateSettings({ autoWriteNextChapter: false });
            yield* Effect.yieldNow;
            yield* settings.updateSettings({ autoWriteNextChapter: true });
            yield* Effect.yieldNow;

            yield* Deferred.succeed(epochPickRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(epochHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(epochHarness.layer));

          // R3 M1: Old Git-save waiter from epoch 0 must NOT swallow a new qualifying save after off/on.
          const rootWaiter = `${baseDir}/courses/waiter-epoch`;
          writeThreeChapterCourse(rootWaiter, { courseUid: "uid-waiter", courseId: "waiter" });
          const firstWaitEntered = yield* Deferred.make<void>();
          const secondWaitEntered = yield* Deferred.make<void>();
          const releaseWait = yield* Deferred.make<void>();
          let savePending = true;
          let waitCalls = 0;
          const waiterHistory = Layer.succeed(LearnGitHistory.LearnGitHistory, {
            coursesRoot: `${baseDir}/courses`,
            initCourse: () => Effect.void,
            commitChanges: () => Effect.succeed({ _tag: "Clean" as const }),
            commitInBackground: () => Effect.void,
            whenSaved: () =>
              savePending
                ? Effect.gen(function* () {
                    waitCalls += 1;
                    if (waitCalls === 1) yield* Deferred.succeed(firstWaitEntered, undefined);
                    if (waitCalls === 2) yield* Deferred.succeed(secondWaitEntered, undefined);
                    yield* Deferred.await(releaseWait);
                  })
                : Effect.void,
            hasPendingSave: () => Effect.succeed(savePending),
            hasPendingSaveSync: () => savePending,
            finishSaves: Effect.void,
          });
          const waiterHarness = makeHarness(baseDir, {
            autoWriteNextChapter: true,
            historyLayer: waiterHistory,
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            // Epoch 0 qualifying save registers waiter 1 on the blocked Git save.
            yield* learn.markRead({ workspaceRoot: rootWaiter, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootWaiter,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            yield* Deferred.await(firstWaitEntered);

            // Switch OFF then ON while Git save is STILL blocked, and save a new qualifying result.
            yield* settings.updateSettings({ autoWriteNextChapter: false });
            yield* Effect.yieldNow;
            yield* settings.updateSettings({ autoWriteNextChapter: true });
            yield* Effect.yieldNow;
            yield* learn.recordExternalCheck({
              workspaceRoot: rootWaiter,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed again",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            yield* Deferred.await(secondWaitEntered);

            // Release the Git save -> waiter 1 ignores expired epoch 0, waiter 2 re-queues epoch 1 and launches!
            savePending = false;
            yield* Deferred.succeed(releaseWait, undefined);
            yield* Effect.yieldNow;
            yield* writer.sweepAutoWrite;
            expect(waiterHarness.launches).toHaveLength(1);
            expect(waiterHarness.launches[0]!.title).toBe("Write chapter: Functions");
          }).pipe(Effect.provide(waiterHarness.layer));

          // R3 M3: Directly opened unregistered course with no pre-existing identity.json gets its
          // UID allocated on the very first qualifying save and still triggers automatic writing.
          const firstUidBaseDir = `${baseDir}/first-uid-env`;
          const rootFirstUid = `${firstUidBaseDir}/courses/first-uid`;
          NodeFS.mkdirSync(`${rootFirstUid}/course/nodes/q1`, { recursive: true });
          NodeFS.mkdirSync(`${rootFirstUid}/course/nodes/a2`, { recursive: true });
          NodeFS.writeFileSync(
            `${rootFirstUid}/course/tree.json`,
            JSON.stringify({
              version: 1,
              title: "Course first-uid",
              goal: "First save allocates UID",
              clusters: [
                { id: "c1", title: "Basics", color: "blue" },
                { id: "c2", title: "Next", color: "amber" },
              ],
              nodes: [
                {
                  slug: "q1",
                  title: "Basics Quiz",
                  kind: "quiz",
                  cognitiveType: "concept",
                  cluster: "c1",
                  prerequisites: [],
                },
                {
                  slug: "a2",
                  title: "Basics Note",
                  kind: "article",
                  cognitiveType: "concept",
                  cluster: "c1",
                  prerequisites: ["q1"],
                },
                {
                  slug: "n1",
                  title: "Next Intro",
                  kind: "article",
                  cluster: "c2",
                  prerequisites: ["q1"],
                },
              ],
            }),
          );
          NodeFS.writeFileSync(
            `${rootFirstUid}/course/nodes/q1/material.md`,
            `---\n${JSON.stringify(
              {
                title: "Basics Quiz",
                kind: "quiz",
                quiz: {
                  passThreshold: 0.7,
                  questions: [
                    {
                      id: "q1",
                      kind: "single-choice",
                      prompt: "1+1?",
                      options: ["2", "3"],
                      correctIndices: [0],
                      explanation: "2",
                    },
                    {
                      id: "q2",
                      kind: "single-choice",
                      prompt: "2+2?",
                      options: ["4", "5"],
                      correctIndices: [0],
                      explanation: "4",
                    },
                    {
                      id: "q3",
                      kind: "single-choice",
                      prompt: "3+3?",
                      options: ["6", "7"],
                      correctIndices: [0],
                      explanation: "6",
                    },
                  ],
                },
              },
              null,
              2,
            )}\n---\n\n# Basics Quiz\n`,
          );
          NodeFS.writeFileSync(
            `${rootFirstUid}/course/nodes/a2/material.md`,
            `---\n{"title":"Basics Note","kind":"article"}\n---\n\n# Basics Note\n\nLesson body for Basics Note.\n`,
          );
          expect(NodeFS.existsSync(`${rootFirstUid}/.heurel-learn/identity.json`)).toBe(false);
          const firstUidHarness = makeHarness(firstUidBaseDir, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            // Very first save on this unregistered course allocates `courseUid` inside `LearnCourseResults.save`
            // and qualifies Chapter 1 (1/2 = 50% + quiz) in one step.
            yield* learn.recordExternalCheck({
              workspaceRoot: rootFirstUid,
              nodeSlug: "q1",
              passed: true,
              summary: "Passed first quiz",
              verifier: "quiz",
              score: 1,
            });
            expect(NodeFS.existsSync(`${rootFirstUid}/.heurel-learn/identity.json`)).toBe(true);
            const firstTree = yield* learn.getTree({ workspaceRoot: rootFirstUid });
            expect(firstTree.courseUid).toBeDefined();
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(firstUidHarness.launches).toHaveLength(1);
            expect(firstUidHarness.launches[0]!.title).toBe("Write chapter: Next");
          }).pipe(Effect.provide(firstUidHarness.layer));
        }),
      ),
  );

  it.effect(
    "enforces synchronous OFF/ON generation, durable learnAutoArm revocation, mid-flight tutor-busy, unrelated-model probes, pre-chat suppression, and archive cleanup (R4 H2/H5/M2/M5/L1)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          // R4 H3 + R5 H1: verify `isRevokedLearnAutoArm` matrix with structured `learnAutoArm`
          // ownership (survives snooze-only requestId replacement and restarts).
          const armCmd = makeLearnAutoArmCommandId({
            generation: 0,
            threadId: "t1",
            runId: "r1",
          });
          const structuredArm = {
            requestId: "snooze-only-cmd-from-ui",
            learnAutoArm: { generation: 0 },
          };
          expect(
            isRevokedLearnAutoArm(
              structuredArm,
              { autoWriteNextChapter: false, autoResumeLimitedThreads: false },
              { enabled: false, generation: 1 },
            ),
          ).toBe(true);
          expect(
            isRevokedLearnAutoArm(
              structuredArm,
              { autoWriteNextChapter: true, autoResumeLimitedThreads: false },
              { enabled: true, generation: 1 },
            ),
          ).toBe(true);
          expect(
            isRevokedLearnAutoArm(
              structuredArm,
              { autoWriteNextChapter: false, autoResumeLimitedThreads: true },
              { enabled: false, generation: 1 },
            ),
          ).toBe(false);
          expect(
            isRevokedLearnAutoArm(
              { requestId: "learner-explicit-arm" },
              { autoWriteNextChapter: false, autoResumeLimitedThreads: false },
              { enabled: false, generation: 1 },
            ),
          ).toBe(false);
          expect(
            isRevokedLearnAutoArm(
              { requestId: armCmd, learnAutoArm: { generation: 0 } },
              { autoWriteNextChapter: true, autoResumeLimitedThreads: false },
              { enabled: true, generation: 0 },
            ),
          ).toBe(false);

          // R4 H2: Rapid OFF -> ON with NO yieldNow between updates still bumps generation
          // synchronously, rejecting an in-flight epoch-0 launch while preserving a new gen-1 save!
          const rapidBase = `${baseDir}/rapid`;
          const rootOld = `${rapidBase}/courses/rapid-old`;
          const rootNew = `${rapidBase}/courses/rapid-new`;
          writeThreeChapterCourse(rootOld, { courseUid: "uid-rapid-old", courseId: "rapid-old" });
          writeThreeChapterCourse(rootNew, { courseUid: "uid-rapid-new", courseId: "rapid-new" });
          const rapidEntered = yield* Deferred.make<void>();
          const rapidRelease = yield* Deferred.make<void>();
          let rapidPicks = 0;
          const rapidHarness = makeHarness(rapidBase, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                rapidPicks += 1;
                if (rapidPicks === 3) {
                  yield* Deferred.succeed(rapidEntered, undefined);
                  yield* Deferred.await(rapidRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootOld, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootOld,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(rapidEntered);

            // Commit OFF and ON back-to-back with ZERO yieldNow so the async settings stream has
            // not drained yet, and immediately save a genuinely new gen-1 result in `rootNew`.
            yield* settings.updateSettings({ autoWriteNextChapter: false });
            yield* settings.updateSettings({ autoWriteNextChapter: true });
            yield* learn.markRead({ workspaceRoot: rootNew, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootNew,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed gen 1",
              verifier: "quiz",
              score: 1,
            });
            yield* Deferred.succeed(rapidRelease, undefined);
            yield* Fiber.join(sweepFiber);
            // Old gen-0 course was rejected synchronously; delayed OFF handler must NOT wipe `rootNew`.
            expect(rapidHarness.launches).toHaveLength(0);
            yield* Effect.yieldNow;
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(rapidHarness.launches).toHaveLength(1);
            expect(rapidHarness.launches[0]!.message).toContain("Course rapid-new");
          }).pipe(Effect.provide(rapidHarness.layer));

          // R4 H4 + L1: Archiving before debounce expires clears `pendingAutoChecks` by `courseUid`
          // so unarchiving and sweeping launches nothing; archiving mid-flight rejects reservation.
          const archiveBase = `${baseDir}/archive`;
          const rootArchive = `${archiveBase}/courses/archive-debounce`;
          writeThreeChapterCourse(rootArchive, {
            courseUid: "uid-archive-debounce",
            courseId: "archive-debounce",
          });
          const archiveHarness = makeHarness(archiveBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* registry.modify((entries) =>
              Effect.succeed({
                next: [
                  ...entries,
                  LearnRegistryRepository.createLearnRegistryEntry({
                    courseUid: "uid-archive-debounce",
                    courseId: "archive-debounce",
                    workspaceRoot: rootArchive,
                    title: "Course archive-debounce",
                    at: "2026-12-28T09:00:00.000Z",
                  }),
                ],
                result: undefined,
              }),
            );
            yield* learn.markRead({ workspaceRoot: rootArchive, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootArchive,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            // Archive before 5s debounce expires, then sweep -> must NOT launch.
            yield* writer.closeForArchive("uid-archive-debounce");
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(archiveHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(archiveHarness.layer));

          // R4 H5: Starting a tutor run during tutor selection aborts reservation and defers to tutor-busy.
          const busyBase = `${baseDir}/busy-race`;
          const rootBusyRace = `${busyBase}/courses/busy-race`;
          writeThreeChapterCourse(rootBusyRace, {
            courseUid: "uid-busy-race",
            courseId: "busy-race",
          });
          const busyEntered = yield* Deferred.make<void>();
          const busyRelease = yield* Deferred.make<void>();
          let busyPicks = 0;
          const busyHarness = makeHarness(busyBase, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                busyPicks += 1;
                if (busyPicks === 3) {
                  yield* Deferred.succeed(busyEntered, undefined);
                  yield* Deferred.await(busyRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const projects = yield* ProjectService.ProjectService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            const project = yield* projects.create({
              commandId: CommandId.make("cmd-busy-race"),
              projectId: ProjectId.make("proj-busy-race"),
              workspaceRoot: rootBusyRace,
              title: "Busy Race",
            });
            yield* learn.markRead({ workspaceRoot: rootBusyRace, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootBusyRace,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(busyEntered);
            // A tutor starts working in this course while `startInternal` is mid-flight.
            busyHarness.chats.add(ThreadId.make("tutor-mid-flight"), {
              projectId: project.id,
              initialStatus: "running",
            });
            yield* Deferred.succeed(busyRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(busyHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(busyHarness.layer));

          // R4 M2: A full provider report containing only a window for an unrelated model does NOT
          // clear a genuine chat-derived limit hold on `claude-default`.
          const modelScopeBase = `${baseDir}/model-scope`;
          const rootModelScope = `${modelScopeBase}/courses/model-scope`;
          writeThreeChapterCourse(rootModelScope, {
            courseUid: "uid-model-scope",
            courseId: "model-scope",
          });
          const unrelatedModelAgent: AgentStub = {
            instanceId: "claudeAgent",
            driver: "claudeAgent",
            models: ["claude-default"],
            usageLimits: {
              checkedAt: "2026-12-28T10:00:05.000Z",
              windows: [
                {
                  id: "other_model_window",
                  kind: "session",
                  label: "Other Model",
                  usedPercent: 5,
                  modelIds: ["some-other-model"],
                  resetsAt: "2026-12-28T15:00:00.000Z",
                },
              ],
            },
          };
          const modelScopeHarness = makeHarness(modelScopeBase, {
            autoWriteNextChapter: true,
            agents: [unrelatedModelAgent],
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T09:30:00.000Z"));
            yield* Effect.yieldNow;

            modelScopeHarness.chats.add(ThreadId.make("other-limited-chat"), {
              projectId: ProjectId.make("proj-other"),
              modelSelection: defaultModel,
            });
            modelScopeHarness.chats.endRun(ThreadId.make("other-limited-chat"), "failed", {
              class: "usage_limit",
              message: "Limit reached",
              resetAt: "2026-12-28T15:00:00.000Z",
            });
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));

            yield* learn.markRead({ workspaceRoot: rootModelScope, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootModelScope,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(modelScopeHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(modelScopeHarness.layer));

          // R4 M5: Pre-chat launch failure rolls back orphan record AND suppresses automatic retries
          // on subsequent saves until an explicit learner click clears it (Case #31).
          const failLaunchBase = `${baseDir}/fail-launch`;
          const rootFailLaunch = `${failLaunchBase}/courses/fail-launch`;
          writeThreeChapterCourse(rootFailLaunch, {
            courseUid: "uid-fail-launch",
            courseId: "fail-launch",
          });
          let launchAttempts = 0;
          let shouldFailLaunch = true;
          const failLaunchHarness = makeHarness(failLaunchBase, {
            autoWriteNextChapter: true,
            onLaunch: ({ threadId, projectId, modelSelection }) =>
              Effect.gen(function* () {
                launchAttempts += 1;
                if (shouldFailLaunch) {
                  return yield* new LearnStorageError({
                    operation: "write",
                    path: rootFailLaunch,
                    cause: "simulated pre-chat launch failure",
                  });
                }
                failLaunchHarness.chats.add(threadId, { projectId, modelSelection });
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootFailLaunch, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootFailLaunch,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(launchAttempts).toBe(1);
            expect(failLaunchHarness.launches).toHaveLength(0);

            // Saving another result must NOT automatically retry the failed stage.
            shouldFailLaunch = false;
            yield* learn.recordExternalCheck({
              workspaceRoot: rootFailLaunch,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed again",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(launchAttempts).toBe(1);

            // Explicit learner click clears suppression and launches cleanly.
            const failTree = yield* learn.getTree({ workspaceRoot: rootFailLaunch });
            const failProgress = learnStagedProgress(failTree.nodes, failTree.clusters ?? []);
            const failStage = failProgress === null ? null : learnStagedStageKey(failProgress);
            expect(failStage).not.toBeNull();
            const started = yield* writer.start({
              workspaceRoot: rootFailLaunch,
              courseUid: "uid-fail-launch",
              stage: failStage!,
            });
            expect(started._tag).toBe("Started");
            expect(launchAttempts).toBe(2);
          }).pipe(Effect.provide(failLaunchHarness.layer));
        }),
      ),
  );

  it.effect(
    "preserves learnAutoArm through snooze-only updates, blocks launch under deletion guard or newly known limit, respects Antigravity pool boundaries, isolates mid-sweep revisions/archive, and persists pre-chat failure suppression across restart (R5 H1–H3, M1–M3, L1)",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          // R5 H1: snooze-only update preserves `learnAutoArm` ownership so switch-off still disarms.
          const snoozeBase = `${baseDir}/snooze-own`;
          const rootSnooze = `${snoozeBase}/courses/snooze-own`;
          writeThreeChapterCourse(rootSnooze, {
            courseUid: "uid-snooze-own",
            courseId: "snooze-own",
          });
          const snoozeHarness = makeHarness(snoozeBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const settings = yield* ServerSettings.ServerSettingsService;
            const threads = yield* ThreadManagementService.ThreadManagementService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootSnooze, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootSnooze,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(snoozeHarness.launches).toHaveLength(1);
            const threadId = snoozeHarness.launches[0]!.threadId;
            const resetAt = "2026-12-28T15:00:00.000Z";
            snoozeHarness.chats.endRun(threadId, "failed", {
              class: "usage_limit",
              message: "Limit reached",
              resetAt,
            });
            yield* writer.follow(threadId);
            expect(snoozeHarness.chats.chat(threadId).limitRecovery?.autoResume).toBe(true);
            expect(snoozeHarness.chats.chat(threadId).limitRecovery?.learnAutoArm).toEqual({
              generation: 0,
            });

            // Learner chooses "Snooze until reset" (omits `autoResume`, replaces `requestId`).
            yield* threads.dispatch({
              type: "thread.metadata.update",
              commandId: CommandId.make("ui-snooze-only-click"),
              threadId,
              limitRecovery: {
                runId: RunId.make(snoozeHarness.chats.chat(threadId).limitRecovery!.runId),
                resetAt,
                snooze: true,
              },
            });
            expect(snoozeHarness.chats.chat(threadId).limitRecovery?.autoResume).toBe(true);
            expect(snoozeHarness.chats.chat(threadId).limitRecovery?.learnAutoArm).toEqual({
              generation: 0,
            });

            // Turning automatic chapters OFF must STILL disarm it despite the snooze-only update!
            yield* settings.updateSettings({ autoWriteNextChapter: false });
            yield* Effect.yieldNow;
            expect(snoozeHarness.chats.chat(threadId).limitRecovery?.autoResume).toBe(false);
          }).pipe(Effect.provide(snoozeHarness.layer));

          // R5 H2 + R6 L2: interrupt-safe `withDeleteGuard` cancels pending automatic work and blocks launch.
          const delBase = `${baseDir}/del-guard`;
          const rootDel = `${delBase}/courses/del-guard`;
          writeThreeChapterCourse(rootDel, { courseUid: "uid-del-guard", courseId: "del-guard" });
          const delHarness = makeHarness(delBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootDel, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootDel,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* writer.withDeleteGuard("uid-del-guard")(
              Effect.gen(function* () {
                yield* TestClock.adjust("6 seconds");
                yield* writer.sweepAutoWrite;
                expect(delHarness.launches).toHaveLength(0);
              }),
            );
          }).pipe(Effect.provide(delHarness.layer));

          // R5 H3 + R6 H3/L1: newly known usage limit arriving AFTER `startInternal`'s initial
          // limit check (during Step B's post-reservation final check, call #5) rolls back the
          // unused reservation with zero launches AND installs the limit waiting state!
          const limitRaceBase = `${baseDir}/limit-race`;
          const rootLimitRace = `${limitRaceBase}/courses/limit-race`;
          writeThreeChapterCourse(rootLimitRace, {
            courseUid: "uid-limit-race",
            courseId: "limit-race",
          });
          const limitEntered = yield* Deferred.make<void>();
          const limitRelease = yield* Deferred.make<void>();
          let limitPicks = 0;
          const limitRaceHarness = makeHarness(limitRaceBase, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                limitPicks += 1;
                // Calls 1-2: evaluateAutoWrite (pick + limit); Calls 3-4: startInternal (pick + initial limit);
                // Call 5: Step B final `findKnownTutorLimit` AFTER reservation and `verifyDiskCourseIdentity`!
                if (limitPicks === 5) {
                  yield* Deferred.succeed(limitEntered, undefined);
                  yield* Deferred.await(limitRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            const events = yield* Queue.unbounded<unknown>();
            yield* writer.stream({ includeAutoWrite: true }).pipe(
              Stream.runForEach((event) => Queue.offer(events, event)),
              Effect.forkScoped,
            );
            yield* Queue.take(events); // initial snapshot

            yield* learn.markRead({ workspaceRoot: rootLimitRace, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootLimitRace,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(limitEntered);
            // Another chat on the same tutor hits a usage limit AFTER initial limit check & disk verify!
            limitRaceHarness.chats.add(ThreadId.make("mid-limit-chat"), {
              projectId: ProjectId.make("proj-other"),
              modelSelection: defaultModel,
            });
            limitRaceHarness.chats.endRun(ThreadId.make("mid-limit-chat"), "failed", {
              class: "usage_limit",
              message: "Limit reached",
              resetAt: "2026-12-28T15:00:00.000Z",
            });
            yield* Deferred.succeed(limitRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(limitRaceHarness.launches).toHaveLength(0);
            const saved = (yield* registry.list).find(
              (item) => item.courseUid === "uid-limit-race",
            );
            expect(saved?.writing).toBeUndefined();
            const waitingEvent = yield* Queue.take(events);
            expect(waitingEvent).toMatchObject({
              _tag: "AutoWriteUpsert",
              course: {
                courseUid: "uid-limit-race",
                autoWrite: { limitUntil: "2026-12-28T15:00:00.000Z" },
              },
            });
          }).pipe(Effect.scoped, Effect.provide(limitRaceHarness.layer));

          // R5 M1: Antigravity Claude model + healthy `gemini-5h` window does NOT clear Claude hold.
          const agyBase = `${baseDir}/agy-pool`;
          const rootAgy = `${agyBase}/courses/agy-pool`;
          writeThreeChapterCourse(rootAgy, { courseUid: "uid-agy-pool", courseId: "agy-pool" });
          const agyClaudeModel: ModelSelection = {
            instanceId: ProviderInstanceId.make("antigravity"),
            model: "claude-sonnet-4-6",
          };
          const agyHarness = makeHarness(agyBase, {
            autoWriteNextChapter: true,
            defaultModelSelection: agyClaudeModel,
            agents: [
              {
                instanceId: "antigravity",
                driver: "antigravity",
                models: ["claude-sonnet-4-6", "gemini-4-neon"],
                usageLimits: {
                  checkedAt: "2026-12-28T10:00:05.000Z",
                  windows: [
                    {
                      id: "gemini-5h",
                      kind: "session",
                      label: "Gemini 5-hour",
                      usedPercent: 10,
                      resetsAt: "2026-12-28T15:00:00.000Z",
                    },
                  ],
                },
              },
            ],
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T09:30:00.000Z"));
            yield* Effect.yieldNow;
            agyHarness.chats.add(ThreadId.make("agy-claude-limited"), {
              projectId: ProjectId.make("proj-agy"),
              modelSelection: agyClaudeModel,
            });
            agyHarness.chats.endRun(ThreadId.make("agy-claude-limited"), "failed", {
              class: "usage_limit",
              message: "Claude pool exhausted",
              resetAt: "2026-12-28T15:00:00.000Z",
            });
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* learn.markRead({ workspaceRoot: rootAgy, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootAgy,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(agyHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(agyHarness.layer));

          // R5 M2: Already-selected Course B in `toCheck` respects a newer 5-second debounce AND
          // aborts if archived mid-sweep while Course A is blocked.
          const midSweepBase = `${baseDir}/mid-sweep`;
          const rootSweepA = `${midSweepBase}/courses/sweep-a`;
          const rootSweepB = `${midSweepBase}/courses/sweep-b`;
          const rootSweepC = `${midSweepBase}/courses/sweep-c`;
          writeThreeChapterCourse(rootSweepA, { courseUid: "uid-sweep-a", courseId: "sweep-a" });
          writeThreeChapterCourse(rootSweepB, { courseUid: "uid-sweep-b", courseId: "sweep-b" });
          writeThreeChapterCourse(rootSweepC, { courseUid: "uid-sweep-c", courseId: "sweep-c" });
          const sweepEntered = yield* Deferred.make<void>();
          const sweepRelease = yield* Deferred.make<void>();
          let sweepPicks = 0;
          const midSweepHarness = makeHarness(midSweepBase, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                sweepPicks += 1;
                if (sweepPicks === 3) {
                  yield* Deferred.succeed(sweepEntered, undefined);
                  yield* Deferred.await(sweepRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            for (const root of [rootSweepA, rootSweepB, rootSweepC]) {
              yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
              yield* learn.recordExternalCheck({
                workspaceRoot: root,
                nodeSlug: "v3",
                passed: true,
                summary: "Passed",
                verifier: "quiz",
                score: 1,
              });
            }
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(sweepEntered);

            // While A is mid-evaluation (and B + C are already in `toCheck`):
            // - Save a new result in B (resets B's 5s debounce to T+5s)
            // - Archive C (bumps C's lifecycleEpoch)
            yield* learn.recordExternalCheck({
              workspaceRoot: rootSweepB,
              nodeSlug: "v3",
              passed: true,
              summary: "Newer save",
              verifier: "quiz",
              score: 1,
            });
            yield* writer.closeForArchive("uid-sweep-c");
            // Cancel A mid-flight via `withDeleteGuard` (forked while A holds course lock) so A
            // aborts cleanly and B/C aren't blocked by other-course.
            const deleteAFiber = yield* writer
              .withDeleteGuard("uid-sweep-a")(Effect.void)
              .pipe(Effect.forkChild);
            yield* Effect.yieldNow;
            yield* Deferred.succeed(sweepRelease, undefined);
            yield* Fiber.join(deleteAFiber);
            yield* Fiber.join(sweepFiber);
            // Neither B (newer 5s debounce) nor C (archived mid-sweep) may launch yet!
            expect(midSweepHarness.launches).toHaveLength(0);
            // After B's newer 5s debounce elapses, ONLY B launches (never C)!
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(midSweepHarness.launches).toHaveLength(1);
            expect(midSweepHarness.launches[0]!.message).toContain("Course sweep-b");
          }).pipe(Effect.provide(midSweepHarness.layer));

          // R5 M3: Pre-chat automatic launch failure persists `suppressedAutoStage` in registry and
          // still suppresses retries after a simulated server restart!
          const persistFailBase = `${baseDir}/persist-fail`;
          const rootPersistFail = `${persistFailBase}/courses/persist-fail`;
          writeThreeChapterCourse(rootPersistFail, {
            courseUid: "uid-persist-fail",
            courseId: "persist-fail",
          });
          const boot1Harness = makeHarness(persistFailBase, {
            autoWriteNextChapter: true,
            onLaunch: () =>
              new LearnStorageError({
                operation: "write",
                path: rootPersistFail,
                cause: "pre-chat failure on boot 1",
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootPersistFail, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootPersistFail,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(boot1Harness.launches).toHaveLength(0);
          }).pipe(Effect.provide(boot1Harness.layer));

          // Simulated server restart: fresh `LearnChapterWriter` layer on the same persisted state!
          const boot2Harness = makeHarness(persistFailBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:05:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.recordExternalCheck({
              workspaceRoot: rootPersistFail,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed after restart",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            // Durable `suppressedAutoStage` in registry still prevents automatic retry after restart!
            expect(boot2Harness.launches).toHaveLength(0);
          }).pipe(Effect.provide(boot2Harness.layer));

          // R6 H2 + R7 M2/L2: Stopping Course A while its tutor ignores Stop retains occupancy
          // across the 40s timeout (even with explicit scheduler invalidation), then releases
          // occupancy once A's authoring family ends — even if an unrelated manual tutor is active
          // in Course A's project (Case #30).
          const stopOccBase = `${baseDir}/stop-occ`;
          const rootOccA = `${stopOccBase}/courses/occ-a`;
          const rootOccB = `${stopOccBase}/courses/occ-b`;
          writeThreeChapterCourse(rootOccA, { courseUid: "uid-occ-a", courseId: "occ-a" });
          writeThreeChapterCourse(rootOccB, { courseUid: "uid-occ-b", courseId: "occ-b" });
          const stopOccHarness = makeHarness(stopOccBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            for (const root of [rootOccA, rootOccB]) {
              yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
              yield* learn.recordExternalCheck({
                workspaceRoot: root,
                nodeSlug: "v3",
                passed: true,
                summary: "Passed",
                verifier: "quiz",
                score: 1,
              });
            }
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(stopOccHarness.launches).toHaveLength(1);
            const threadA = stopOccHarness.launches[0]!.threadId;
            const projA = stopOccHarness.launches[0]!.projectId;
            // Make Course A's tutor ignore both graceful and forced stop.
            stopOccHarness.chats.chat(threadA).stopsWith = "never";
            yield* writer.stop({ workspaceRoot: rootOccA, courseUid: "uid-occ-a" });
            yield* Effect.yieldNow;
            // Explicitly invalidate the sweep so `isIdle` cannot short-circuit (R7 L2).
            yield* writer.notifyAutoWriteChanged;
            yield* writer.sweepAutoWrite;
            expect(stopOccHarness.launches).toHaveLength(1);

            // Advance past the 40s stop+force-stop timeout: A is still running so B stays blocked.
            yield* TestClock.adjust("45 seconds");
            yield* Effect.yieldNow;
            yield* writer.notifyAutoWriteChanged;
            yield* writer.sweepAutoWrite;
            expect(stopOccHarness.launches).toHaveLength(1);

            // Once A's authoring thread actually ends, an unrelated manual tutor in A's project
            // must NOT keep B blocked, and `follow(threadA)` releases occupancy for B (R7 M2)!
            stopOccHarness.chats.add(ThreadId.make("unrelated-manual-in-a"), {
              projectId: projA,
              initialStatus: "running",
            });
            stopOccHarness.chats.endRun(threadA, "interrupted");
            yield* writer.follow(threadA);
            yield* writer.sweepAutoWrite;
            expect(stopOccHarness.launches).toHaveLength(2);
            expect(stopOccHarness.launches[1]!.message).toContain("Course occ-b");
          }).pipe(Effect.provide(stopOccHarness.layer));

          // R7 H3 + R8 M2/L2: A completed automatic parent writes all its lessons so `writing`
          // clears immediately (chapter opens), while persisting `activeAutoThreadId` so occupancy
          // survives BOTH helper activity AND a simulated server restart until the helper ends.
          const helperOccBase = `${baseDir}/helper-occ`;
          const rootHelpA = `${helperOccBase}/courses/help-a`;
          const rootHelpB = `${helperOccBase}/courses/help-b`;
          const courseHelpA = writeThreeChapterCourse(rootHelpA, {
            courseUid: "uid-help-a",
            courseId: "help-a",
          });
          writeThreeChapterCourse(rootHelpB, { courseUid: "uid-help-b", courseId: "help-b" });
          const helperOccHarness = makeHarness(helperOccBase, { autoWriteNextChapter: true });
          let persistedThreadA = ThreadId.make("placeholder-a");
          let persistedProjA = ProjectId.make("placeholder-proj-a");
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            for (const root of [rootHelpA, rootHelpB]) {
              yield* learn.markRead({ workspaceRoot: root, nodeSlug: "v1" });
              yield* learn.recordExternalCheck({
                workspaceRoot: root,
                nodeSlug: "v3",
                passed: true,
                summary: "Passed",
                verifier: "quiz",
                score: 1,
              });
            }
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(helperOccHarness.launches).toHaveLength(1);
            persistedThreadA = helperOccHarness.launches[0]!.threadId;
            persistedProjA = helperOccHarness.launches[0]!.projectId;
            const helperA = ThreadId.make("helper-of-auto-a");
            helperOccHarness.chats.add(helperA, {
              helperOf: persistedThreadA,
              projectId: persistedProjA,
              initialStatus: "running",
            });
            // Write BOTH Functions lessons so the chapter is ready and `writing` clears immediately!
            courseHelpA.writeLesson("f1");
            courseHelpA.writeLesson("f2");
            helperOccHarness.chats.endRun(persistedThreadA, "completed");
            yield* writer.follow(persistedThreadA);
            const entryAfterReady = (yield* registry.list).find(
              (item) => item.courseUid === "uid-help-a",
            );
            expect(entryAfterReady?.writing).toBeUndefined();
            expect(entryAfterReady?.activeAutoThreadId).toBe(persistedThreadA);

            yield* writer.notifyAutoWriteChanged;
            yield* writer.sweepAutoWrite;
            // B MUST stay blocked while A's helper is still running!
            expect(helperOccHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(helperOccHarness.layer));

          // Simulate server restart with the same persisted registry and still-running helper!
          const helperOccBoot2 = makeHarness(helperOccBase, { autoWriteNextChapter: true });
          const helperABoot2 = ThreadId.make("helper-of-auto-a");
          helperOccBoot2.chats.add(persistedThreadA, {
            projectId: persistedProjA,
            initialStatus: "completed",
          });
          helperOccBoot2.chats.add(helperABoot2, {
            helperOf: persistedThreadA,
            projectId: persistedProjA,
            initialStatus: "running",
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:05:00.000Z"));
            yield* writer.reconcileOnStart;
            yield* learn.recordExternalCheck({
              workspaceRoot: rootHelpB,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed after restart",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            // Across restart, persisted `activeAutoThreadId` still blocks B while helper runs!
            expect(helperOccBoot2.launches).toHaveLength(0);

            // End helper -> notify -> B launches and `activeAutoThreadId` is cleared!
            helperOccBoot2.chats.endRun(helperABoot2, "completed");
            yield* writer.notifyAutoWriteChanged;
            yield* writer.sweepAutoWrite;
            expect(helperOccBoot2.launches).toHaveLength(1);
            expect(helperOccBoot2.launches[0]!.message).toContain("Course help-b");
            const entryCleared = (yield* registry.list).find(
              (item) => item.courseUid === "uid-help-a",
            );
            expect(entryCleared?.activeAutoThreadId).toBeUndefined();
          }).pipe(Effect.provide(helperOccBoot2.layer));

          // R7 H2: Folder swap at Step B lookup #5 is caught by final disk identity verification
          // before reservation and never launches into the replacement course folder.
          const swap5Base = `${baseDir}/swap-stepb`;
          const rootSwapA = `${swap5Base}/courses/swap-a`;
          const rootSwapB = `${swap5Base}/courses/swap-b-tmp`;
          const rootSwapArchived = `${swap5Base}/courses/swap-a-moved`;
          writeThreeChapterCourse(rootSwapA, { courseUid: "uid-swap-a", courseId: "swap-a" });
          writeThreeChapterCourse(rootSwapB, { courseUid: "uid-swap-b", courseId: "swap-b" });
          const swap5Entered = yield* Deferred.make<void>();
          const swap5Release = yield* Deferred.make<void>();
          let swap5Picks = 0;
          const swap5Harness = makeHarness(swap5Base, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                swap5Picks += 1;
                if (swap5Picks === 5) {
                  yield* Deferred.succeed(swap5Entered, undefined);
                  yield* Deferred.await(swap5Release);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootSwapA, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootSwapA,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(swap5Entered);
            // Swap Course A's folder for Course B while lookup #5 is blocked.
            NodeFS.renameSync(rootSwapA, rootSwapArchived);
            NodeFS.renameSync(rootSwapB, rootSwapA);
            yield* Deferred.succeed(swap5Release, undefined);
            yield* Fiber.join(sweepFiber);
            expect(swap5Harness.launches).toHaveLength(0);
          }).pipe(Effect.provide(swap5Harness.layer));

          // R7 M1: An unrelated `notifyAutoWriteChanged` during Step B rolls back AND requeues
          // the consumed course so the next sweep launches it cleanly.
          const changedRequeueBase = `${baseDir}/changed-requeue`;
          const rootChanged = `${changedRequeueBase}/courses/changed-course`;
          writeThreeChapterCourse(rootChanged, {
            courseUid: "uid-changed-course",
            courseId: "changed-course",
          });
          const changedEntered = yield* Deferred.make<void>();
          const changedRelease = yield* Deferred.make<void>();
          let changedPicks = 0;
          const changedHarness = makeHarness(changedRequeueBase, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                changedPicks += 1;
                if (changedPicks === 5) {
                  yield* Deferred.succeed(changedEntered, undefined);
                  yield* Deferred.await(changedRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootChanged, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootChanged,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(changedEntered);
            // Simulate an unrelated chat event bumping `sweepChangeVersion` during Step B.
            yield* writer.notifyAutoWriteChanged;
            yield* Deferred.succeed(changedRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(changedHarness.launches).toHaveLength(0);
            // Next sweep must still have the requeued course and launch it!
            yield* writer.sweepAutoWrite;
            expect(changedHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(changedHarness.layer));

          // R7 M4: A failing quiz retry saved during Step B rejects the stale revision even after
          // 6 seconds have passed (debounce deadline expired).
          const failRetryBase = `${baseDir}/fail-retry-stepb`;
          const rootFailRetry = `${failRetryBase}/courses/fail-retry`;
          writeThreeChapterCourse(rootFailRetry, {
            courseUid: "uid-fail-retry",
            courseId: "fail-retry",
          });
          const failRetryEntered = yield* Deferred.make<void>();
          const failRetryRelease = yield* Deferred.make<void>();
          let failRetryPicks = 0;
          const failRetryHarness = makeHarness(failRetryBase, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                failRetryPicks += 1;
                if (failRetryPicks === 5) {
                  yield* Deferred.succeed(failRetryEntered, undefined);
                  yield* Deferred.await(failRetryRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootFailRetry, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootFailRetry,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(failRetryEntered);
            // Failing quiz retry arrives AND 6 seconds pass (past the newer debounce deadline).
            yield* learn.recordExternalCheck({
              workspaceRoot: rootFailRetry,
              nodeSlug: "v3",
              passed: false,
              summary: "Failed retry",
              verifier: "quiz",
              score: 0,
            });
            yield* TestClock.adjust("6 seconds");
            yield* Deferred.succeed(failRetryRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(failRetryHarness.launches).toHaveLength(0);
            // Step 5-2 preserves an already-passed quiz when a recheck fails, so after the stale
            // Step B revision is rejected, re-sweeping on the fresh revision launches once.
            yield* writer.sweepAutoWrite;
            expect(failRetryHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(failRetryHarness.layer));

          // R7 M5: Moving a failed automatic course preserves `suppressedAutoStage` across
          // `finishMovedCourse` so saving another qualifying result does not retry without a click.
          const movedFailBase = `${baseDir}/moved-fail`;
          const rootMovedOld = `${movedFailBase}/courses/moved-old`;
          const rootMovedNew = `${movedFailBase}/courses/moved-new`;
          writeThreeChapterCourse(rootMovedOld, {
            courseUid: "uid-moved-fail",
            courseId: "moved-fail",
          });
          const movedFailHarness = makeHarness(movedFailBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootMovedOld, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootMovedOld,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(movedFailHarness.launches).toHaveLength(1);
            const failedThread = movedFailHarness.launches[0]!.threadId;
            movedFailHarness.chats.endRun(failedThread, "failed", {
              class: "unknown",
              message: "Failed before writing",
            });
            yield* writer.follow(failedThread);
            // Move folder and simulate library rebind setting `moved: true`.
            NodeFS.renameSync(rootMovedOld, rootMovedNew);
            yield* registry.modify((entries) =>
              Effect.succeed({
                next: entries.map((item) =>
                  item.courseUid === "uid-moved-fail" && item.writing !== undefined
                    ? {
                        ...item,
                        workspaceRoot: rootMovedNew,
                        writing: {
                          ...item.writing,
                          closedAt: "2026-12-28T10:01:00.000Z",
                          moved: true as const,
                        },
                      }
                    : item,
                ),
                result: undefined,
              }),
            );
            yield* writer.finishMovedCourse({
              courseUid: "uid-moved-fail",
              oldWorkspaceRoot: rootMovedOld,
              threadId: failedThread,
            });
            yield* TestClock.adjust("1 second");
            yield* Effect.yieldNow;
            // Save another qualifying result at the moved path: suppression must prevent retry!
            yield* learn.recordExternalCheck({
              workspaceRoot: rootMovedNew,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed after move",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(movedFailHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(movedFailHarness.layer));

          // R7 M6: A newer Cursor report containing ONLY an exhausted `autoPercentUsed: 100`
          // window (no API or total window) must NOT clear a chat-derived usage-limit hold for Composer.
          const cursorLimitBase = `${baseDir}/cursor-single-exhausted`;
          const rootCursor = `${cursorLimitBase}/courses/cursor-single`;
          writeThreeChapterCourse(rootCursor, {
            courseUid: "uid-cursor-single",
            courseId: "cursor-single",
          });
          const cursorModel: ModelSelection = {
            instanceId: ProviderInstanceId.make("cursor"),
            model: "composer-1",
          };
          const cursorHarness = makeHarness(cursorLimitBase, {
            autoWriteNextChapter: true,
            defaultModelSelection: cursorModel,
            agents: [
              {
                instanceId: "cursor",
                driver: "cursor",
                models: ["composer-1"],
                usageLimits: {
                  checkedAt: "2026-12-28T10:05:00.000Z",
                  windows: [
                    {
                      id: "autoPercentUsed",
                      kind: "monthly",
                      label: "Auto",
                      usedPercent: 100,
                      resetsAt: "2026-12-28T15:00:00.000Z",
                    },
                  ],
                },
              },
            ],
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            cursorHarness.chats.add(ThreadId.make("cursor-composer-limited"), {
              projectId: ProjectId.make("proj-cursor"),
              modelSelection: cursorModel,
            });
            cursorHarness.chats.endRun(ThreadId.make("cursor-composer-limited"), "failed", {
              class: "usage_limit",
              message: "Auto pool exhausted",
              resetAt: "2026-12-28T15:00:00.000Z",
            });
            yield* learn.markRead({ workspaceRoot: rootCursor, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootCursor,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(cursorHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(cursorHarness.layer));

          // R8 H2 + R9 H2/M2 + R10 L1: Suspend `redoCluster` inside its post-commit `snapshot()`
          // material lookup so we prove commit-boundary timing BEFORE `redoCluster` returns or
          // `notifyResultSaved` runs, and assert an obsolete exhausted lookup publishes no wait!
          const redoBase = `${baseDir}/redo-stepb`;
          const rootRedo = `${redoBase}/courses/redo-course`;
          writeThreeChapterCourse(rootRedo, {
            courseUid: "uid-redo-course",
            courseId: "redo-course",
          });
          const redoEntered = yield* Deferred.make<void>();
          const redoRelease = yield* Deferred.make<void>();
          const redoMaterialEntered = yield* Deferred.make<void>();
          const redoMaterialRelease = yield* Deferred.make<void>();
          let redoPicks = 0;
          let suspendRedoMaterial = false;
          const redoAgent: AgentStub = {
            instanceId: "claudeAgent",
            driver: "claudeAgent",
            models: ["claude-default"],
          };
          const redoHarness = makeHarness(redoBase, {
            autoWriteNextChapter: true,
            agents: [redoAgent],
            beforeGetInstance: () =>
              Effect.gen(function* () {
                redoPicks += 1;
                if (redoPicks === 5) {
                  yield* Deferred.succeed(redoEntered, undefined);
                  yield* Deferred.await(redoRelease);
                }
              }),
            beforeMaterialFindFolder: () =>
              suspendRedoMaterial
                ? Effect.gen(function* () {
                    suspendRedoMaterial = false;
                    yield* Deferred.succeed(redoMaterialEntered, undefined);
                    yield* Deferred.await(redoMaterialRelease);
                  })
                : Effect.void,
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.testOutCluster({
              workspaceRoot: rootRedo,
              clusterId: "vars",
              score: 0.95,
              unassisted: true,
            });
            const revAfterTestOut = learn.currentResultRevision("uid-redo-course");
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(redoEntered);

            // Fork `redoCluster` and suspend it inside `snapshot()`'s material lookup AFTER SQLite commits!
            suspendRedoMaterial = true;
            const redoFiber = yield* learn
              .redoCluster({ workspaceRoot: rootRedo, clusterId: "vars" })
              .pipe(Effect.forkChild);
            yield* Deferred.await(redoMaterialEntered);

            // Commit-boundary revision ALREADY incremented while `redoCluster` is still suspended (R10 L1)!
            expect(learn.currentResultRevision("uid-redo-course")).toBeGreaterThan(revAfterTestOut);
            // Make the obsolete Step B lookup #5 see an exhausted usage window (R9 M2).
            redoAgent.usageLimits = {
              checkedAt: "2026-12-28T10:00:05.000Z",
              windows: [
                {
                  id: "five_hour",
                  kind: "session",
                  label: "5-hour",
                  usedPercent: 100,
                  resetsAt: "2026-12-28T15:00:00.000Z",
                },
              ],
            };
            yield* Deferred.succeed(redoRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(redoHarness.launches).toHaveLength(0);
            // Obsolete Step B evaluation MUST NOT publish a stale `limitUntil` wait while Redo is still suspended!
            const redoSnap = Option.getOrThrow(
              yield* writer.stream({ includeAutoWrite: true }).pipe(Stream.runHead),
            );
            expect(redoSnap._tag).toBe("Snapshot");
            if (redoSnap._tag === "Snapshot") {
              expect(redoSnap.autoWrite ?? []).toHaveLength(0);
            }
            // Now let `redoCluster` finish its snapshot and return.
            yield* Deferred.succeed(redoMaterialRelease, undefined);
            yield* Fiber.join(redoFiber);
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(redoHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(redoHarness.layer));

          // R8 M1: A second qualifying result R2 arriving while a Git save is still pending updates
          // the deferred waiter instead of letting R1 overwrite it and get permanently rejected.
          const multiSaveBase = `${baseDir}/multi-save-waiter`;
          const rootMultiSave = `${multiSaveBase}/courses/multi-save`;
          writeThreeChapterCourse(rootMultiSave, {
            courseUid: "uid-multi-save",
            courseId: "multi-save",
          });
          let multiSavePending = true;
          const multiSaveRelease = yield* Deferred.make<void>();
          const multiSaveHistory = Layer.succeed(LearnGitHistory.LearnGitHistory, {
            coursesRoot: `${multiSaveBase}/courses`,
            initCourse: () => Effect.void,
            commitChanges: () => Effect.succeed({ _tag: "Clean" as const }),
            commitInBackground: () => Effect.void,
            hasPendingSave: () => Effect.sync(() => multiSavePending),
            hasPendingSaveSync: () => multiSavePending,
            whenSaved: () => Deferred.await(multiSaveRelease),
            finishSaves: Effect.void,
          });
          const multiSaveHarness = makeHarness(multiSaveBase, {
            autoWriteNextChapter: true,
            historyLayer: multiSaveHistory,
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootMultiSave, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootMultiSave,
              nodeSlug: "v3",
              passed: true,
              summary: "R1",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            // Save R2 while Git is still pending and sweep again after 6 seconds!
            yield* learn.recordExternalCheck({
              workspaceRoot: rootMultiSave,
              nodeSlug: "v3",
              passed: true,
              summary: "R2",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(multiSaveHarness.launches).toHaveLength(0);
            // Release Git save -> waiter must restore R2 (NOT stale R1) and launch!
            multiSavePending = false;
            yield* Deferred.succeed(multiSaveRelease, undefined);
            yield* Effect.yieldNow;
            yield* writer.sweepAutoWrite;
            expect(multiSaveHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(multiSaveHarness.layer));

          // R8 M4: An authenticated API-key probe reporting `unavailable: unsupported` with zero
          // windows must NOT clear a live chat-derived usage-limit hold before reset.
          const apiKeyLimitBase = `${baseDir}/apikey-unsupported`;
          const rootApiKey = `${apiKeyLimitBase}/courses/apikey-course`;
          writeThreeChapterCourse(rootApiKey, {
            courseUid: "uid-apikey-course",
            courseId: "apikey-course",
          });
          const apiKeyModel: ModelSelection = {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4",
          };
          const apiKeyHarness = makeHarness(apiKeyLimitBase, {
            autoWriteNextChapter: true,
            defaultModelSelection: apiKeyModel,
            agents: [
              {
                instanceId: "codex",
                driver: "codex",
                models: ["gpt-5.4"],
                auth: { status: "authenticated", type: "apiKey" },
                usageLimits: {
                  checkedAt: "2026-12-28T10:05:00.000Z",
                  windows: [],
                  unavailable: {
                    reason: "unsupported",
                    message: "Usage limits are not reported for API keys.",
                  },
                },
              },
            ],
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            apiKeyHarness.chats.add(ThreadId.make("apikey-limited-chat"), {
              projectId: ProjectId.make("proj-apikey"),
              modelSelection: apiKeyModel,
            });
            apiKeyHarness.chats.endRun(ThreadId.make("apikey-limited-chat"), "failed", {
              class: "usage_limit",
              message: "API key rate limit reached",
              resetAt: "2026-12-28T15:00:00.000Z",
            });
            yield* TestClock.setTime(Date.parse("2026-12-28T10:06:00.000Z"));
            yield* learn.markRead({ workspaceRoot: rootApiKey, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootApiKey,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(apiKeyHarness.launches).toHaveLength(0);
          }).pipe(Effect.provide(apiKeyHarness.layer));

          // R8 M3/L1: While paused inside the true post-reservation provisional window (registry HAS
          // the reservation, final authorization has NOT run), BOTH `writer.stream` AND
          // `LearnLibraryService.listLibrary` hide the provisional `writing` and `authoringThreadIds`.
          const provBase = `${baseDir}/provisional-window`;
          const rootProvA = `${provBase}/courses/prov-a`;
          writeThreeChapterCourse(rootProvA, { courseUid: "uid-prov-a", courseId: "prov-a" });
          const provEntered = yield* Deferred.make<void>();
          const provRelease = yield* Deferred.make<void>();
          let provSnapshots = 0;
          const provHarness = makeHarness(provBase, {
            autoWriteNextChapter: true,
            beforeWithSettingsSnapshot: () =>
              Effect.gen(function* () {
                provSnapshots += 1;
                if (provSnapshots === 1) {
                  yield* Deferred.succeed(provEntered, undefined);
                  yield* Deferred.await(provRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const library = yield* LearnLibraryService.LearnLibraryService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootProvA, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootProvA,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(provEntered);

            // Registry genuinely holds the provisional reservation right now (R8 L1)!
            const rawEntry = (yield* registry.list).find((item) => item.courseUid === "uid-prov-a");
            expect(rawEntry?.writing).toBeDefined();
            const provThreadId = rawEntry!.writing!.threadId;
            expect(writer.isProvisionalThread(provThreadId)).toBe(true);
            // Fresh stream snapshot MUST hide the provisional reservation (R8 M3/L1)!
            const provSnap = Option.getOrThrow(
              yield* writer.stream({ includeAutoWrite: true }).pipe(Stream.runHead),
            );
            expect(provSnap._tag).toBe("Snapshot");
            if (provSnap._tag === "Snapshot") {
              expect(provSnap.courses).toHaveLength(0);
            }
            // Library snapshot MUST ALSO hide both `writing` and provisional `authoringThreadIds` (R8 M3)!
            const libSnap = yield* library.listLibrary({});
            const libCourse = libSnap.courses.find((course) => course.courseUid === "uid-prov-a");
            expect(libCourse).toBeDefined();
            expect(libCourse?.writing).toBeUndefined();
            expect(libCourse?.authoringThreadIds).not.toContain(provThreadId);
            // Course-tree snapshot MUST ALSO hide provisional `authoringThreadIds` (R9 M1)!
            const treeSnap = yield* learn.getTree({ workspaceRoot: rootProvA });
            expect(treeSnap.authoringThreadIds).not.toContain(provThreadId);

            // Revoke via switch-off and release -> rolls back cleanly with 0 launches!
            yield* settings.updateSettings({ autoWriteNextChapter: false });
            yield* Deferred.succeed(provRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(provHarness.launches).toHaveLength(0);
            expect(writer.isProvisionalThread(provThreadId)).toBe(false);
            const afterRollback = (yield* registry.list).find(
              (item) => item.courseUid === "uid-prov-a",
            );
            expect(afterRollback?.writing).toBeUndefined();
          }).pipe(Effect.provide(provHarness.layer));

          // R9 H1: Swapping Course A's folder for Course B while paused at `beforeWithSettingsSnapshot`
          // (without changing settings or publishing any event) is caught by the launch-boundary
          // disk identity check after settings-semaphore contention clears!
          const snapSwapBase = `${baseDir}/snapshot-swap`;
          const rootSnapA = `${snapSwapBase}/courses/snap-a`;
          const rootSnapB = `${snapSwapBase}/courses/snap-b-tmp`;
          const rootSnapMoved = `${snapSwapBase}/courses/snap-a-moved`;
          writeThreeChapterCourse(rootSnapA, { courseUid: "uid-snap-a", courseId: "snap-a" });
          writeThreeChapterCourse(rootSnapB, { courseUid: "uid-snap-b", courseId: "snap-b" });
          const snapSwapEntered = yield* Deferred.make<void>();
          const snapSwapRelease = yield* Deferred.make<void>();
          let snapSwapCalls = 0;
          const snapSwapHarness = makeHarness(snapSwapBase, {
            autoWriteNextChapter: true,
            beforeWithSettingsSnapshot: () =>
              Effect.gen(function* () {
                snapSwapCalls += 1;
                if (snapSwapCalls === 1) {
                  yield* Deferred.succeed(snapSwapEntered, undefined);
                  yield* Deferred.await(snapSwapRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootSnapA, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootSnapA,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(snapSwapEntered);
            // Swap Course A for Course B right at the `withSettingsSnapshot` barrier without touching settings!
            NodeFS.renameSync(rootSnapA, rootSnapMoved);
            NodeFS.renameSync(rootSnapB, rootSnapA);
            yield* Deferred.succeed(snapSwapRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(snapSwapHarness.launches).toHaveLength(0);
            const afterSnapSwap = (yield* registry.list).find(
              (item) => item.courseUid === "uid-snap-a",
            );
            expect(afterSnapSwap?.writing).toBeUndefined();
          }).pipe(Effect.provide(snapSwapHarness.layer));

          // R8 H1: Folder swap occurring right as `registry.modify` commits the reservation to disk
          // is caught by post-reservation `verifyDiskCourseIdentity` before final authorization!
          const postResBase = `${baseDir}/post-reserve-swap`;
          const rootPostA = `${postResBase}/courses/post-a`;
          const rootPostB = `${postResBase}/courses/post-b-tmp`;
          const rootPostMoved = `${postResBase}/courses/post-a-moved`;
          writeThreeChapterCourse(rootPostA, { courseUid: "uid-post-a", courseId: "post-a" });
          writeThreeChapterCourse(rootPostB, { courseUid: "uid-post-b", courseId: "post-b" });
          let swappedAfterReserve = false;
          const postResHarness = makeHarness(postResBase, {
            autoWriteNextChapter: true,
            onRegistryFileWritten: (filePath) =>
              Effect.sync(() => {
                if (swappedAfterReserve) return;
                const raw = NodeFS.readFileSync(filePath, "utf8");
                if (raw.includes('"uid-post-a"') && raw.includes('"writing"')) {
                  swappedAfterReserve = true;
                  NodeFS.renameSync(rootPostA, rootPostMoved);
                  NodeFS.renameSync(rootPostB, rootPostA);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootPostA, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootPostA,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(swappedAfterReserve).toBe(true);
            expect(postResHarness.launches).toHaveLength(0);
            const afterSwapRollback = (yield* registry.list).find(
              (item) => item.courseUid === "uid-post-a",
            );
            expect(afterSwapRollback?.writing).toBeUndefined();
          }).pipe(Effect.provide(postResHarness.layer));

          // R10 H1 + R11 L1: Ordinary navigation (`recordOpened`, `setDepth`) after a qualifying
          // result (both before debounce expiry AND while waiting on `tutor-busy`) must NOT cancel launch!
          const navBase = `${baseDir}/nav-keeps-eligibility`;
          const rootNav = `${navBase}/courses/nav-course`;
          writeThreeChapterCourse(rootNav, { courseUid: "uid-nav-course", courseId: "nav-course" });
          const navHarness = makeHarness(navBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const projects = yield* ProjectService.ProjectService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            const navProjectId = ProjectId.make("proj-nav-course");
            yield* projects.create({
              commandId: CommandId.make("cmd-proj-nav"),
              projectId: navProjectId,
              title: "Course nav-course",
              workspaceRoot: rootNav,
            });
            const busyNavChat = ThreadId.make("nav-busy-tutor");
            navHarness.chats.add(busyNavChat, {
              projectId: navProjectId,
              modelSelection: defaultModel,
              initialStatus: "running",
            });
            yield* learn.markRead({ workspaceRoot: rootNav, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootNav,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            // 1. Navigate and change depth within the 5-second debounce window!
            yield* learn.recordOpened({ workspaceRoot: rootNav, nodeSlug: "v2" });
            yield* learn.setDepth({ workspaceRoot: rootNav, depth: "guided" });
            yield* TestClock.adjust("6 seconds");
            // Busy tutor puts the qualifying result into `tutor-busy` waiting state.
            yield* writer.sweepAutoWrite;
            expect(navHarness.launches).toHaveLength(0);
            // 2. Navigate and change depth again while waiting on `tutor-busy`!
            yield* learn.recordOpened({ workspaceRoot: rootNav, nodeSlug: "v1" });
            yield* learn.setDepth({ workspaceRoot: rootNav, depth: "fast-track" });
            // Finish the busy tutor -> waiting course wakes and launches cleanly!
            navHarness.chats.endRun(busyNavChat, "completed");
            yield* writer.notifyAutoWriteChanged;
            yield* writer.sweepAutoWrite;
            expect(navHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(navHarness.layer));

          // R10 H2: Folder swap during `threadLaunch.launch` async prep is caught by `beforeClaim`
          // right before thread creation and rolls back cleanly without suppressing future retries.
          const claimSwapBase = `${baseDir}/before-claim-swap`;
          const rootClaimA = `${claimSwapBase}/courses/claim-a`;
          const rootClaimB = `${claimSwapBase}/courses/claim-b-tmp`;
          const rootClaimMoved = `${claimSwapBase}/courses/claim-a-moved`;
          writeThreeChapterCourse(rootClaimA, { courseUid: "uid-claim-a", courseId: "claim-a" });
          writeThreeChapterCourse(rootClaimB, { courseUid: "uid-claim-b", courseId: "claim-b" });
          const claimSwapHarness = makeHarness(claimSwapBase, {
            autoWriteNextChapter: true,
            beforeLaunchClaim: () =>
              Effect.sync(() => {
                NodeFS.renameSync(rootClaimA, rootClaimMoved);
                NodeFS.renameSync(rootClaimB, rootClaimA);
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootClaimA, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootClaimA,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(claimSwapHarness.launches).toHaveLength(0);
            const afterClaimSwap = (yield* registry.list).find(
              (item) => item.courseUid === "uid-claim-a",
            );
            expect(afterClaimSwap?.writing).toBeUndefined();
            expect(afterClaimSwap?.suppressedAutoStage).toBeUndefined();
          }).pipe(Effect.provide(claimSwapHarness.layer));

          // R10 M1: A `getTree` snapshot suspended across provisional rollback never leaks the
          // rolled-back provisional authoring thread ID.
          const spanBase = `${baseDir}/span-rollback`;
          const rootSpan = `${spanBase}/courses/span-course`;
          writeThreeChapterCourse(rootSpan, {
            courseUid: "uid-span-course",
            courseId: "span-course",
          });
          const spanSnapEntered = yield* Deferred.make<void>();
          const spanSnapRelease = yield* Deferred.make<void>();
          const spanMatEntered = yield* Deferred.make<void>();
          const spanMatRelease = yield* Deferred.make<void>();
          let spanSnapCalls = 0;
          let suspendSpanMat = false;
          const spanHarness = makeHarness(spanBase, {
            autoWriteNextChapter: true,
            beforeWithSettingsSnapshot: () =>
              Effect.gen(function* () {
                spanSnapCalls += 1;
                if (spanSnapCalls === 1) {
                  yield* Deferred.succeed(spanSnapEntered, undefined);
                  yield* Deferred.await(spanSnapRelease);
                }
              }),
            beforeMaterialFindFolder: () =>
              suspendSpanMat
                ? Effect.gen(function* () {
                    suspendSpanMat = false;
                    yield* Deferred.succeed(spanMatEntered, undefined);
                    yield* Deferred.await(spanMatRelease);
                  })
                : Effect.void,
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            const settings = yield* ServerSettings.ServerSettingsService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootSpan, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootSpan,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(spanSnapEntered);
            const provEntry = (yield* registry.list).find(
              (item) => item.courseUid === "uid-span-course",
            );
            const ghostThreadId = provEntry!.writing!.threadId;

            // Start `getTree` while provisional reservation exists, and suspend it inside material lookup.
            suspendSpanMat = true;
            const treeFiber = yield* learn
              .getTree({ workspaceRoot: rootSpan })
              .pipe(Effect.forkChild);
            yield* Deferred.await(spanMatEntered);

            // Switch OFF and finish rollback (clearing the provisional set) while `getTree` is suspended!
            yield* settings.updateSettings({ autoWriteNextChapter: false });
            yield* Deferred.succeed(spanSnapRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(writer.isProvisionalThread(ghostThreadId)).toBe(false);

            // Release `getTree` -> its pre-filtered visible snapshot MUST NOT contain `ghostThreadId`!
            yield* Deferred.succeed(spanMatRelease, undefined);
            const spanningTree = yield* Fiber.join(treeFiber);
            expect(spanningTree.authoringThreadIds).not.toContain(ghostThreadId);
          }).pipe(Effect.provide(spanHarness.layer));

          // R10 M2: A Git save accepted during `beforeWithSettingsSnapshot` is caught synchronously
          // by `hasPendingSaveSync`, deferred cleanly, and launched once Git finishes.
          const lateSaveBase = `${baseDir}/late-git-save`;
          const rootLateSave = `${lateSaveBase}/courses/late-save`;
          writeThreeChapterCourse(rootLateSave, {
            courseUid: "uid-late-save",
            courseId: "late-save",
          });
          let lateSavePending = false;
          const lateSaveRelease = yield* Deferred.make<void>();
          const lateSnapEntered = yield* Deferred.make<void>();
          const lateSnapRelease = yield* Deferred.make<void>();
          let lateSnapCalls = 0;
          const lateSaveHistory = Layer.succeed(LearnGitHistory.LearnGitHistory, {
            coursesRoot: `${lateSaveBase}/courses`,
            initCourse: () => Effect.void,
            commitChanges: () => Effect.succeed({ _tag: "Clean" as const }),
            commitInBackground: () => Effect.void,
            hasPendingSave: () => Effect.sync(() => lateSavePending),
            hasPendingSaveSync: () => lateSavePending,
            whenSaved: () => (lateSavePending ? Deferred.await(lateSaveRelease) : Effect.void),
            finishSaves: Effect.void,
          });
          const lateSaveHarness = makeHarness(lateSaveBase, {
            autoWriteNextChapter: true,
            historyLayer: lateSaveHistory,
            beforeWithSettingsSnapshot: () =>
              Effect.gen(function* () {
                lateSnapCalls += 1;
                if (lateSnapCalls === 1) {
                  yield* Deferred.succeed(lateSnapEntered, undefined);
                  yield* Deferred.await(lateSnapRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootLateSave, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootLateSave,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(lateSnapEntered);
            // Resume Git save begins AFTER `hasPendingSave` already ran!
            lateSavePending = true;
            yield* Deferred.succeed(lateSnapRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(lateSaveHarness.launches).toHaveLength(0);
            // Finish the Git save -> deferred waiter wakes and launches cleanly!
            lateSavePending = false;
            yield* Deferred.succeed(lateSaveRelease, undefined);
            yield* Effect.yieldNow;
            yield* writer.sweepAutoWrite;
            expect(lateSaveHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(lateSaveHarness.layer));

          // R10 M3: A course waiting on a chat-derived `limitUntil` wakes early when that limited
          // chat finishes early (via `notifyAutoWriteChanged`), without waiting for the old reset
          // time or requiring a provider usage refresh.
          const earlyWakeBase = `${baseDir}/chat-limit-early-wake`;
          const rootEarlyWake = `${earlyWakeBase}/courses/early-wake`;
          writeThreeChapterCourse(rootEarlyWake, {
            courseUid: "uid-early-wake",
            courseId: "early-wake",
          });
          const earlyWakeHarness = makeHarness(earlyWakeBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            const limitedChat = ThreadId.make("early-limited-chat");
            earlyWakeHarness.chats.add(limitedChat, {
              projectId: ProjectId.make("proj-other"),
              modelSelection: defaultModel,
            });
            earlyWakeHarness.chats.endRun(limitedChat, "failed", {
              class: "usage_limit",
              message: "Usage limit reached",
              resetAt: "2026-12-28T15:00:00.000Z",
            });
            yield* learn.markRead({ workspaceRoot: rootEarlyWake, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootEarlyWake,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(earlyWakeHarness.launches).toHaveLength(0);

            // 5 minutes later (long before 15:00 reset), the limited chat recovers and finishes!
            yield* TestClock.adjust("5 minutes");
            earlyWakeHarness.chats.endRun(limitedChat, "completed");
            yield* writer.notifyAutoWriteChanged;
            yield* writer.sweepAutoWrite;
            expect(earlyWakeHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(earlyWakeHarness.layer));

          // R6 M3: Deleting the chat of an unfinished failed/stopped automatic writer persists
          // `suppressedAutoStage` so saving another result does NOT automatically retry (Case #31).
          const delChatBase = `${baseDir}/del-chat`;
          const rootDelChat = `${delChatBase}/courses/del-chat`;
          writeThreeChapterCourse(rootDelChat, {
            courseUid: "uid-del-chat",
            courseId: "del-chat",
          });
          const delChatHarness = makeHarness(delChatBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootDelChat, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootDelChat,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(delChatHarness.launches).toHaveLength(1);
            const threadId = delChatHarness.launches[0]!.threadId;
            // Writer fails before writing its first lesson, then its chat is deleted.
            delChatHarness.chats.endRun(threadId, "failed", {
              class: "unknown",
              message: "Failed",
            });
            yield* writer.follow(threadId);
            delChatHarness.chats.chat(threadId).isDeleted = true;
            yield* writer.follow(threadId);

            // Saving another qualifying result must NOT retry the failed stage without a click!
            yield* learn.recordExternalCheck({
              workspaceRoot: rootDelChat,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed again",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(delChatHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(delChatHarness.layer));

          // R6 M2: Saving a newer result during Step B's final check rolls back the stale
          // reservation without launching and preserves the newer 5-second debounce!
          const stepBM2Base = `${baseDir}/stepb-m2`;
          const rootStepBM2 = `${stepBM2Base}/courses/stepb-m2`;
          writeThreeChapterCourse(rootStepBM2, {
            courseUid: "uid-stepb-m2",
            courseId: "stepb-m2",
          });
          const stepBEntered = yield* Deferred.make<void>();
          const stepBRelease = yield* Deferred.make<void>();
          let stepBPicks = 0;
          const stepBM2Harness = makeHarness(stepBM2Base, {
            autoWriteNextChapter: true,
            beforeGetInstance: () =>
              Effect.gen(function* () {
                stepBPicks += 1;
                if (stepBPicks === 5) {
                  yield* Deferred.succeed(stepBEntered, undefined);
                  yield* Deferred.await(stepBRelease);
                }
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;

            yield* learn.markRead({ workspaceRoot: rootStepBM2, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootStepBM2,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            yield* Deferred.await(stepBEntered);
            // Save a newer result during Step B's final verification.
            yield* learn.recordExternalCheck({
              workspaceRoot: rootStepBM2,
              nodeSlug: "v3",
              passed: true,
              summary: "Newer result mid-StepB",
              verifier: "quiz",
              score: 1,
            });
            yield* Deferred.succeed(stepBRelease, undefined);
            yield* Fiber.join(sweepFiber);
            // Stale reservation rolled back — zero launches before newer 5s debounce expires!
            expect(stepBM2Harness.launches).toHaveLength(0);
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(stepBM2Harness.launches).toHaveLength(1);
          }).pipe(Effect.provide(stepBM2Harness.layer));
        }),
      ),
  );

  it.effect(
    "PR 6 round 11 regressions: partial chapter at claim, preparing tutor at claim, provisional marker through onLaunch, no-op testOut/redo, and deleted manual writer suppression",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          // R11 H1 (Case #32): If the next chapter becomes partially written during launch
          // preparation (without changing UID or progress), `beforeClaim` detects the stale plan
          // and rolls back cleanly without suppressing future retries.
          const partialBase = `${baseDir}/partial-at-claim`;
          const rootPartial = `${partialBase}/courses/partial-course`;
          writeThreeChapterCourse(rootPartial, {
            courseUid: "uid-partial-course",
            courseId: "partial-course",
          });
          const partialHarness = makeHarness(partialBase, {
            autoWriteNextChapter: true,
            beforeLaunchClaim: () =>
              Effect.sync(() => {
                NodeFS.mkdirSync(`${rootPartial}/course/nodes/f1`, { recursive: true });
                NodeFS.writeFileSync(
                  `${rootPartial}/course/nodes/f1/material.md`,
                  "---\ntitle: f1\nkind: article\n---\n\n# f1\n\nAuthored during prep.\n",
                );
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootPartial, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootPartial,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(partialHarness.launches).toHaveLength(0);
            const entry = (yield* registry.list).find(
              (item) => item.courseUid === "uid-partial-course",
            );
            expect(entry?.writing).toBeUndefined();
            expect(entry?.suppressedAutoStage).toBeUndefined();
          }).pipe(Effect.provide(partialHarness.layer));

          // R11 H2: A competing chat entering `preparing` in the same course project during
          // launch preparation causes `beforeClaim` to defer as `tutor-busy` instead of launching,
          // and launches cleanly once that competing run finishes.
          const prepBusyBase = `${baseDir}/prep-busy-at-claim`;
          const rootPrepBusy = `${prepBusyBase}/courses/prep-busy`;
          writeThreeChapterCourse(rootPrepBusy, {
            courseUid: "uid-prep-busy",
            courseId: "prep-busy",
          });
          const prepBusyProjectId = ProjectId.make("proj-prep-busy");
          const competingThreadId = ThreadId.make("competing-prep-chat");
          let injectedPreparing = false;
          const prepBusyHarness = makeHarness(prepBusyBase, {
            autoWriteNextChapter: true,
            beforeLaunchClaim: () =>
              Effect.sync(() => {
                if (injectedPreparing) return;
                injectedPreparing = true;
                prepBusyHarness.chats.add(competingThreadId, {
                  projectId: prepBusyProjectId,
                  modelSelection: defaultModel,
                  initialStatus: "preparing",
                });
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const projects = yield* ProjectService.ProjectService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* projects.create({
              commandId: CommandId.make("cmd-proj-prep-busy"),
              projectId: prepBusyProjectId,
              title: "Course prep-busy",
              workspaceRoot: rootPrepBusy,
            });
            yield* learn.markRead({ workspaceRoot: rootPrepBusy, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootPrepBusy,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(injectedPreparing).toBe(true);
            expect(prepBusyHarness.launches).toHaveLength(0);
            const entryDuringWait = (yield* registry.list).find(
              (item) => item.courseUid === "uid-prep-busy",
            );
            expect(entryDuringWait?.writing).toBeUndefined();
            expect(entryDuringWait?.suppressedAutoStage).toBeUndefined();

            // Finish the competing preparing run -> automatic writer wakes and launches!
            prepBusyHarness.chats.endRun(competingThreadId, "completed");
            yield* writer.notifyAutoWriteChanged;
            yield* writer.sweepAutoWrite;
            expect(prepBusyHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(prepBusyHarness.layer));

          // R11 M1: Provisional marker stays active through `onLaunch` (AFTER `beforeClaim`
          // succeeds) so a failed `thread.create` never leaks a non-existent thread ID to
          // `getTree` or `listLibrary`.
          const provLaunchBase = `${baseDir}/provisional-on-launch`;
          const rootProvLaunch = `${provLaunchBase}/courses/prov-launch`;
          writeThreeChapterCourse(rootProvLaunch, {
            courseUid: "uid-prov-launch",
            courseId: "prov-launch",
          });
          const onLaunchEntered = yield* Deferred.make<ThreadId>();
          const onLaunchRelease = yield* Deferred.make<void>();
          const provLaunchHarness = makeHarness(provLaunchBase, {
            autoWriteNextChapter: true,
            onLaunch: ({ threadId }) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(onLaunchEntered, threadId);
                yield* Deferred.await(onLaunchRelease);
                return yield* new LearnStorageError({
                  operation: "write",
                  path: threadId,
                  cause: "Simulated thread.create failure after beforeClaim",
                });
              }),
          });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            yield* learn.markRead({ workspaceRoot: rootProvLaunch, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootProvLaunch,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            const sweepFiber = yield* writer.sweepAutoWrite.pipe(Effect.forkChild);
            const ghostThreadId = yield* Deferred.await(onLaunchEntered);
            // `beforeClaim` has already succeeded and `onLaunch` is in flight: thread MUST still be provisional!
            expect(writer.isProvisionalThread(ghostThreadId)).toBe(true);
            const treeWhileLaunching = yield* learn.getTree({ workspaceRoot: rootProvLaunch });
            expect(treeWhileLaunching.authoringThreadIds).not.toContain(ghostThreadId);
            const visibleWhileLaunching = (yield* registry.listVisible).find(
              (item) => item.courseUid === "uid-prov-launch",
            );
            expect(visibleWhileLaunching?.writing).toBeUndefined();
            expect(visibleWhileLaunching?.authoringThreadIds ?? []).not.toContain(ghostThreadId);

            // Fail `onLaunch` -> rolls back cleanly and clears provisional marker!
            yield* Deferred.succeed(onLaunchRelease, undefined);
            yield* Fiber.join(sweepFiber);
            expect(provLaunchHarness.launches).toHaveLength(0);
            expect(writer.isProvisionalThread(ghostThreadId)).toBe(false);
            const afterFail = (yield* registry.list).find(
              (item) => item.courseUid === "uid-prov-launch",
            );
            expect(afterFail?.writing).toBeUndefined();
            expect(afterFail?.authoringThreadIds).not.toContain(ghostThreadId);
          }).pipe(Effect.provide(provLaunchHarness.layer));

          // R11 M3 (Cases #27/#36): A passing `testOutCluster` that tests out zero lessons or a
          // `redoCluster` that resets zero tested-out lessons during debounce must NOT cancel an
          // already-queued qualifying automatic chapter.
          const noopResultBase = `${baseDir}/noop-testout-redo`;
          const rootNoopResult = `${noopResultBase}/courses/noop-result`;
          writeThreeChapterCourse(rootNoopResult, {
            courseUid: "uid-noop-result",
            courseId: "noop-result",
          });
          const noopResultHarness = makeHarness(noopResultBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            // Qualify Chapter 1 (`vars`) and capture the committed result revision.
            yield* learn.markRead({ workspaceRoot: rootNoopResult, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootNoopResult,
              nodeSlug: "v3",
              passed: true,
              summary: "Quiz passed",
              verifier: "quiz",
              score: 1,
            });
            const revAfterQualify = learn.currentResultRevision("uid-noop-result");
            // During debounce: run no-op `markRead` (already read), no-op `testOutCluster`
            // (0 eligible slugs on planned `fns`), and no-op `redoCluster` (0 tested-out slugs on `vars`).
            yield* learn.markRead({ workspaceRoot: rootNoopResult, nodeSlug: "v1" });
            const testOutOutcome = yield* learn.testOutCluster({
              workspaceRoot: rootNoopResult,
              clusterId: "fns",
              score: 1,
              unassisted: true,
            });
            expect(testOutOutcome.testedOutSlugs).toEqual([]);
            yield* learn.redoCluster({ workspaceRoot: rootNoopResult, clusterId: "vars" });
            expect(learn.currentResultRevision("uid-noop-result")).toBe(revAfterQualify);
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(noopResultHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(noopResultHarness.layer));

          // R11 M4 (§7 precondition 4): Stopping a MANUALLY started chapter writer before any
          // lesson is written and deleting its chat still persists `suppressedAutoStage`, so
          // saving another qualifying result does NOT retry automatically without a learner click.
          const manualDelBase = `${baseDir}/manual-stopped-deleted`;
          const rootManualDel = `${manualDelBase}/courses/manual-del`;
          writeThreeChapterCourse(rootManualDel, {
            courseUid: "uid-manual-del",
            courseId: "manual-del",
          });
          const manualDelHarness = makeHarness(manualDelBase, { autoWriteNextChapter: true });
          yield* Effect.gen(function* () {
            const writer = yield* LearnChapterWriter.LearnChapterWriter;
            const learn = yield* LearnService.LearnService;
            const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
            yield* TestClock.setTime(Date.parse("2026-12-28T10:00:00.000Z"));
            yield* Effect.yieldNow;
            // Learner clicks "Write now" manually!
            const started = yield* writer.start({
              courseUid: "uid-manual-del",
              workspaceRoot: rootManualDel,
              stage: "continue:f1,f2",
            });
            expect(started._tag).toBe("Started");
            expect(manualDelHarness.launches).toHaveLength(1);
            const manualThreadId = manualDelHarness.launches[0]!.threadId;
            // Learner stops the writer before any lesson is written, then deletes its chat.
            yield* writer.stop({ courseUid: "uid-manual-del", workspaceRoot: rootManualDel });
            manualDelHarness.chats.chat(manualThreadId).isDeleted = true;
            yield* writer.follow(manualThreadId);
            const afterDel = (yield* registry.list).find(
              (item) => item.courseUid === "uid-manual-del",
            );
            expect(afterDel?.writing).toBeUndefined();
            expect(afterDel?.suppressedAutoStage).toBe("continue:f1,f2");

            // Saving a qualifying quiz result must NOT automatically retry the stopped stage!
            yield* learn.markRead({ workspaceRoot: rootManualDel, nodeSlug: "v1" });
            yield* learn.recordExternalCheck({
              workspaceRoot: rootManualDel,
              nodeSlug: "v3",
              passed: true,
              summary: "Passed",
              verifier: "quiz",
              score: 1,
            });
            yield* TestClock.adjust("6 seconds");
            yield* writer.sweepAutoWrite;
            expect(manualDelHarness.launches).toHaveLength(1);
          }).pipe(Effect.provide(manualDelHarness.layer));
        }),
      ),
  );
});
