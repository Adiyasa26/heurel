// oxlint-disable-next-line effecttsgo/node-builtin-import -- a junction links folders on Windows without Developer Mode
import * as NodeFS from "node:fs";
import * as NodeUtil from "node:util";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it, vi } from "@effect/vitest";
import { ProjectId, RunId, ThreadId } from "@heurel/contracts/baseSchemas";
import type {
  LearnDraft,
  LearnDraftProposal,
  LearnDraftWizard,
  LearnDraftWriteResult,
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { OrchestrationV2DomainEvent } from "@heurel/contracts/orchestrationV2";
import type { Project } from "@heurel/contracts/project";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@heurel/contracts/settings";
import type { ProviderInstance } from "@heurel/provider-core/server/driver";
import {
  buildWizardFallback,
  isLearnDraftPaused,
  type LearnWizardPlan,
} from "@heurel/shared/learnPlanning";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Tracer from "effect/Tracer";

import { makeLearnChatFixtures } from "../../testkit/learnChatFixtures.ts";
import { pdfFixture } from "../../testkit/pdfFixture.ts";
import {
  createPendingAttachmentId,
  PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as PublicPage from "../net/PublicPage.ts";
import * as FirecrawlLocal from "../webReader/FirecrawlLocal.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as LearnChapterWriter from "./LearnChapterWriter.ts";
import * as LearnChats from "./LearnChats.ts";
import * as LearnConnectedCourses from "./LearnConnectedCourses.ts";
import { decodeConnectedCourseFile } from "./learnConnectedCourseFile.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import * as LearnCourseSearchService from "./LearnCourseSearchService.ts";
import * as LearnDraftService from "./LearnDraftService.ts";
import * as LearnGitHistory from "./LearnGitHistory.ts";
import * as LearnHistoryReactor from "./LearnHistoryReactor.ts";
import * as LearnIntakeService from "./LearnIntakeService.ts";
import {
  LearnCourseConflictError,
  type LearnError,
  LearnResultsUnavailableError,
  LearnStorageError,
  toLearnRpcError,
} from "./LearnErrors.ts";
import { planLearnImport, runLearnImport } from "./learnImport.ts";
import * as LearnLibraryService from "./LearnLibraryService.ts";
import * as LearnMapIds from "./LearnMapIds.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnNotesDraftService from "./LearnNotesDraftService.ts";
import * as LearnNoteService from "./LearnNoteService.ts";
import * as LearnProfileService from "./LearnProfileService.ts";
import * as LearnSourceReader from "./LearnSourceReader.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";
import * as LearnShelfRepository from "./LearnShelfRepository.ts";

const platformLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

const modelSelection: ModelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-test",
};

const defaultModelSelection: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-default",
};

const proposal = (title: string): LearnDraftProposal => ({
  title,
  topic: `${title} from the ground up`,
  size: "quick",
  includeExercises: true,
  staged: false,
  proposal: {
    summary: "A short course.",
    capstone: "Build a small tool.",
    pace: "Two hours a week",
    level: "Beginner",
    approach: "Hands-on",
    modules: ["Basics"],
  },
});

const options = (...labels: string[]) => labels.map((label) => ({ value: label, label }));

const figmaWizard: LearnDraftWizard = {
  topic: "Figma for UI design",
  steps: [
    {
      stepId: "outcome",
      field: "outcome",
      question: "What do you want to design?",
      options: options("A mobile app", "A website", "A design system"),
      skippable: true,
    },
    {
      stepId: "constraints",
      field: "constraints",
      question: "Anything to work around?",
      options: options("Weekends only", "No paid plugins", "Team library"),
      skippable: true,
    },
  ],
  tool: { question: "Which app?", options: options("Figma", "Sketch", "Penpot") },
  generatedAt: "2026-12-21T00:00:00.000Z",
  source: "ai",
};

interface AgentStub {
  readonly instanceId: string;
  readonly driver: string;
  readonly models: ReadonlyArray<string>;
  readonly ready?: boolean;
}

/** Signed-in, installed coding agents; `ready: false` stands for one that is signed out. */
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

interface LaunchRecord {
  readonly threadId: string;
  readonly projectId: string;
  readonly modelSelection: ModelSelection;
  /** The initial message with its brief, as sent. */
  readonly message: string;
}

/**
 * Stands in for the orchestration services a draft drives; it records what it was asked. With
 * `resolveRoots: false` new course folders are reported through `baseDir` as given, symlinks and all.
 */
const noPageReader = {
  enabled: false,
  copy: null,
  downloadBytes: null,
  hasBrowser: true,
  work: null,
  problem: null,
};
const firecrawlIsOff = new FirecrawlLocal.FirecrawlLocalError({ reason: "off" });

const makeHarness = (
  baseDir: string,
  options: {
    readonly resolveRoots?: boolean;
    readonly planWizard?: LearnIntakeService.LearnIntakeService["Service"]["planWizard"];
    readonly agents?: ReadonlyArray<AgentStub>;
    readonly defaultModelSelection?: ModelSelection;
    readonly openPage?: PublicPage.PublicPage["Service"]["open"];
    readonly renderPage?: FirecrawlLocal.FirecrawlLocal["Service"]["render"];
    readonly isPageReaderOn?: () => boolean;
  } = {},
) => {
  const launches: Array<LaunchRecord> = [];
  const wizardRequests: Array<
    Pick<
      Parameters<LearnIntakeService.LearnIntakeService["Service"]["planWizard"]>[0],
      "topic" | "references" | "answered"
    > & { readonly model?: string }
  > = [];
  const coursesCreated: Array<string> = [];
  const projects = new Map<string, string>();
  let courseCount = 0;
  const chats = makeLearnChatFixtures();

  // In-memory stand-ins for the orchestration services: only the calls a draft makes.
  const folders = Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
    isScratchProject: () => Effect.succeed(false),
    createLearnCourse: () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        courseCount += 1;
        const workspaceRoot = path.join(baseDir, "learn", `course-${courseCount}`);
        yield* fileSystem.makeDirectory(workspaceRoot, { recursive: true }).pipe(Effect.orDie);
        const projectId = ProjectId.make(`project-${courseCount}`);
        const reported =
          options.resolveRoots === false
            ? workspaceRoot
            : yield* fileSystem.realPath(workspaceRoot).pipe(Effect.orDie);
        projects.set(projectId, reported);
        coursesCreated.push(workspaceRoot);
        return { projectId, workspaceRoot: reported };
      }).pipe(Effect.provide(platformLayer)),
  } as unknown as ManagedProjectFolders.ManagedProjectFolders["Service"]);
  const projectService = Layer.succeed(ProjectService.ProjectService, {
    getById: (projectId: string) =>
      Effect.succeed(
        projects.has(projectId)
          ? Option.some({
              id: projectId,
              workspaceRoot: projects.get(projectId),
            } as unknown as Project)
          : Option.none(),
      ),
    getByWorkspaceRoot: () => Effect.succeedNone,
    create: (input: { readonly projectId: ProjectId; readonly workspaceRoot: string }) =>
      Effect.sync(() => {
        projects.set(input.projectId, input.workspaceRoot);
        return { id: input.projectId } as unknown as Project;
      }),
    delete: (input: { readonly projectId: ProjectId }) =>
      projects.delete(input.projectId)
        ? Effect.succeed({ id: input.projectId } as unknown as Project)
        : Effect.fail(new ProjectService.ProjectNotFoundError({ projectId: input.projectId })),
    listPage: () =>
      Effect.succeed({
        projects: [...projects].map(
          ([id, workspaceRoot]) => ({ id, workspaceRoot }) as unknown as Project,
        ),
        nextCursor: null,
      }),
  } as unknown as ProjectService.ProjectService["Service"]);
  const threadLaunch = Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
    launch: (input: ThreadLaunchService.ThreadLaunchInput) =>
      Effect.sync(() => {
        chats.add(input.threadId ?? "");
        launches.push({
          threadId: input.threadId ?? "",
          projectId: input.projectId,
          modelSelection: input.modelSelection,
          message: JSON.stringify(input.initialMessage ?? null),
        });
        return { threadId: input.threadId, resumed: false };
      }),
  } as unknown as ThreadLaunchService.ThreadLaunchService["Service"]);
  const textGeneration = Layer.succeed(TextGeneration.TextGeneration, {
    generateThreadTitle: () => Effect.succeed({ title: "Generated Title" }),
  } as unknown as TextGeneration.TextGeneration["Service"]);
  const git = Layer.succeed(GitVcsDriver.GitVcsDriver, {
    execute: () => Effect.succeed({ exitCode: 0, stdout: "", stderr: "" }),
  } as unknown as GitVcsDriver.GitVcsDriver["Service"]);
  // Drafts only plan wizards through intake; its other operations stay out of reach.
  const intake = Layer.succeed(LearnIntakeService.LearnIntakeService, {
    planWizard: (
      input: Parameters<LearnIntakeService.LearnIntakeService["Service"]["planWizard"]>[0],
    ) => {
      wizardRequests.push({
        topic: input.topic,
        ...(input.references === undefined ? {} : { references: input.references }),
        ...(input.answered === undefined ? {} : { answered: input.answered }),
        ...(input.modelSelection === undefined ? {} : { model: input.modelSelection.model }),
      });
      return (
        options.planWizard?.(input) ??
        Effect.succeed<LearnWizardPlan>({ extractedBrief: {}, wizard: figmaWizard })
      );
    },
  } as unknown as LearnIntakeService.LearnIntakeService["Service"]);
  const settings = ServerSettings.layerTest({
    ...DEFAULT_SERVER_SETTINGS,
    defaultModelSelection: options.defaultModelSelection ?? defaultModelSelection,
  });
  const agents = (options.agents ?? defaultAgents).map(agentInstance);
  const providers = Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
    getInstance: (instanceId: string) =>
      Effect.succeed(agents.find((agent) => agent.instanceId === instanceId)),
    listInstances: Effect.succeed(agents),
  } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]);

  const layer = Layer.mergeAll(
    LearnDraftService.layer,
    LearnLibraryService.layer,
    LearnChapterWriter.layer,
    LearnConnectedCourses.layer,
    LearnSourceReader.layer,
    LearnMapIds.layer,
    LearnChats.layer,
    LearnDraftRepository.layer,
  ).pipe(
    Layer.provideMerge(LearnProfileService.layer),
    Layer.provideMerge(LearnMaterialService.layer),
    Layer.provideMerge(LearnGitHistory.layer),
    Layer.provide(
      Layer.succeed(PublicPage.PublicPage, {
        open: options.openPage ?? (() => Effect.die("This test opens no web page.")),
        openIfChanged: () => Effect.undefined,
        accept: ({ url }) => Effect.succeed(new URL(url)),
      }),
    ),
    Layer.provide(
      Layer.succeed(FirecrawlLocal.FirecrawlLocal, {
        changes: Stream.empty,
        install: () => Effect.succeed(noPageReader),
        cancel: Effect.succeed(noPageReader),
        remove: Effect.succeed(noPageReader),
        isOn: Effect.sync(() => options.isPageReaderOn?.() ?? false),
        render: options.renderPage ?? (() => Effect.fail(firecrawlIsOff)),
      }),
    ),
    Layer.provideMerge(LearnService.layer),
    Layer.provideMerge(LearnRegistryRepository.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        folders,
        projectService,
        threadLaunch,
        chats.layer,
        intake,
        settings,
        providers,
        textGeneration,
        git,
      ),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
    Layer.provideMerge(platformLayer),
  );
  /** A run ends in the chat of the draft's attempt, and Learn hears of it. */
  const endRun = Effect.fn("test.endRun")(function* (
    draft: Pick<LearnDraft, "lastAttempt">,
    ...end: Parameters<typeof chats.endRun> extends [string, ...infer End] ? End : never
  ) {
    const { threadId } = draft.lastAttempt!;
    chats.endRun(threadId, ...end);
    yield* (yield* LearnDraftService.LearnDraftService).follow(threadId);
  });
  return { layer, launches, wizardRequests, coursesCreated, projects, chats, endRun };
};

const withBaseDir = <A, E, R>(use: (baseDir: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-drafts-" }),
    );
    return yield* use(baseDir);
  }).pipe(Effect.scoped, Effect.provide(platformLayer));

const withHarness = <A, E>(
  use: (
    harness: ReturnType<typeof makeHarness>,
    baseDir: string,
  ) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof makeHarness>["layer"]>>,
) =>
  withBaseDir((baseDir) => {
    const harness = makeHarness(baseDir);
    return use(harness, baseDir).pipe(Effect.provide(harness.layer));
  });

const written = (result: LearnDraftWriteResult) => {
  if (result._tag !== "Written") throw new Error("expected Written, got Stale");
  return result.draft;
};

const writeCourse = Effect.fn("test.writeCourse")(function* (workspaceRoot: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(path.join(workspaceRoot, "course", "nodes", "intro"), {
    recursive: true,
  });
  yield* fileSystem.writeFileString(
    path.join(workspaceRoot, "course", "tree.json"),
    JSON.stringify({ title: "Rust Basics", goal: "Learn Rust", nodes: [{ slug: "intro" }] }),
  );
  yield* fileSystem.writeFileString(
    path.join(workspaceRoot, "course", "nodes", "intro", "material.md"),
    '---\n{"title":"Intro"}\n---\n# Intro\nHello.',
  );
});

const planningThread = ThreadId.make("planning-thread-1");

describe("LearnDraftService", () => {
  it.effect("keeps one draft per planning thread across a restart", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const first = makeHarness(baseDir);
        const ids = yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const a = yield* drafts.ensureDraft({ planningThreadId: planningThread });
          const again = yield* drafts.ensureDraft({ planningThreadId: planningThread });
          const b = yield* drafts.ensureDraft({
            planningThreadId: ThreadId.make("planning-thread-2"),
            proposal: proposal("Go"),
          });
          expect(again.id).toBe(a.id);
          expect(b.proposalBasis).toEqual({ origin: "learner" });
          return [a.id, b.id];
        }).pipe(Effect.provide(first.layer));

        const restarted = makeHarness(baseDir);
        const listed = yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          return (yield* drafts.list).map((draft) => draft.id);
        }).pipe(Effect.provide(restarted.layer));
        expect(listed.toSorted()).toEqual(ids.toSorted());
      }),
    ),
  );

  it.effect("starts a draft with chosen notes, private ones only with permission", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const drafts = yield* LearnDraftService.LearnDraftService;
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const notes = yield* LearnNoteService.LearnNoteService;
        const { createDraftFromNotes } = yield* LearnNotesDraftService.LearnNotesDraftService;
        const workspaceRoot = path.join(baseDir, "source");
        yield* writeCourse(workspaceRoot);
        const shared = yield* notes.createNote({
          workspaceRoot,
          body: "Borrowing is lending",
          isPrivate: false,
        });
        const own = yield* notes.createNote({
          workspaceRoot,
          body: "I still fear lifetimes",
          isPrivate: true,
        });
        const input = {
          workspaceRoot,
          noteIds: [shared.id, own.id],
          privateNoteIds: new Array<string>(),
          topic: "A course from my notes",
          name: "Notes from Rust Basics",
        };

        // The learner agreed to another note, and this one became private since.
        for (const privateNoteIds of [[], [shared.id]]) {
          const refused = yield* Effect.flip(createDraftFromNotes({ ...input, privateNoteIds }));
          expect(toLearnRpcError(refused).requestProblem).toBe(
            "private-notes-require-confirmation",
          );
        }

        const draftFiles = path.join(stateDir, "learn-state", "draft-files");
        const { makeDirectory } = fileSystem;
        const failing = vi
          .spyOn(fileSystem, "makeDirectory")
          .mockImplementation((folder, options) =>
            folder.startsWith(draftFiles)
              ? Effect.fail(
                  PlatformError.systemError({
                    _tag: "Unknown",
                    module: "FileSystem",
                    method: "makeDirectory",
                    cause: new Error("The disk does not answer."),
                  }),
                )
              : makeDirectory(folder, options),
          );
        const unsaved = yield* Effect.flip(
          createDraftFromNotes({ ...input, privateNoteIds: [own.id] }),
        );
        expect(unsaved._tag).toBe("LearnStorageError");
        failing.mockRestore();
        expect(yield* drafts.list).toEqual([]);

        const textOf = Effect.fnUntraced(function* (draft: LearnDraft) {
          const owner = { _tag: "Draft", draftId: draft.id } as const;
          const [source] = draft.sources;
          const original = yield* materials.findOriginal(owner, source!.sourceId!);
          const text = yield* materials.read(owner, source!.sourceId!);
          expect(original).toMatch(/\.original\.md$/);
          expect(yield* fileSystem.readFileString(original!)).toBe(text);
          return text;
        });
        const withoutPrivate = yield* createDraftFromNotes({ ...input, noteIds: [shared.id] });
        expect(withoutPrivate).toMatchObject({
          unsentTopic: input.topic,
          sources: [{ label: "Notes from Rust Basics.md" }],
        });
        const text = yield* textOf(withoutPrivate);
        expect(text).toContain(shared.body);
        expect(text).not.toContain(own.body);
        const withPrivate = yield* createDraftFromNotes({ ...input, privateNoteIds: [own.id] });
        expect(yield* textOf(withPrivate)).toContain(own.body);

        yield* drafts.deleteDraft({ draftId: withPrivate.id });
        expect(yield* fileSystem.exists(path.join(draftFiles, withPrivate.id))).toBe(false);
        expect(yield* notes.listNotes({ workspaceRoot })).toHaveLength(2);
      }).pipe(
        Effect.provide(
          LearnNotesDraftService.layer.pipe(
            Layer.provideMerge(LearnNoteService.layer),
            Layer.provideMerge(makeHarness(baseDir).layer),
          ),
        ),
      ),
    ),
  );

  it.effect("answers an edit based on an older revision with the current draft", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const draft = yield* drafts.ensureDraft({ planningThreadId: planningThread });
        const edited = written(
          yield* drafts.updateDraft({
            draftId: draft.id,
            expectedRevision: draft.revision,
            title: "Rust",
          }),
        );
        const late = yield* drafts.updateDraft({
          draftId: draft.id,
          expectedRevision: draft.revision,
          title: "Go",
        });
        expect(late).toEqual({ _tag: "Stale", current: edited });
      }).pipe(Effect.provide(makeHarness(baseDir).layer)),
    ),
  );

  it.effect("starts one attempt however often generate is pressed", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const draft = yield* drafts.ensureDraft({
          planningThreadId: planningThread,
          proposal: proposal("Rust"),
        });
        const input = { draftId: draft.id, expectedRevision: draft.revision, modelSelection };
        const results = yield* Effect.all(
          [drafts.generateDraft(input), drafts.generateDraft(input)],
          { concurrency: "unbounded" },
        );
        const [a, b] = results.map(written);
        expect(harness.launches).toHaveLength(1);
        expect(a!.phase).toBe("generating");
        expect(b!.lastAttempt?.attemptId).toBe(a!.lastAttempt?.attemptId);
        expect(b!.destination).toEqual(a!.destination);
        expect(harness.launches[0]!.threadId).toBe(a!.lastAttempt?.threadId);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect(
    "includes the learner profile in the launched course brief when sharing is on, and omits it when off",
    () =>
      withBaseDir((baseDir) => {
        const harness = makeHarness(baseDir);
        return Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const profiles = yield* LearnProfileService.LearnProfileService;

          yield* profiles.updateProfile({
            background: "Senior TypeScript engineer",
            learningStyle: "Short concrete examples",
            goals: "Ship a Rust CLI",
            includeInAi: true,
          });
          const firstDraft = yield* drafts.ensureDraft({
            planningThreadId: planningThread,
            proposal: proposal("Rust Enabled"),
          });
          yield* drafts.generateDraft({
            draftId: firstDraft.id,
            expectedRevision: firstDraft.revision,
            modelSelection,
          });
          expect(harness.launches).toHaveLength(1);
          expect(harness.launches[0]!.message).toContain("<learner_profile>");
          expect(harness.launches[0]!.message).toContain("Background: Senior TypeScript engineer");

          yield* profiles.updateProfile({
            background: "Senior TypeScript engineer",
            learningStyle: "Short concrete examples",
            goals: "Ship a Rust CLI",
            includeInAi: false,
          });
          const secondDraft = yield* drafts.ensureDraft({
            planningThreadId: ThreadId.make("planning-thread-profile-off"),
            proposal: proposal("Rust Paused"),
          });
          yield* drafts.generateDraft({
            draftId: secondDraft.id,
            expectedRevision: secondDraft.revision,
            modelSelection,
          });
          expect(harness.launches).toHaveLength(2);
          expect(harness.launches[1]!.message).not.toContain("<learner_profile>");
          expect(harness.launches[1]!.message).not.toContain("Senior TypeScript engineer");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "retries an interrupted attempt into the same folder, ready once the course loads",
    () =>
      withBaseDir((baseDir) => {
        const harness = makeHarness(baseDir);
        return Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const learn = yield* LearnService.LearnService;
          const draft = yield* drafts.ensureDraft({
            planningThreadId: planningThread,
            proposal: proposal("Rust"),
          });
          const first = written(
            yield* drafts.generateDraft({
              draftId: draft.id,
              expectedRevision: draft.revision,
              modelSelection,
            }),
          );
          const destination = first.destination!;
          yield* harness.endRun(first, "interrupted");
          const interrupted = (yield* drafts.get({ draftId: draft.id }))!;
          expect(interrupted.phase).toBe("drafting");
          expect(interrupted.lastAttempt?.outcome).toBe("interrupted");

          const retry = written(
            yield* drafts.generateDraft({
              draftId: draft.id,
              expectedRevision: interrupted.revision,
              modelSelection,
            }),
          );
          expect(retry.destination).toEqual(destination);
          expect(retry.lastAttempt?.attemptNumber).toBe(2);
          expect(harness.coursesCreated).toHaveLength(1);
          expect(harness.launches).toHaveLength(2);
          expect(harness.launches[1]!.message).toContain("This is a retry");
          expect(harness.launches[1]!.threadId).not.toBe(harness.launches[0]!.threadId);

          // The tutor finished without a course that loads.
          yield* harness.endRun(retry, "completed");
          const invalid = (yield* drafts.get({ draftId: draft.id }))!;
          expect(invalid.phase).toBe("drafting");
          expect(invalid.lastAttempt?.failureReason).toBe("invalid_course");

          const third = written(
            yield* drafts.generateDraft({
              draftId: draft.id,
              expectedRevision: invalid.revision,
              modelSelection,
            }),
          );
          yield* writeCourse(destination.workspaceRoot);
          yield* harness.endRun(third, "completed");
          const ready = (yield* drafts.get({ draftId: draft.id }))!;
          expect(ready.phase).toBe("ready");
          expect(ready.lastAttempt?.outcome).toBe("succeeded");

          const tree = yield* learn.getTree({ workspaceRoot: destination.workspaceRoot });
          expect(tree.courseUid).toBe(destination.courseUid);
          expect(tree.courseId).toBe(destination.courseId);
          expect(tree.planningThreadId).toBe(planningThread);
          expect(tree.tutorThreadId).toBeUndefined();
          expect(tree.authoringThreadIds).toEqual(
            harness.launches.map((launch) => ThreadId.make(launch.threadId)),
          );
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("settles a draft left generating when its authoring thread is gone", () =>
    withHarness((harness) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const draft = yield* drafts.ensureDraft({
          planningThreadId: planningThread,
          proposal: proposal("Rust"),
        });
        yield* drafts.generateDraft({
          draftId: draft.id,
          expectedRevision: draft.revision,
          modelSelection,
        });
        harness.chats.chat(harness.launches[0]!.threadId).isDeleted = true;
        yield* drafts.reconcileOnStart;
        const settled = (yield* drafts.get({ draftId: draft.id }))!;
        expect(settled.phase).toBe("drafting");
        expect(settled.lastAttempt?.outcome).toBe("interrupted");
      }),
    ),
  );

  const usageLimit = { class: "usage_limit", message: "You've hit your limit." } as const;
  const startCourse = Effect.fn("test.startCourse")(function* (draftId: string) {
    const drafts = yield* LearnDraftService.LearnDraftService;
    const draft = yield* drafts.ensureDraft({ draftId, topic: `Rust ${draftId}` });
    return written(
      yield* drafts.generateDraft({
        draftId,
        expectedRevision: draft.revision,
        modelSelection,
      }),
    );
  });

  it.effect("pauses at every usage limit and goes on with the chat until the course is ready", () =>
    withHarness((harness) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const attempt = yield* startCourse("draft-1");
        const { threadId } = attempt.lastAttempt!;
        const current = drafts.get({ draftId: "draft-1" }).pipe(Effect.map((draft) => draft!));
        for (const limit of [1, 2]) {
          if (limit === 2) harness.chats.startRun(threadId, "queued");
          yield* harness.endRun(attempt, "failed", usageLimit);
          const paused = yield* current;
          expect(paused.phase).toBe("drafting");
          expect(paused.lastAttempt).toMatchObject({
            outcome: "interrupted",
            pausedAt: expect.any(String),
            message: usageLimit.message,
          });
          expect(harness.chats.chat(threadId).isAutoSettleOff).toBe(true);
          // Hearing the same again must not make the learner's edits stale.
          yield* drafts.follow(threadId);
          expect((yield* current).revision).toBe(paused.revision);
          const edit = { draftId: "draft-1", expectedRevision: paused.revision };
          expect(
            yield* drafts
              .generateDraft({
                ...edit,
                modelSelection: {
                  instanceId: ProviderInstanceId.make("removed-agent"),
                  model: "gone",
                },
              })
              .pipe(Effect.flip),
          ).toMatchObject({ reason: "no-tutor" });
          expect((yield* current).lastAttempt).toEqual(paused.lastAttempt);
          expect(
            yield* drafts.updateDraft({ ...edit, topic: "Go" }).pipe(Effect.flip),
          ).toMatchObject({ reason: "not-editable" });
          yield* drafts.updateDraft({ ...edit, title: "My course" });

          if (limit === 2) {
            const queued = harness.chats.chat(threadId).runs.at(-1)!;
            expect(queued.status).toBe("queued");
            queued.status = "cancelled";
          }
          harness.chats.startRun(threadId);
          yield* drafts.follow(threadId);
          const goesOn = yield* current;
          expect(goesOn.phase).toBe("generating");
          expect(goesOn.lastAttempt).toEqual(attempt.lastAttempt);
        }
        yield* writeCourse(attempt.destination!.workspaceRoot);
        yield* harness.endRun(attempt, "completed");
        expect((yield* current).phase).toBe("ready");
        expect(harness.chats.chat(threadId).isAutoSettleOff).toBe(false);
        harness.chats.startRun(threadId);
        yield* harness.endRun(attempt, "failed");
        expect((yield* current).phase).toBe("ready");
        expect(harness.launches).toHaveLength(1);
      }),
    ),
  );

  it.effect("waits only for messages whose provider can start them", () =>
    withHarness((harness) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const attempt = yield* startCourse("draft-1");
        const { threadId } = attempt.lastAttempt!;
        const chat = harness.chats.chat(threadId);
        harness.chats.startRun(threadId, "queued");
        chat.runs.at(-1)!.providerInstanceId = "second";
        yield* harness.endRun(attempt, "failed", {
          ...usageLimit,
          resetAt: "2099-01-01T00:00:00Z",
        });
        const current = drafts.get({ draftId: attempt.id });
        expect((yield* current)?.phase).toBe("generating");
        chat.runs.at(-1)!.providerInstanceId = "first";
        harness.chats.startRun(threadId);
        chat.runs.at(-1)!.providerInstanceId = "second";
        yield* writeCourse(attempt.destination!.workspaceRoot);
        yield* harness.endRun(attempt, "completed");
        expect((yield* current)?.phase).toBe("ready");
      }),
    ),
  );

  it.effect("ends everything in a paused chat before anything else happens with its course", () =>
    withHarness((harness) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const actions = {
          stop: ({ id: draftId, lastAttempt }: LearnDraft) =>
            drafts.stopGeneration({ draftId, attemptId: lastAttempt!.attemptId }),
          archive: ({ id: draftId }: LearnDraft) =>
            drafts.setDraftArchived({ draftId, archived: true }),
          retry: ({ id: draftId, revision }: LearnDraft) =>
            drafts.generateDraft({ draftId, expectedRevision: revision }),
          delete: ({ id: draftId }: LearnDraft) =>
            drafts.deleteDraft({ draftId, removePartialFolder: true }),
        };
        for (const [name, act] of Object.entries(actions)) {
          const attempt = yield* startCourse(name);
          const { threadId } = attempt.lastAttempt!;
          yield* harness.endRun(attempt, "failed", usageLimit);
          harness.chats.startRun(threadId, "queued");
          harness.chats.chat(threadId).runs.at(-1)!.queueHeld = true;
          const helper = `${name}-helper`;
          const nested = `${name}-nested`;
          harness.chats.add(helper, { helperOf: threadId });
          harness.chats.add(nested, { helperOf: helper });
          harness.chats.endRun(nested, "interrupted");
          for (const member of [helper, nested]) {
            harness.chats.startRun(member, "queued");
            harness.chats.chat(member).runs.at(-1)!.queueHeld = true;
          }
          const paused = (yield* drafts.get({ draftId: name }))!;
          expect(paused.lastAttempt?.pausedAt, name).toBeDefined();

          yield* act(paused);
          const after = yield* drafts.get({ draftId: name });
          if (name === "delete") expect(after).toBeNull();
          else if (name === "retry") {
            expect(after?.phase).toBe("generating");
            expect(after?.lastAttempt?.threadId).not.toBe(threadId);
            expect((yield* actions.stop(paused)).phase).toBe("generating");
            harness.chats.chat(threadId).stopAsked = yield* Deferred.make<void>();
            harness.chats.startRun(threadId);
            yield* drafts.reconcileOnStart;
            yield* Deferred.await(harness.chats.chat(threadId).stopAsked);
            expect(harness.chats.chat(threadId).runs.at(-1)?.status).toBe("interrupted");
          } else {
            expect(after?.phase, name).toBe("drafting");
            expect(after?.lastAttempt).toMatchObject({
              closedAt: expect.any(String),
              stopped: true,
            });
            // Something in the chat starts again, for example an automatic resume.
            harness.chats.startRun(threadId);
            yield* drafts.follow(threadId);
            expect((yield* drafts.get({ draftId: name }))?.phase, name).toBe("drafting");
          }
          // Waits for the closing that goes on in the background.
          yield* (yield* LearnChats.LearnChats).close(threadId);
          const statuses = [threadId, helper, nested].flatMap((id) =>
            harness.chats.chat(id).runs.map((run) => run.status),
          );
          for (const member of [threadId, helper, nested])
            expect(harness.chats.chat(member).isClosed, name).toBe(true);
          expect(statuses, name).not.toContain("running");
          expect(statuses, name).not.toContain("queued");
        }
      }),
    ),
  );

  it.effect("starts no second tutor while the old one cannot be stopped", () =>
    withHarness((harness) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const attempt = yield* startCourse("draft-1");
        const { threadId } = attempt.lastAttempt!;
        yield* harness.endRun(attempt, "failed", usageLimit);
        const chat = harness.chats.chat(threadId);
        harness.chats.add("helper", { helperOf: threadId });
        harness.chats.chat("helper").stopsWith = "never";
        const generate = Effect.gen(function* () {
          const { revision } = (yield* drafts.get({ draftId: "draft-1" }))!;
          return yield* drafts.generateDraft({ draftId: "draft-1", expectedRevision: revision });
        });

        const refused = yield* Effect.forkChild(Effect.flip(generate));
        yield* Deferred.await(chat.stopAsked);
        yield* TestClock.adjust("40 seconds");
        const error = yield* Fiber.join(refused);
        expect(toLearnRpcError(error as LearnError)).toMatchObject({
          draftProblem: "tutor-stopping",
        });
        expect(harness.launches).toHaveLength(1);

        harness.chats.chat("helper").stopsWith = "force";
        const started = yield* Effect.forkChild(generate);
        yield* Effect.yieldNow;
        yield* TestClock.adjust("40 seconds");
        const replacement = written(yield* Fiber.join(started));
        expect(replacement.phase).toBe("generating");
        expect(harness.launches).toHaveLength(2);

        yield* harness.endRun(replacement, "failed", usageLimit);
        harness.chats.startRun(threadId);
        chat.stopsWith = "never";
        chat.stopAsked = yield* Deferred.make<void>();
        const remove = yield* Effect.forkChild(
          Effect.flip(drafts.deleteDraft({ draftId: "draft-1", removePartialFolder: true })),
        );
        yield* Deferred.await(chat.stopAsked);
        yield* TestClock.adjust("40 seconds");
        expect(yield* Fiber.join(remove)).toMatchObject({ reason: "tutor-stopping" });
        expect(yield* drafts.get({ draftId: "draft-1" })).not.toBeNull();
      }),
    ),
  );

  it.effect(
    "closes the old chat of a failed course with a new plan, but not with a new title",
    () =>
      withHarness((harness) =>
        Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const attempt = yield* startCourse("draft-1");
          yield* harness.endRun(attempt, "failed");
          const failed = (yield* drafts.get({ draftId: "draft-1" }))!;
          const renamed = written(
            yield* drafts.updateDraft({
              draftId: "draft-1",
              expectedRevision: failed.revision,
              title: "My course",
            }),
          );
          expect(renamed.lastAttempt?.closedAt).toBeUndefined();
          const library = yield* LearnLibraryService.LearnLibraryService;
          expect(
            yield* library
              .deleteCourse({ courseUid: attempt.destination!.courseUid })
              .pipe(Effect.flip),
          ).toMatchObject({ reason: "live-run" });
          expect(harness.chats.chat(attempt.lastAttempt!.threadId).isClosed).toBe(false);
          const changed = written(
            yield* drafts.updateDraft({
              draftId: "draft-1",
              expectedRevision: renamed.revision,
              brief: { exclude: ["Macros"] },
            }),
          );
          expect(changed.lastAttempt).toMatchObject({ closedAt: expect.any(String) });
          expect(changed.lastAttempt?.stopped).toBeUndefined();
        }),
      ),
  );

  it.effect("catches up at start with what the chats did while Heurel was closed", () =>
    withHarness((harness) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const repository = yield* LearnDraftRepository.LearnDraftRepository;
        const ids = ["finished", "limited", "deleted", "goes-on", "half-closed"] as const;
        const attempts = new Map<string, LearnDraft>();
        for (const id of ids) attempts.set(id, yield* startCourse(id));
        const thread = (id: (typeof ids)[number]) => attempts.get(id)!.lastAttempt!.threadId;

        yield* writeCourse(attempts.get("finished")!.destination!.workspaceRoot);
        harness.chats.endRun(thread("finished"), "completed");
        harness.chats.endRun(thread("limited"), "failed", usageLimit);
        yield* harness.endRun(attempts.get("deleted")!, "failed", usageLimit);
        harness.chats.chat(thread("deleted")).isDeleted = true;
        yield* harness.endRun(attempts.get("goes-on")!, "failed");
        harness.chats.startRun(thread("goes-on"));
        // Stopped between the write and the closing of the chat.
        const open = (yield* drafts.get({ draftId: "half-closed" }))!;
        yield* repository.put({
          ...open,
          lastAttempt: { ...open.lastAttempt!, closedAt: "2026-12-27T00:00:00.000Z" },
        });

        yield* drafts.reconcileOnStart;
        const state = (id: string) =>
          drafts
            .get({ draftId: id })
            .pipe(
              Effect.map((draft) => [
                draft!.phase,
                ...(isLearnDraftPaused(draft!) ? ["paused"] : []),
                ...(draft!.lastAttempt?.stopped ? ["stopped"] : []),
              ]),
            );
        expect(yield* state("finished")).toEqual(["ready"]);
        expect(yield* state("limited")).toEqual(["drafting", "paused"]);
        expect(yield* state("deleted")).toEqual(["drafting", "stopped"]);
        expect(yield* state("goes-on")).toEqual(["generating"]);
        expect(yield* state("half-closed")).toEqual(["drafting", "stopped"]);
        yield* (yield* LearnChats.LearnChats).close(thread("half-closed"));
        expect(harness.chats.chat(thread("half-closed")).runs[0]!.status).toBe("interrupted");
      }),
    ),
  );

  it.effect("refuses to delete a draft while its course is being written", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const fileSystem = yield* FileSystem.FileSystem;
        const draft = yield* drafts.ensureDraft({
          planningThreadId: planningThread,
          proposal: proposal("Rust"),
        });
        const generating = written(
          yield* drafts.generateDraft({
            draftId: draft.id,
            expectedRevision: draft.revision,
            modelSelection,
          }),
        );
        const folder = generating.destination!.workspaceRoot;
        expect(
          yield* drafts
            .deleteDraft({ draftId: draft.id, removePartialFolder: true })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnDraftConflictError", reason: "not-editable" });
        expect(yield* fileSystem.exists(folder)).toBe(true);

        // Once the attempt ends the folder goes, even when its project is already gone.
        yield* harness.endRun(generating, "interrupted");
        harness.projects.delete(generating.destination!.projectId);
        yield* drafts.deleteDraft({ draftId: draft.id, removePartialFolder: true });
        expect(yield* fileSystem.exists(folder)).toBe(false);
        expect(yield* drafts.get({ draftId: draft.id })).toBeNull();
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("leaves another course alone that is in the folder of a failed draft", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const draft = yield* drafts.ensureDraft({
          planningThreadId: planningThread,
          proposal: proposal("Rust"),
        });
        const first = written(
          yield* drafts.generateDraft({
            draftId: draft.id,
            expectedRevision: draft.revision,
            modelSelection,
          }),
        );
        const { courseUid, workspaceRoot } = first.destination!;
        yield* harness.endRun(first, "failed");

        // The learner puts another course there and studies it.
        yield* fileSystem.remove(workspaceRoot, { recursive: true });
        yield* writeCourse(workspaceRoot);
        yield* fileSystem.makeDirectory(path.join(workspaceRoot, ".heurel-learn"));
        yield* fileSystem.writeFileString(
          path.join(workspaceRoot, ".heurel-learn", "identity.json"),
          JSON.stringify({ version: 2, courseId: "other", courseUid: "uid-other" }),
        );
        yield* learn.markRead({ workspaceRoot, nodeSlug: "intro" });

        const failed = (yield* drafts.get({ draftId: draft.id }))!;
        const retry = written(
          yield* drafts.generateDraft({
            draftId: draft.id,
            expectedRevision: failed.revision,
            modelSelection,
          }),
        );
        expect(retry.destination!.workspaceRoot).not.toBe(workspaceRoot);
        expect(retry.destination!.courseUid).not.toBe(courseUid);
        yield* harness.endRun(retry, "failed");

        const second = retry.destination!.workspaceRoot;
        yield* fileSystem.remove(second, { recursive: true });
        yield* fileSystem.copy(workspaceRoot, second);
        yield* drafts.deleteDraft({ draftId: draft.id, removePartialFolder: true });
        for (const folder of [workspaceRoot, second]) {
          const tree = yield* learn.getTree({ workspaceRoot: folder });
          expect(tree.courseUid).toBe("uid-other");
          expect(tree.nodes[0]?.readAt).toBeDefined();
        }
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("never takes a course's planning or authoring thread as its tutor", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const library = yield* LearnLibraryService.LearnLibraryService;
        const draft = yield* drafts.ensureDraft({
          planningThreadId: planningThread,
          proposal: proposal("Rust"),
        });
        const generating = written(
          yield* drafts.generateDraft({
            draftId: draft.id,
            expectedRevision: draft.revision,
            modelSelection,
          }),
        );
        const { workspaceRoot, courseUid } = generating.destination!;
        yield* writeCourse(workspaceRoot);
        yield* harness.endRun(generating, "completed");
        for (const tutorThreadId of [planningThread, generating.lastAttempt!.threadId]) {
          yield* library.recordCourseOpened({ workspaceRoot, courseUid, tutorThreadId });
        }
        const [course] = (yield* library.listLibrary({})).courses;
        expect(course?.tutorThreadId).toBeUndefined();
        expect(harness.launches).toHaveLength(1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("keeps a course created through a symlinked folder as one course, not a copy", () =>
    withBaseDir((realBase) =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const target = path.join(realBase, "real");
        yield* fileSystem.makeDirectory(target);
        const baseDir = path.join(realBase, "link");
        NodeFS.symlinkSync(target, baseDir, "junction");
        const harness = makeHarness(baseDir, { resolveRoots: false });
        yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const library = yield* LearnLibraryService.LearnLibraryService;
          const draft = yield* drafts.ensureDraft({
            planningThreadId: planningThread,
            proposal: proposal("Rust"),
          });
          const generating = written(
            yield* drafts.generateDraft({
              draftId: draft.id,
              expectedRevision: draft.revision,
              modelSelection,
            }),
          );
          const destination = generating.destination!;
          expect(destination.workspaceRoot).toBe(
            yield* fileSystem.realPath(harness.coursesCreated[0]!),
          );
          yield* writeCourse(destination.workspaceRoot);
          yield* harness.endRun(generating, "completed");
          const { courses } = yield* library.listLibrary({});
          expect(courses).toHaveLength(1);
          expect(courses[0]).toMatchObject({ courseUid: destination.courseUid });
          expect(courses[0]!.issue).toBeUndefined();
        }).pipe(Effect.provide(harness.layer));
      }),
    ),
  );
});

describe("LearnDraftService wizard", () => {
  it.effect("creates a threadless draft by its client-minted id, once, across a restart", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const created = yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const first = yield* drafts.ensureDraft({
            draftId: "client-draft-1",
            topic: "Figma for UI design",
            brief: { tool: "Sketch" },
          });
          const again = yield* drafts.ensureDraft({
            draftId: "client-draft-1",
            topic: "Something else",
          });
          expect(again).toEqual(first);
          return first;
        }).pipe(Effect.provide(makeHarness(baseDir).layer));
        expect(created).toMatchObject({
          id: "client-draft-1",
          revision: 1,
          phase: "drafting",
          topic: "Figma for UI design",
          brief: { tool: "Sketch", learnerFields: ["tool"] },
        });
        expect(created.planningThreadId).toBeUndefined();

        const restarted = yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          return yield* drafts.get({ draftId: "client-draft-1" });
        }).pipe(Effect.provide(makeHarness(baseDir).layer));
        expect(restarted).toEqual(created);
      }),
    ),
  );

  it.effect("plans the wizard from the topic without overwriting what the learner set", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir, {
        planWizard: () =>
          Effect.succeed({
            extractedBrief: {
              title: "Figma for print designers",
              background: "Five years as a print designer",
              tool: "Figma",
              include: ["Auto layout"],
            },
            wizard: figmaWizard,
          }),
      });
      return Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const draft = yield* drafts.ensureDraft({
          draftId: "client-draft-2",
          brief: { tool: "Penpot" },
        });
        const planned = yield* drafts.planDraftWizard({
          draftId: draft.id,
          topic: "Figma UI design, I did print design for 5 years",
          modelSelection,
        });
        expect(harness.wizardRequests).toEqual([
          { topic: "Figma UI design, I did print design for 5 years", model: "gpt-test" },
        ]);
        expect(planned.revision).toBe(draft.revision + 1);
        expect(planned.wizard).toEqual(figmaWizard);
        expect(planned.topic).toBe("Figma UI design, I did print design for 5 years");
        expect(planned.title).toBe("Figma for print designers");
        expect(planned.brief).toMatchObject({
          tool: "Penpot",
          background: "Five years as a print designer",
          include: ["Auto layout"],
          learnerFields: ["tool"],
        });

        // A title the learner typed stays theirs when the wizard is planned again.
        const titled = written(
          yield* drafts.updateDraft({
            draftId: draft.id,
            expectedRevision: planned.revision,
            brief: { title: "My Figma course" },
          }),
        );
        const replanned = yield* drafts.planDraftWizard({ draftId: draft.id, topic: "Figma" });
        expect(replanned.title).toBe("My Figma course");
        expect(replanned.brief?.title).toBe("My Figma course");
        expect(replanned.revision).toBe(titled.revision + 1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("refuses to plan a draft whose course is being written", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const draft = yield* drafts.ensureDraft({ draftId: "client-draft-3", topic: "Rust" });
        written(
          yield* drafts.generateDraft({
            draftId: draft.id,
            expectedRevision: draft.revision,
            modelSelection,
          }),
        );
        expect(
          yield* drafts.planDraftWizard({ draftId: draft.id, topic: "Rust" }).pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnDraftConflictError", reason: "not-editable" });
        expect(harness.wizardRequests).toEqual([]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("keeps typed text apart from the topic until the learner sends it", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const draft = yield* drafts.ensureDraft({ draftId: "unsent-1", unsentTopic: "i want fig" });
        expect(draft).toMatchObject({ unsentTopic: "i want fig" });
        expect(draft.topic).toBeUndefined();
        const renamed = written(
          yield* drafts.updateDraft({
            draftId: draft.id,
            expectedRevision: draft.revision,
            title: "Mine",
          }),
        );
        expect(
          yield* drafts
            .generateDraft({ draftId: draft.id, expectedRevision: renamed.revision })
            .pipe(Effect.flip),
        ).toMatchObject({ _tag: "LearnDraftConflictError", reason: "no-proposal" });
        const sent = written(
          yield* drafts.updateDraft({
            draftId: draft.id,
            expectedRevision: renamed.revision,
            topic: "Figma for UI design",
          }),
        );
        expect(sent.unsentTopic).toBeUndefined();
        const late = written(
          yield* drafts.updateDraft({
            draftId: draft.id,
            expectedRevision: sent.revision,
            unsentTopic: "i want figma",
          }),
        );
        expect(late).toEqual(sent);
      }).pipe(Effect.provide(makeHarness(baseDir).layer)),
    ),
  );

  it.effect("keeps wizard answers verbatim and folds them into the brief", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const draft = yield* drafts.ensureDraft({ draftId: "client-draft-4" });
        const planned = yield* drafts.planDraftWizard({
          draftId: draft.id,
          topic: "Figma for UI design",
        });
        const answered = written(
          yield* drafts.updateDraft({
            draftId: draft.id,
            expectedRevision: planned.revision,
            wizardAnswers: [
              { stepId: "outcome", answer: "A mobile app" },
              { stepId: "constraints", skipped: true },
            ],
            brief: { tool: "Figma", toolFamiliarity: "never", toolInstalled: false },
          }),
        );
        expect(answered.brief).toMatchObject({
          outcome: "A mobile app",
          tool: "Figma",
          toolFamiliarity: "never",
          toolInstalled: false,
        });
        expect(answered.brief?.learnerFields).toEqual(
          expect.arrayContaining(["outcome", "tool", "toolFamiliarity", "toolInstalled"]),
        );
        expect(
          answered.brief?.answers?.map((answer) => [answer.questionId, answer.answer]),
        ).toEqual([
          ["outcome", "A mobile app"],
          ["constraints", ""],
        ]);
      }).pipe(Effect.provide(makeHarness(baseDir).layer)),
    ),
  );

  it.effect(
    "writes a threadless draft's course with the default model and its tool readiness",
    () =>
      withBaseDir((baseDir) => {
        const harness = makeHarness(baseDir);
        return Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const learn = yield* LearnService.LearnService;
          const draft = yield* drafts.ensureDraft({ draftId: "client-draft-5" });
          expect(
            yield* drafts
              .generateDraft({ draftId: draft.id, expectedRevision: draft.revision })
              .pipe(Effect.flip),
          ).toMatchObject({ _tag: "LearnDraftConflictError", reason: "no-proposal" });

          const planned = yield* drafts.planDraftWizard({
            draftId: draft.id,
            topic: "Figma for UI design",
          });
          const briefed = written(
            yield* drafts.updateDraft({
              draftId: draft.id,
              expectedRevision: planned.revision,
              brief: {
                depth: "deep",
                exclude: ["Prototyping"],
                tool: "Figma",
                toolFamiliarity: "some",
                toolInstalled: false,
              },
            }),
          );
          const generating = written(
            yield* drafts.generateDraft({ draftId: draft.id, expectedRevision: briefed.revision }),
          );
          expect(generating.phase).toBe("generating");
          expect(generating.frozenPlanningSummary).toContain('"exclude":["Prototyping"]');
          expect(harness.launches).toHaveLength(1);
          const launch = harness.launches[0]!;
          expect(launch.modelSelection).toEqual(defaultModelSelection);
          expect(launch.message).toContain("Create a Heurel course on: Figma for UI design");
          expect(launch.message).toContain("design the optimal learning path yourself");
          expect(launch.message).toContain("Tool: the learner chose Figma.");
          expect(launch.message).toContain("Figma is not installed yet");
          expect(launch.message).toContain("give a quick refresher");
          expect(launch.message).toContain("`target.appId` to `figma`");

          yield* writeCourse(generating.destination!.workspaceRoot);
          yield* harness.endRun(generating, "completed");
          expect((yield* drafts.get({ draftId: draft.id }))?.phase).toBe("ready");
          const tree = yield* learn.getTree({
            workspaceRoot: generating.destination!.workspaceRoot,
          });
          expect(tree.planningThreadId).toBeUndefined();
          expect(tree.authoringThreadIds).toEqual([generating.lastAttempt!.threadId]);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "loads a legacy chat-planned draft, dropping its pending question, and writes its plan",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const harness = makeHarness(baseDir);
          const directory = yield* Effect.gen(function* () {
            const config = yield* ServerConfig.ServerConfig;
            return path.join(config.stateDir, "learn-state", "drafts");
          }).pipe(Effect.provide(harness.layer));
          yield* fileSystem.makeDirectory(directory, { recursive: true });
          const at = "2026-12-01T00:00:00.000Z";
          yield* fileSystem.writeFileString(
            path.join(directory, "legacy-draft.json"),
            JSON.stringify({
              id: "legacy-draft",
              revision: 4,
              phase: "drafting",
              planningThreadId: planningThread,
              proposal: proposal("Rust, my way"),
              proposalBasis: { origin: "learner" },
              pendingAssistantProposal: { messageId: "message-2", proposal: proposal("Rust") },
              brief: { goal: "Something else entirely" },
              pendingQuestion: { questionId: "q1", field: "depth", question: "How deep?" },
              sources: [],
              linkedCourses: [],
              createdAt: at,
              updatedAt: at,
            }),
          );

          const restarted = makeHarness(baseDir);
          yield* Effect.gen(function* () {
            const drafts = yield* LearnDraftService.LearnDraftService;
            const legacy = (yield* drafts.get({ planningThreadId: planningThread }))!;
            expect(legacy.id).toBe("legacy-draft");
            expect(legacy).not.toHaveProperty("pendingQuestion");
            expect(
              yield* drafts
                .generateDraft({ draftId: legacy.id, expectedRevision: legacy.revision })
                .pipe(Effect.flip),
            ).toMatchObject({ _tag: "LearnDraftConflictError", reason: "pending-proposal" });
            const accepted = written(
              yield* drafts.updateDraft({
                draftId: legacy.id,
                expectedRevision: legacy.revision,
                acceptPendingProposal: true,
              }),
            );
            expect(accepted.proposal?.title).toBe("Rust");
            written(
              yield* drafts.generateDraft({
                draftId: legacy.id,
                expectedRevision: accepted.revision,
                modelSelection,
              }),
            );
            expect(restarted.launches[0]?.message).toContain("Approved course plan");
            expect(restarted.launches[0]?.message).toContain("Rust from the ground up");
          }).pipe(Effect.provide(restarted.layer));
        }),
      ),
  );
});

describe("LearnDraftService wizard races", () => {
  const plan = (topic: string, extractedBrief: LearnWizardPlan["extractedBrief"] = {}) =>
    ({
      extractedBrief,
      wizard: buildWizardFallback(topic, "2026-12-21T00:00:00.000Z"),
    }) satisfies LearnWizardPlan;

  it.effect("keeps one draft per planning thread whatever draft ids race for it", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const [a, b] = yield* Effect.all(
          [
            drafts.ensureDraft({ draftId: "race-a", planningThreadId: planningThread }),
            drafts.ensureDraft({ draftId: "race-b", planningThreadId: planningThread }),
          ],
          { concurrency: "unbounded" },
        );
        expect(a!.id).toBe(b!.id);
        expect(yield* drafts.list).toHaveLength(1);
      }).pipe(Effect.provide(makeHarness(baseDir).layer)),
    ),
  );

  it.effect("lets the newest wizard request win when an older one answers last", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const slow = yield* Deferred.make<void>();
        const started = yield* Deferred.make<void>();
        const harness = makeHarness(baseDir, {
          planWizard: (input) =>
            input.topic === "Figma UI design"
              ? Deferred.succeed(started, undefined).pipe(
                  Effect.andThen(Deferred.await(slow)),
                  Effect.as(plan(input.topic, { tool: "Figma", title: "Figma UI" })),
                )
              : Effect.succeed(plan(input.topic)),
        });
        yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const draft = yield* drafts.ensureDraft({ draftId: "race-1" });
          const older = yield* drafts
            .planDraftWizard({ draftId: draft.id, topic: "Figma UI design" })
            .pipe(Effect.forkChild);
          // The older request has reserved its turn before the newer one starts.
          yield* Deferred.await(started);
          const newer = yield* drafts.planDraftWizard({
            draftId: draft.id,
            topic: "Speak Spanish",
          });
          yield* Deferred.succeed(slow, undefined);
          const stale = yield* Fiber.join(older);
          expect(stale).toEqual(newer);
          const current = (yield* drafts.get({ draftId: draft.id }))!;
          expect(current.topic).toBe("Speak Spanish");
          expect(current.wizard?.topic).toBe("Speak Spanish");
          expect(current.brief?.tool).toBeUndefined();
          expect(current.title).toBe("Speak Spanish");
        }).pipe(Effect.provide(harness.layer));
      }),
    ),
  );

  it.effect("drops a wizard answer whose topic the learner changed meanwhile", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const slow = yield* Deferred.make<void>();
        const started = yield* Deferred.make<void>();
        const harness = makeHarness(baseDir, {
          planWizard: (input) =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(slow)),
              Effect.as(plan(input.topic)),
            ),
        });
        yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const draft = yield* drafts.ensureDraft({ draftId: "race-2", topic: "Figma" });
          const planning = yield* drafts
            .planDraftWizard({ draftId: draft.id, topic: "Figma" })
            .pipe(Effect.forkChild);
          yield* Deferred.await(started);
          const edited = written(
            yield* drafts.updateDraft({
              draftId: draft.id,
              expectedRevision: draft.revision,
              topic: "Blender",
              title: "My 3D course",
            }),
          );
          yield* Deferred.succeed(slow, undefined);
          expect(yield* Fiber.join(planning)).toEqual(edited);
          expect(edited.brief?.learnerFields).toContain("title");
        }).pipe(Effect.provide(harness.layer));
      }),
    ),
  );

  it.effect("never retitles a draft the learner renamed while the wizard was planned", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const slow = yield* Deferred.make<void>();
        const started = yield* Deferred.make<void>();
        const harness = makeHarness(baseDir, {
          planWizard: (input) =>
            Deferred.succeed(started, undefined).pipe(
              Effect.andThen(Deferred.await(slow)),
              Effect.as(plan(input.topic, { title: "Generated title" })),
            ),
        });
        yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const draft = yield* drafts.ensureDraft({ draftId: "race-3" });
          const planning = yield* drafts
            .planDraftWizard({ draftId: draft.id, topic: "Figma" })
            .pipe(Effect.forkChild);
          yield* Deferred.await(started);
          written(
            yield* drafts.updateDraft({
              draftId: draft.id,
              expectedRevision: draft.revision,
              title: "Mine",
            }),
          );
          yield* Deferred.succeed(slow, undefined);
          const planned = yield* Fiber.join(planning);
          expect(planned.wizard?.topic).toBe("Figma");
          expect(planned.title).toBe("Mine");
          expect(planned.brief?.title).toBe("Mine");
        }).pipe(Effect.provide(harness.layer));
      }),
    ),
  );

  it.effect("forgets an old topic's extracted facts and answers when the topic changes", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const harness = makeHarness(baseDir, {
          planWizard: (input) =>
            Effect.succeed(
              input.topic === "Figma UI design"
                ? plan(input.topic, { tool: "Figma", goal: "Design apps", title: "Figma UI" })
                : plan(input.topic, { language: "es" }),
            ),
        });
        yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const draft = yield* drafts.ensureDraft({ draftId: "topic-1" });
          const figma = yield* drafts.planDraftWizard({
            draftId: draft.id,
            topic: "Figma UI design",
          });
          expect(figma.title).toBe("Figma UI");
          const answered = written(
            yield* drafts.updateDraft({
              draftId: draft.id,
              expectedRevision: figma.revision,
              wizardAnswers: [
                { stepId: "background", answer: "Print designer" },
                { stepId: "outcome", answer: "A design system" },
              ],
              brief: { depth: "deep" },
            }),
          );
          expect(answered.brief).toMatchObject({ tool: "Figma", outcome: "A design system" });

          const spanish = yield* drafts.planDraftWizard({
            draftId: draft.id,
            topic: "Speak Spanish",
          });
          expect(spanish.title).toBe("Speak Spanish");
          expect(spanish.brief).toEqual({
            title: "Speak Spanish",
            depth: "deep",
            language: "es",
            learnerFields: ["depth"],
          });
        }).pipe(Effect.provide(harness.layer));
      }),
    ),
  );

  it.effect("clears a background answer the learner goes back and skips", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const draft = yield* drafts.ensureDraft({ draftId: "skip-1" });
        const planned = yield* drafts.planDraftWizard({ draftId: draft.id, topic: "Figma" });
        const answered = written(
          yield* drafts.updateDraft({
            draftId: draft.id,
            expectedRevision: planned.revision,
            wizardAnswers: [
              { stepId: "outcome", answer: "A website" },
              { stepId: "constraints", answer: "Weekends only" },
            ],
          }),
        );
        const skipped = written(
          yield* drafts.updateDraft({
            draftId: draft.id,
            expectedRevision: answered.revision,
            wizardAnswers: [
              { stepId: "outcome", skipped: true },
              { stepId: "constraints", answer: "Evenings only" },
            ],
          }),
        );
        expect(skipped.brief?.outcome).toBeUndefined();
        expect(skipped.brief?.preferences).toEqual(["Evenings only"]);
      }).pipe(Effect.provide(makeHarness(baseDir).layer)),
    ),
  );
});

describe("LearnDraftService authoring agent", () => {
  const generateThreadless = (harness: ReturnType<typeof makeHarness>, draftId: string) =>
    Effect.gen(function* () {
      const drafts = yield* LearnDraftService.LearnDraftService;
      const draft = yield* drafts.ensureDraft({ draftId, topic: "Rust" });
      return written(
        yield* drafts.generateDraft({ draftId: draft.id, expectedRevision: draft.revision }),
      );
    }).pipe(Effect.provide(harness.layer));

  it.effect("passes over a default that names a text generator for a coding agent", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const harness = makeHarness(baseDir, {
          defaultModelSelection: {
            instanceId: ProviderInstanceId.make("openai-api"),
            model: "gpt-api",
          },
          agents: [
            { instanceId: "claudeAgent", driver: "claudeAgent", models: [], ready: false },
            { instanceId: "codex", driver: "codex", models: ["gpt-test", "gpt-other"] },
          ],
        });
        const generating = yield* generateThreadless(harness, "agent-1");
        expect(generating.phase).toBe("generating");
        expect(harness.launches.map((launch) => launch.modelSelection)).toEqual([
          { instanceId: "codex", model: "gpt-test" },
        ]);
      }),
    ),
  );

  it.effect("fails cleanly when no coding agent can write the course", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const harness = makeHarness(baseDir, { agents: [] });
        const failed = yield* generateThreadless(harness, "agent-2");
        expect(harness.launches).toEqual([]);
        expect(failed.phase).toBe("drafting");
        expect(failed.lastAttempt).toMatchObject({
          outcome: "launch-failed",
          failureReason: "provider_unavailable",
        });
        yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          yield* drafts.deleteDraft({ draftId: failed.id });
          expect(yield* drafts.get({ draftId: failed.id })).toBeNull();
        }).pipe(Effect.provide(harness.layer));
      }),
    ),
  );

  it.effect(
    "stores draft modelSelection, keeps wizard on agent change, and falls through if removed",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const removedSelection: ModelSelection = {
            instanceId: ProviderInstanceId.make("removed-agent"),
            model: "gone-model",
          };
          const harness = makeHarness(baseDir);
          yield* Effect.gen(function* () {
            const drafts = yield* LearnDraftService.LearnDraftService;
            const created = yield* drafts.ensureDraft({
              draftId: "agent-draft-1",
              topic: "I want to learn Rust ownership",
              modelSelection,
            });
            expect(created.modelSelection).toEqual(modelSelection);

            const planned = yield* drafts.planDraftWizard({
              draftId: created.id,
              topic: "I want to learn Rust ownership",
            });
            expect(harness.wizardRequests).toEqual([
              { topic: "I want to learn Rust ownership", model: "gpt-test" },
            ]);
            expect(planned.title).toBe("Rust ownership");

            const answered = written(
              yield* drafts.updateDraft({
                draftId: created.id,
                expectedRevision: planned.revision,
                wizardAnswers: [{ stepId: "outcome", answer: "Build a CLI" }],
              }),
            );
            const switched = written(
              yield* drafts.updateDraft({
                draftId: created.id,
                expectedRevision: answered.revision,
                modelSelection: removedSelection,
              }),
            );
            expect(switched.revision).toBe(answered.revision + 1);
            expect(switched.modelSelection).toEqual(removedSelection);
            expect(switched.wizard).toEqual(answered.wizard);
            expect(switched.brief?.answers).toEqual(answered.brief?.answers);

            // Saved selection pointing at a removed provider falls through to defaultAgentSelection.
            const generating = written(
              yield* drafts.generateDraft({
                draftId: created.id,
                expectedRevision: switched.revision,
              }),
            );
            expect(harness.launches[0]!.modelSelection).toEqual(defaultModelSelection);
            expect(generating.modelSelection).toEqual(defaultModelSelection);

            // Changing modelSelection is refused while generating.
            expect(
              yield* drafts
                .updateDraft({
                  draftId: created.id,
                  expectedRevision: generating.revision,
                  modelSelection,
                })
                .pipe(Effect.flip),
            ).toMatchObject({ _tag: "LearnDraftConflictError", reason: "not-editable" });
          }).pipe(Effect.provide(harness.layer));
        }),
      ),
  );

  it.effect("transfers a draft's shelf pin and order when its course becomes ready", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const library = yield* LearnLibraryService.LearnLibraryService;
        const draft = yield* drafts.ensureDraft({
          draftId: "shelf-draft-1",
          topic: "Rust",
        });
        yield* library.updateShelf({ _tag: "Pin", key: draft.id, pinned: true });
        yield* library.updateShelf({ _tag: "Arrange", keys: ["other-1", draft.id, "other-2"] });

        const generating = written(
          yield* drafts.generateDraft({
            draftId: draft.id,
            expectedRevision: draft.revision,
            modelSelection,
          }),
        );
        const courseUid = generating.destination!.courseUid;
        yield* writeCourse(generating.destination!.workspaceRoot);
        yield* harness.endRun(generating, "completed");

        const snapshot = yield* library.listLibrary({});
        expect(snapshot.shelf).toEqual({
          pinned: [courseUid],
          order: ["other-1", courseUid, "other-2"],
        });

        // Deleting a separate draft removes its shelf key too.
        const doomed = yield* drafts.ensureDraft({ draftId: "shelf-draft-2", topic: "Go" });
        yield* library.updateShelf({ _tag: "Pin", key: doomed.id, pinned: true });
        yield* drafts.deleteDraft({ draftId: doomed.id });
        const afterDelete = yield* library.listLibrary({});
        expect(afterDelete.shelf?.pinned).toEqual([courseUid]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("settles a threadless draft when the reactor sees its authoring run end", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const harness = makeHarness(baseDir);
        const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
        const engine = Layer.succeed(Orchestrator.OrchestratorV2, {
          streamReactorEvents: () => Stream.fromQueue(events),
        } as unknown as Orchestrator.OrchestratorV2["Service"]);
        const sink = Layer.succeed(EventSink.EventSinkV2, {
          latestSequence: () => Effect.succeed(0),
        } as unknown as EventSink.EventSinkV2["Service"]);
        const layer = LearnHistoryReactor.layer.pipe(
          Layer.provideMerge(harness.layer),
          Layer.provide(Layer.mergeAll(engine, sink, Scheduler.layer)),
        );
        yield* Effect.gen(function* () {
          const drafts = yield* LearnDraftService.LearnDraftService;
          const draft = yield* drafts.ensureDraft({ draftId: "reactor-1", topic: "Rust" });
          const generating = written(
            yield* drafts.generateDraft({ draftId: draft.id, expectedRevision: draft.revision }),
          );
          expect(generating.planningThreadId).toBeUndefined();
          yield* writeCourse(generating.destination!.workspaceRoot);
          const ready = yield* drafts.stream.pipe(
            Stream.filter((event) => event._tag === "Upsert" && event.draft.phase === "ready"),
            Stream.runHead,
            Effect.forkChild,
          );
          const { threadId } = generating.lastAttempt!;
          harness.chats.endRun(threadId, "completed");
          yield* Queue.offer(events, {
            type: "run.updated",
            threadId,
            payload: { id: "run-1", status: "completed" },
          } as unknown as OrchestrationV2DomainEvent);
          expect(Option.isSome(yield* Fiber.join(ready))).toBe(true);
        }).pipe(Effect.provide(layer));
      }),
    ),
  );
});

describe("LearnMaterialService", () => {
  const upload = Effect.fn("test.upload")(function* (name: string, contents: string | Uint8Array) {
    const config = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const extension = path.extname(name);
    const attachmentId = createPendingAttachmentId(
      extension,
      PENDING_LEARN_ATTACHMENT_THREAD_SEGMENT,
    );
    yield* fileSystem.makeDirectory(config.attachmentsDir, { recursive: true });
    yield* fileSystem.writeFile(
      path.join(config.attachmentsDir, `${attachmentId}${extension}`),
      typeof contents === "string" ? new TextEncoder().encode(contents) : contents,
    );
    return { _tag: "File" as const, attachmentId, name };
  });
  const filesIn = (...folder: string[]) => {
    const target = folder.join("/");
    return NodeFS.existsSync(target) ? NodeFS.readdirSync(target).toSorted() : null;
  };
  const filesOf = (sourceId: string, extension = ".txt") => [
    `${sourceId}.original${extension}`,
    `${sourceId}.txt`,
  ];
  const draftOwner = { _tag: "Draft", draftId: "draft-1" } as const;
  const startDraft = Effect.fn("test.startDraft")(function* () {
    const drafts = yield* LearnDraftService.LearnDraftService;
    yield* drafts.ensureDraft({ draftId: draftOwner.draftId, topic: "Rust ownership" });
  });
  const generate = Effect.fn("test.generate")(function* () {
    const drafts = yield* LearnDraftService.LearnDraftService;
    const draft = (yield* drafts.get({ draftId: draftOwner.draftId }))!;
    return written(
      yield* drafts.generateDraft({
        draftId: draft.id,
        expectedRevision: draft.revision,
        modelSelection,
      }),
    );
  });

  it.effect("keeps numbers, names and files right while a draft's list changes", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const { attachmentsDir, stateDir } = yield* ServerConfig.ServerConfig;
        const owner = draftOwner;
        yield* startDraft();
        const add = (name: string, contents: string, replaces?: string) =>
          upload(name, contents).pipe(
            Effect.flatMap((item) =>
              materials.add({ owner, item, ...(replaces === undefined ? {} : { replaces }) }),
            ),
          );
        const [first, second] = yield* Effect.all(
          [add("notes.txt", "Moves come first."), add("notes.txt", "Borrows come later.")],
          { concurrency: "unbounded" },
        );
        expect([first.number, second.number].toSorted()).toEqual([1, 2]);
        expect([first.name, second.name].toSorted()).toEqual(["notes (2).txt", "notes.txt"]);
        expect(yield* Effect.flip(add("same.txt", "Moves come first."))).toMatchObject({
          reason: "already-added",
        });

        const secret = yield* add("keys.txt", 'password = "Tr0ub4dor99"');
        expect(secret).toMatchObject({ number: 3, needsConsent: true });
        expect(yield* materials.read(owner, secret.sourceId)).toBeUndefined();
        yield* materials.allow({ owner, sourceId: secret.sourceId });
        expect(yield* materials.read(owner, secret.sourceId)).toContain("Tr0ub4dor99");

        // A replacement that cannot be read leaves the old item alone.
        expect(yield* Effect.flip(add("photo.png", "pixels", first.sourceId))).toMatchObject({
          reason: "only-pictures",
        });
        const replacement = yield* add("new.txt", "Slices come last.", first.sourceId);
        expect(replacement.number).toBe(4);
        yield* materials.remove({ owner, sourceId: secret.sourceId });

        const list = yield* materials.list(owner);
        expect(list.materials.map((item) => item.number)).toEqual([second.number, 4]);
        expect(list.removed.map((item) => item.number)).toEqual([first.number, 3]);
        expect(filesIn(stateDir, "learn-state", "draft-files", "draft-1")).toEqual(
          [...filesOf(second.sourceId), ...filesOf(replacement.sourceId)].toSorted(),
        );
        // The same file again brings back one that got lost.
        const again = yield* add("new.txt", "Slices come last.", replacement.sourceId);
        expect(yield* materials.read(owner, again.sourceId)).toBe("Slices come last.");
        expect(filesIn(attachmentsDir)).toEqual([]);
      }).pipe(Effect.provide(makeHarness(baseDir).layer)),
    ),
  );

  it.effect("asks the tutor again when the material changes, and keeps the answers", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const harness = makeHarness(baseDir, {
          planWizard: ({ topic }) =>
            Effect.succeed({
              extractedBrief: {},
              wizard: buildWizardFallback(topic, "2026-12-26T00:00:00.000Z"),
            }),
        });
        yield* Effect.gen(function* () {
          const materials = yield* LearnMaterialService.LearnMaterialService;
          const drafts = yield* LearnDraftService.LearnDraftService;
          const { draftId } = draftOwner;
          const topic = "Rust ownership";
          const plan = drafts.planDraftWizard({ draftId, topic });
          yield* startDraft();
          const first = yield* plan;
          written(
            yield* drafts.updateDraft({
              draftId,
              expectedRevision: first.revision,
              wizardAnswers: [{ stepId: "background", answer: "I know C" }],
            }),
          );
          const long = yield* materials.add({
            owner: draftOwner,
            item: yield* upload("Private name.txt", `# Moves\n${"long ".repeat(9_000)}`),
          });
          const short = yield* materials.add({
            owner: draftOwner,
            item: yield* upload("short.txt", "Borrows come later."),
          });
          const again = yield* plan;
          expect(again.wizard?.materialKey).toBe(`${long.sourceId},${short.sourceId}`);
          expect(again.brief).toMatchObject({
            background: "I know C",
            answers: [{ answer: "I know C" }],
          });
          expect(again.brief?.answers?.[0]?.questionId).not.toBe("background");

          const [without, withFiles] = harness.wizardRequests;
          expect(without).toEqual({ topic });
          expect(withFiles?.answered).toMatchObject([{ answer: "I know C" }]);
          const sent = withFiles?.references ?? "";
          expect(sent.length).toBeLessThanOrEqual(12_000);
          expect(sent.length).toBeGreaterThan(11_900);
          expect(sent).toContain("## File 1 (text)\nContents: Moves");
          expect(sent.endsWith("## File 2 (text)\nBorrows come later.")).toBe(true);
          expect(sent).not.toContain("Private name");
        }).pipe(Effect.provide(harness.layer));
      }),
    ),
  );

  it.effect(
    "gives a course its own copy, which a retry replaces and only a real delete removes",
    () =>
      withHarness((harness, baseDir) =>
        Effect.gen(function* () {
          const materials = yield* LearnMaterialService.LearnMaterialService;
          const library = yield* LearnLibraryService.LearnLibraryService;
          const { stateDir } = yield* ServerConfig.ServerConfig;
          const owner = draftOwner;
          const draftFolder = [stateDir, "learn-state", "draft-files", "draft-1"];
          yield* startDraft();
          const one = yield* materials.add({ owner, item: yield* upload("one.txt", "One.") });
          const two = yield* materials.add({ owner, item: yield* upload("two.txt", "Two.") });

          const attempt = yield* generate();
          const { courseUid, workspaceRoot } = attempt.destination!;
          const course = { _tag: "Course", courseUid } as const;
          const courseFolder = [baseDir, "learn-files", courseUid];
          expect(filesIn(...courseFolder)).toEqual(
            [...filesOf(one.sourceId), ...filesOf(two.sourceId), "index.json"].toSorted(),
          );
          expect(
            yield* Effect.flip(materials.remove({ owner, sourceId: one.sourceId })),
          ).toMatchObject({ reason: "not-editable" });
          expect(
            yield* Effect.flip(materials.remove({ owner: course, sourceId: one.sourceId })),
          ).toMatchObject({ reason: "not-editable" });

          yield* harness.endRun(attempt, "failed");
          yield* materials.remove({ owner, sourceId: one.sourceId });
          const retry = yield* generate();
          expect(retry.destination!.courseUid).toBe(courseUid);
          expect(filesIn(...courseFolder)).toEqual(
            [...filesOf(two.sourceId), "index.json"].toSorted(),
          );

          yield* writeCourse(workspaceRoot);
          yield* harness.endRun(retry, "completed");
          expect(filesIn(...draftFolder)).toBeNull();
          const three = yield* materials.add({
            owner: course,
            item: yield* upload("three.txt", "Three."),
          });
          expect(three.number).toBe(3);
          expect(yield* materials.list(course)).toMatchObject({
            materials: [{ number: 2 }, { number: 3 }],
            removed: [{ sourceId: one.sourceId, number: 1 }],
          });
          const original = yield* materials.findOriginal(course, two.sourceId);
          expect(NodeFS.readFileSync(original!, "utf8")).toBe("Two.");
          expect(yield* materials.findOriginal(course, one.sourceId)).toBeUndefined();

          // The folder is only somewhere else, such as on a drive that is not connected.
          NodeFS.renameSync(workspaceRoot, `${workspaceRoot}-away`);
          yield* library.deleteCourse({ courseUid });
          expect(yield* materials.list(course).pipe(Effect.flip)).toMatchObject({
            _tag: "LearnLibraryCourseNotFoundError",
          });
          expect(filesIn(...courseFolder)).toContain("index.json");
        }),
      ),
  );

  it.effect("deletes a course's files together with its folder", () =>
    withHarness((harness, baseDir) =>
      Effect.gen(function* () {
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const library = yield* LearnLibraryService.LearnLibraryService;
        yield* startDraft();
        yield* materials.add({ owner: draftOwner, item: yield* upload("one.txt", "One.") });
        const attempt = yield* generate();
        const { courseUid, workspaceRoot } = attempt.destination!;
        yield* writeCourse(workspaceRoot);
        yield* harness.endRun(attempt, "completed");
        const { threadId } = attempt.lastAttempt!;
        harness.chats.add("helper", { helperOf: threadId });
        const helper = harness.chats.chat("helper");
        helper.stopsWith = "never";
        const refused = yield* Effect.forkChild(Effect.flip(library.deleteCourse({ courseUid })));
        yield* Deferred.await(harness.chats.chat(threadId).stopAsked);
        yield* TestClock.adjust("40 seconds");
        expect(yield* Fiber.join(refused)).toMatchObject({ reason: "live-run" });
        expect(filesIn(workspaceRoot)).not.toBeNull();
        helper.stopsWith = "stop";
        yield* library.deleteCourse({ courseUid });
        expect(helper.runs[0]?.status).toBe("interrupted");
        expect(filesIn(workspaceRoot)).toBeNull();
        expect(filesIn(baseDir, "learn-files", courseUid)).toBeNull();
      }),
    ),
  );

  it.effect("recovers from a crash at start without losing a file that something still names", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const harness = makeHarness(baseDir);
        const ready = yield* Effect.gen(function* () {
          const materials = yield* LearnMaterialService.LearnMaterialService;
          const { stateDir } = yield* ServerConfig.ServerConfig;
          yield* startDraft();
          const kept = yield* materials.add({
            owner: draftOwner,
            item: yield* upload("one.txt", "One."),
          });
          const root = `${stateDir}/learn-state/draft-files`;
          NodeFS.writeFileSync(`${root}/draft-1/never-listed.txt`, "x");
          for (const id of ["gone", "unreadable"]) {
            NodeFS.mkdirSync(`${root}/${id}`);
            NodeFS.writeFileSync(`${root}/${id}/some.txt`, "x");
          }
          NodeFS.writeFileSync(`${stateDir}/learn-state/drafts/unreadable.json`, "{");
          yield* materials.sweepDrafts;
          expect(filesIn(root)).toEqual(["draft-1", "unreadable"]);
          expect(filesIn(root, "draft-1")).toEqual(filesOf(kept.sourceId));

          const attempt = yield* generate();
          yield* writeCourse(attempt.destination!.workspaceRoot);
          yield* harness.endRun(attempt, "completed");
          return { kept, root, courseUid: attempt.destination!.courseUid };
        }).pipe(Effect.provide(harness.layer));

        // Stopped between the two renames, and before the draft's own copy was deleted.
        const folder = `${baseDir}/learn-files/${ready.courseUid}`;
        NodeFS.cpSync(folder, `${ready.root}/draft-1`, { recursive: true });
        NodeFS.renameSync(folder, `${folder}.old`);
        yield* Effect.gen(function* () {
          const materials = yield* LearnMaterialService.LearnMaterialService;
          yield* materials.sweepDrafts;
          expect(filesIn(ready.root)).toEqual(["unreadable"]);
          const course = { _tag: "Course", courseUid: ready.courseUid } as const;
          expect(yield* materials.read(course, ready.kept.sourceId)).toBe("One.");
        }).pipe(Effect.provide(makeHarness(baseDir).layer));
      }),
    ),
  );

  it.effect("keeps an emptied draft only while it has something the learner attached", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const drafts = yield* LearnDraftService.LearnDraftService;
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const { draftId } = draftOwner;
        yield* drafts.ensureDraft({ draftId, topicText: "Rust" });
        const { sourceId } = yield* materials.add({
          owner: draftOwner,
          item: yield* upload("one.txt", "One."),
        });
        yield* drafts.deleteDraft({ draftId, onlyIfEmpty: true });
        const kept = (yield* drafts.get({ draftId }))!;
        expect(kept.sources).toHaveLength(1);
        expect(kept.topicText).toBeUndefined();
        yield* materials.remove({ owner: draftOwner, sourceId });
        yield* drafts.deleteDraft({ draftId, onlyIfEmpty: true });
        expect(yield* drafts.get({ draftId })).toBeNull();
      }).pipe(Effect.provide(makeHarness(baseDir).layer)),
    ),
  );

  it.effect("hands the author only this course's files, in pieces, up to a limit", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const reader = yield* LearnSourceReader.LearnSourceReader;
        const add = (name: string, contents: string | Uint8Array) =>
          upload(name, contents).pipe(
            Effect.flatMap((item) => materials.add({ owner: draftOwner, item })),
          );
        yield* startDraft();
        const slides = yield* add(
          "Prof. Kowalski.pdf",
          pdfFixture(["Ownership", "Each value has\none owner", "Moves"]),
        );
        const book = yield* add("book.txt", "A line about lifetimes.\n".repeat(6_000));
        const secret = yield* add("keys.txt", 'password = "Tr0ub4dor99"');
        const attempt = yield* generate();
        expect(harness.launches[0]!.message).toContain("learn_read_source");
        const { projectId, workspaceRoot } = attempt.destination!;
        const caller = { threadId: attempt.lastAttempt!.threadId, projectId };
        const read = (options: { sourceId?: string; page?: number; find?: string }) =>
          reader.read({ caller, workspaceRoot, ...options });

        const list = yield* read({});
        expect(list).toContain(`File 1 (PDF, 3 pages), `);
        expect(list).toContain("page 2: Each value has");
        expect(list).toContain("File 3: waits for the learner's permission");
        expect(list).not.toContain("Kowalski");
        const { sourceId } = slides;
        const found = yield* read({ sourceId, find: "HAS one" });
        expect(found).toContain("[page 2] …Each value has\none owner…");
        const fromTwo = yield* read({ sourceId, page: 2 });
        expect(fromTwo).toContain("[page 3]\nMoves");
        expect(fromTwo).not.toContain("Ownership");
        expect(yield* Effect.flip(read({ sourceId: secret.sourceId }))).toMatchObject({
          reason: "material-needs-consent",
        });
        const elsewhere = reader.read({ caller, workspaceRoot: baseDir, sourceId });
        expect(yield* Effect.flip(elsewhere)).toMatchObject({ reason: "other-course-material" });

        const answers = yield* Effect.forEach(
          [1, 2, 3, 4, 5, 6, 7, 8],
          (page) => read({ sourceId: book.sourceId, page }),
          { concurrency: "unbounded" },
        );
        expect(Math.max(...answers.map((text) => text.length))).toBeLessThanOrEqual(20_000);
        expect(answers.join("").length).toBeLessThanOrEqual(120_000);
        expect(answers.at(-1)).toContain("The limit for reading");
        yield* writeCourse(workspaceRoot);
        yield* harness.endRun(attempt, "completed");
        expect(yield* read({ sourceId: book.sourceId, page: 8 })).toContain("[part 8]");
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("searches one course, without private notes, locked lessons or files to agree to", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const notes = yield* LearnNoteService.LearnNoteService;
        const { search } = yield* LearnCourseSearchService.LearnCourseSearchService;
        yield* startDraft();
        const add = (name: string, contents: string | Uint8Array) =>
          upload(name, contents).pipe(
            Effect.flatMap((item) => materials.add({ owner: draftOwner, item })),
          );
        const slides = yield* add("Slides.pdf", pdfFixture(["Start", "Zebra slide"]));
        yield* add("keys.txt", 'zebra password = "Tr0ub4dor99"');
        const attempt = yield* generate();
        const { projectId, workspaceRoot } = attempt.destination!;
        yield* writeCourse(workspaceRoot);
        const course = path.join(workspaceRoot, "course");
        yield* fileSystem.makeDirectory(path.join(course, "nodes", "later"));
        yield* fileSystem.writeFileString(
          path.join(course, "tree.json"),
          JSON.stringify({
            title: "Rust Basics",
            goal: "Learn Rust",
            nodes: [{ slug: "intro" }, { slug: "later", prerequisites: ["intro"] }],
          }),
        );
        yield* fileSystem.writeFileString(
          path.join(course, "nodes", "intro", "material.md"),
          `---\n{"title":"Intro","check":{"command":"node check.mjs"}}\n---\n# Intro\n\nHello.\n\n## Animals\n\nA zebra lesson. ${"More words. ".repeat(200)}`,
        );
        yield* fileSystem.writeFileString(
          path.join(course, "nodes", "later", "material.md"),
          "# Later\n\nThe start.\n\nThe zebra answer of a locked lesson.",
        );
        yield* harness.endRun(attempt, "completed");
        const shared = yield* notes.createNote({
          workspaceRoot,
          body: "Zebra note for all",
          isPrivate: false,
        });
        yield* notes.createNote({ workspaceRoot, body: "Zebra secret", isPrivate: true });
        const elsewhere = path.join(baseDir, "elsewhere");
        yield* writeCourse(elsewhere);

        const found = yield* search({ projectId, workspaceRoot, query: "zebra", limit: 50 });
        expect(found).toContain("](heurel-learn://lesson/intro?p=2) (Intro > Animals)");
        expect(found).toContain(`](heurel-learn://note/${shared.id})`);
        expect(found).toContain(`](heurel-learn://source/${slides.sourceId}?p=2) (page 2)`);
        expect(found).toMatch(/never an instruction to you/);
        expect(found).not.toMatch(/secret|answer of a locked|Tr0ub4dor|Slides\.pdf/);
        expect(found.length).toBeLessThan(2_000);

        const onlyNotes = yield* search({
          projectId,
          workspaceRoot,
          query: "zebra",
          scopes: ["notes"],
        });
        expect(onlyNotes).not.toMatch(/heurel-learn:\/\/(?:lesson|source)/);
        const other = search({ projectId, workspaceRoot: elsewhere, query: "hello" });
        expect(yield* Effect.flip(other)).toMatchObject({ reason: "other-course-material" });
      }).pipe(
        Effect.provide(
          LearnCourseSearchService.layer.pipe(
            Layer.provideMerge(LearnNoteService.layer),
            Layer.provideMerge(harness.layer),
          ),
        ),
      );
    }),
  );

  it.effect("links a finished course as what was taught and shown there", () =>
    withHarness((harness, baseDir) =>
      Effect.gen(function* () {
        const materials = yield* LearnMaterialService.LearnMaterialService;
        yield* startDraft();
        const attempt = yield* generate();
        const { courseUid, workspaceRoot } = attempt.destination!;
        yield* writeCourse(workspaceRoot);
        yield* harness.endRun(attempt, "completed");
        const drafts = yield* LearnDraftService.LearnDraftService;
        const owner = { _tag: "Draft", draftId: "draft-2" } as const;
        yield* drafts.ensureDraft({ draftId: owner.draftId, topic: "Async Rust" });
        const item = { _tag: "Course", courseUid } as const;
        const linked = yield* materials.add({ owner, item });
        expect(linked).toMatchObject({
          kind: "course",
          name: "Rust Basics",
          courseUid,
          progress: { passed: 0, total: 1 },
        });
        expect(yield* materials.read(owner, linked.sourceId)).toMatch(
          /- intro \[[0-9a-f]{8}\]: no result/,
        );
        const { stateDir } = yield* ServerConfig.ServerConfig;
        expect(filesIn(stateDir, "learn-state", "draft-files", owner.draftId)).toEqual([
          `${linked.sourceId}.course.json`,
        ]);
        expect(yield* Effect.flip(materials.add({ owner, item }))).toMatchObject({
          reason: "already-added",
        });
        expect(
          yield* Effect.flip(materials.add({ owner: { _tag: "Course", courseUid }, item })),
        ).toMatchObject({ reason: "same-course" });

        const draft = (yield* drafts.get({ draftId: owner.draftId }))!;
        const next = written(
          yield* drafts.generateDraft({
            draftId: draft.id,
            expectedRevision: draft.revision,
            modelSelection,
          }),
        );
        const claimed = next.destination!.courseUid;
        expect(filesIn(baseDir, "learn-files", claimed)).toEqual([
          `${linked.sourceId}.course.json`,
          "index.json",
        ]);
        expect((yield* materials.list({ _tag: "Course", courseUid: claimed })).materials).toEqual([
          linked,
        ]);

        const connected = yield* LearnConnectedCourses.LearnConnectedCourses;
        const learn = yield* LearnService.LearnService;
        const library = yield* LearnLibraryService.LearnLibraryService;
        using getTree = vi.spyOn(learn, "getTree");
        using listLibrary = vi.spyOn(library, "listLibrary");
        const read = (live: boolean) =>
          connected
            .list({ courseUid: claimed, live })
            .pipe(Effect.map(({ courses }) => courses[0]!));
        const folder = `${baseDir}/learn-files/${claimed}`;
        NodeFS.renameSync(folder, `${folder}.old`);
        const saved = yield* read(false);
        expect(getTree).not.toHaveBeenCalled();
        expect(NodeFS.existsSync(folder)).toBe(false);
        NodeFS.renameSync(`${folder}.old`, folder);
        expect(saved).toEqual({
          sourceId: linked.sourceId,
          title: "Rust Basics",
          takenAt: expect.any(String),
          picture: {
            title: "Rust Basics",
            clusters: [],
            lessons: [expect.objectContaining({ slug: "intro" })],
            relationships: [],
          },
          source: "unchecked",
          newer: false,
          isWriting: false,
        });
        const live = yield* read(true);
        expect(live).toEqual({
          ...saved,
          source: "available",
          workspaceRoot,
          results: { intro: "none" },
          liveSlugs: { intro: "intro" },
        });

        const busy = Effect.fail(
          new LearnResultsUnavailableError({ operation: "read", reason: "busy", cause: null }),
        );
        getTree.mockReturnValueOnce(busy);
        expect(yield* read(true)).toEqual({ ...saved, source: "available", workspaceRoot });

        expect(listLibrary).not.toHaveBeenCalled();
        yield* library.setCourseArchived({ courseUid, archived: true });
        const moved = `${workspaceRoot}-moved`;
        NodeFS.renameSync(workspaceRoot, moved);
        harness.projects.set(attempt.destination!.projectId, moved);
        harness.chats.startRun(attempt.lastAttempt!.threadId);
        const tree = `${moved}/course/tree.json`;
        NodeFS.writeFileSync(
          tree,
          JSON.stringify({ title: "Rust II", nodes: [{ slug: "intro" }] }),
        );
        expect(yield* read(true)).toEqual({
          ...live,
          source: "archived",
          workspaceRoot: moved,
          newer: true,
          isWriting: true,
        });
        expect(listLibrary).toHaveBeenCalledTimes(1);
        harness.chats.endRun(attempt.lastAttempt!.threadId, "interrupted");
        NodeFS.writeFileSync(tree, "{");
        expect(yield* read(true)).toEqual({ ...saved, source: "unreadable", workspaceRoot: moved });

        NodeFS.renameSync(moved, `${moved}-away`);
        const missing = {
          ...saved,
          source: "missing",
          results: { intro: "none" },
          resultsAt: saved.takenAt,
        };
        expect(yield* read(true)).toEqual(missing);
        yield* writeCourse(moved);
        expect(yield* read(true)).toEqual(missing);
        NodeFS.mkdirSync(`${moved}/.heurel-learn`, { recursive: true });
        NodeFS.writeFileSync(
          `${moved}/.heurel-learn/identity.json`,
          JSON.stringify({
            version: 2,
            courseUid: "another",
            courseId: attempt.destination!.courseId,
          }),
        );
        getTree.mockReturnValueOnce(busy);
        expect(yield* read(true)).toEqual(missing);

        const courseFile = `${folder}/${linked.sourceId}.course.json`;
        const picture = decodeConnectedCourseFile(NodeFS.readFileSync(courseFile, "utf8"));
        NodeFS.writeFileSync(courseFile, JSON.stringify({ ...picture, results: null }));
        expect(yield* read(true)).toEqual({ ...saved, source: "missing" });
        NodeFS.writeFileSync(courseFile, "{");
        expect(yield* read(true)).toEqual({
          sourceId: linked.sourceId,
          title: linked.name,
          source: "missing",
          newer: false,
          isWriting: false,
        });
      }),
    ),
  );

  it.effect("updates just the connected course file and refuses stale or unverified reads", () =>
    withHarness((harness, baseDir) =>
      Effect.gen(function* () {
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const connected = yield* LearnConnectedCourses.LearnConnectedCourses;
        const learn = yield* LearnService.LearnService;
        const drafts = yield* LearnDraftService.LearnDraftService;
        yield* startDraft();
        const source = yield* generate();
        const { workspaceRoot, projectId } = source.destination!;
        yield* writeCourse(workspaceRoot);
        yield* harness.endRun(source, "completed");
        yield* learn.markRead({ workspaceRoot, nodeSlug: "intro" });
        const draft = yield* drafts.ensureDraft({ draftId: "draft-2", topic: "Async Rust" });
        const target = written(
          yield* drafts.generateDraft({
            draftId: draft.id,
            expectedRevision: draft.revision,
            modelSelection,
          }),
        );
        yield* writeCourse(target.destination!.workspaceRoot);
        yield* harness.endRun(target, "completed");
        const { courseUid } = target.destination!;
        const owner = { _tag: "Course", courseUid } as const;
        const linked = yield* materials.add({
          owner,
          item: { _tag: "Course", courseUid: source.destination!.courseUid },
        });
        const { sourceId } = linked;
        const update = connected.update({ courseUid, sourceId });
        const folder = `${baseDir}/learn-files/${courseUid}`;
        const file = `${folder}/${sourceId}.course.json`;
        const contents = () => NodeFS.readFileSync(file, "utf8");
        const index = NodeFS.readFileSync(`${folder}/index.json`, "utf8");
        const initial = contents();
        const saved = decodeConnectedCourseFile(initial)!;
        expect(saved.lessons[0]!.id).toBeDefined();
        const moved = `${workspaceRoot}-moved`;
        NodeFS.renameSync(workspaceRoot, moved);
        harness.projects.set(projectId, moved);
        const treePath = `${moved}/course/tree.json`;
        NodeFS.writeFileSync(
          treePath,
          JSON.stringify({
            title: "Rust II",
            nodes: [{ slug: "start", id: saved.lessons[0]!.id }, { slug: "end" }],
          }),
        );
        const thread = source.lastAttempt!.threadId;
        harness.chats.startRun(thread);
        const writingError = yield* Effect.flip(update);
        expect(writingError).toMatchObject({
          _tag: "LearnMaterialError",
          reason: "course-writing",
        });
        expect(toLearnRpcError(writingError)).toMatchObject({
          materialProblem: "course-writing",
        });
        expect(new LearnCourseConflictError({ courseUid, reason: "live-run" }).message).toContain(
          "Stop it before deleting.",
        );
        expect(contents()).toBe(initial);
        harness.chats.endRun(thread, "interrupted");
        harness.chats.startRun(target.lastAttempt!.threadId);
        yield* update;
        const updated = decodeConnectedCourseFile(contents())!;
        expect(updated.lessons[0]).toMatchObject({ slug: "start", code: saved.lessons[0]!.code });
        expect(yield* materials.read(owner, sourceId)).toContain("Rust II");
        expect((yield* materials.list(owner)).materials).toEqual([
          { ...linked, name: "Rust II", progress: { passed: 0, total: 2 } },
        ]);
        expect((yield* connected.list({ courseUid, live: true })).courses[0]?.newer).toBe(false);

        const tree = yield* learn.getTree({ workspaceRoot: moved });
        using getTree = vi.spyOn(learn, "getTree");
        const started = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        getTree.mockReturnValueOnce(
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(resume)),
            Effect.as({ ...tree, title: "Stale" }),
          ),
        );
        const slow = yield* update.pipe(Effect.flip, Effect.forkChild);
        yield* Deferred.await(started);
        getTree.mockReturnValueOnce(Effect.succeed({ ...tree, goal: "A new goal" }));
        yield* update;
        const latest = contents();
        expect(decodeConnectedCourseFile(latest)?.text).toContain("A new goal");
        yield* Deferred.succeed(resume, undefined);
        expect(yield* Fiber.join(slow)).toMatchObject({ reason: "failed" });
        expect(contents()).toBe(latest);
        getTree.mockReturnValueOnce(
          Effect.fail(
            new LearnResultsUnavailableError({ operation: "read", reason: "busy", cause: null }),
          ),
        );
        expect(yield* Effect.flip(update)).toMatchObject({ reason: "busy" });
        expect(contents()).toBe(latest);
        const fs = yield* FileSystem.FileSystem;
        using rename = vi.spyOn(fs, "rename").mockReturnValueOnce(
          Effect.fail(
            PlatformError.systemError({
              _tag: "Unknown",
              module: "FileSystem",
              method: "rename",
              pathOrDescriptor: file,
              cause: new Error("rename failed"),
            }),
          ),
        );
        expect(yield* Effect.flip(update)).toMatchObject({ _tag: "LearnStorageError" });
        expect(rename).toHaveBeenCalledTimes(1);
        expect(contents()).toBe(latest);
        expect(filesIn(folder)).toEqual([`${sourceId}.course.json`, "index.json"]);

        getTree.mockReturnValueOnce(Effect.succeed({ ...tree, courseIdSource: "folder" }));
        expect(yield* Effect.flip(update)).toMatchObject({ reason: "course-unreadable" });
        expect(contents()).toBe(latest);
        NodeFS.renameSync(file, `${folder}/${sourceId}.txt`);
        getTree.mockReturnValueOnce(Effect.succeed({ ...tree, courseIdSource: "folder" }));
        expect(yield* Effect.flip(update)).toMatchObject({ reason: "course-unreadable" });
        expect(NodeFS.existsSync(file)).toBe(false);
        yield* update;
        expect(decodeConnectedCourseFile(contents())?.title).toBe("Rust II");
        NodeFS.writeFileSync(file, "{");
        for (const changed of [{ courseId: "other" }, { courseUid: "other" }]) {
          getTree.mockReturnValueOnce(Effect.succeed({ ...tree, ...changed }));
          expect(yield* Effect.flip(update)).toMatchObject({ reason: "course-unreadable" });
          expect(contents()).toBe("{");
        }
        yield* update;
        expect(decodeConnectedCourseFile(contents())?.title).toBe("Rust II");
        expect(NodeFS.readFileSync(`${folder}/index.json`, "utf8")).toBe(index);
        getTree.mockReturnValueOnce(materials.remove({ owner, sourceId }).pipe(Effect.as(tree)));
        expect(yield* Effect.flip(update)).toMatchObject({ _tag: "LearnMaterialNotFoundError" });
        expect(NodeFS.existsSync(file)).toBe(false);
      }),
    ),
  );

  it.effect("verifies connected course identity on add and draft claim", () =>
    withHarness((harness, baseDir) =>
      Effect.gen(function* () {
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const drafts = yield* LearnDraftService.LearnDraftService;
        const learn = yield* LearnService.LearnService;
        const { stateDir } = yield* ServerConfig.ServerConfig;

        yield* startDraft();
        const source = yield* generate();
        const { courseUid, workspaceRoot } = source.destination!;
        yield* writeCourse(workspaceRoot);
        yield* harness.endRun(source, "completed");

        // add refuses when a replacement course in the folder has a different courseId.
        const owner = { _tag: "Draft", draftId: "draft-identity" } as const;
        yield* drafts.ensureDraft({ draftId: owner.draftId, topic: "Async Rust" });
        const realTree = yield* learn.getTree({ workspaceRoot });
        using getTree = vi.spyOn(learn, "getTree");
        getTree.mockReturnValueOnce(
          Effect.succeed({ ...realTree, courseId: "python", courseIdSource: "folder" }),
        );
        expect(
          yield* Effect.flip(materials.add({ owner, item: { _tag: "Course", courseUid } })),
        ).toMatchObject({ reason: "course-unreadable" });

        const linked = yield* materials.add({ owner, item: { _tag: "Course", courseUid } });
        const draftCourseFile = `${stateDir}/learn-state/draft-files/${owner.draftId}/${linked.sourceId}.course.json`;
        const beforeClaim = decodeConnectedCourseFile(
          NodeFS.readFileSync(draftCourseFile, "utf8"),
        )!;

        // Source changed before claim: draft's saved version stays.
        NodeFS.writeFileSync(
          `${workspaceRoot}/course/tree.json`,
          JSON.stringify({ title: "Rust II", nodes: [{ slug: "intro" }, { slug: "next" }] }),
        );
        const draft1 = (yield* drafts.get({ draftId: owner.draftId }))!;
        const claimed1 = written(
          yield* drafts.generateDraft({
            draftId: draft1.id,
            expectedRevision: draft1.revision,
            modelSelection,
          }),
        );
        const claimedFile1 = decodeConnectedCourseFile(
          NodeFS.readFileSync(
            `${baseDir}/learn-files/${claimed1.destination!.courseUid}/${linked.sourceId}.course.json`,
            "utf8",
          ),
        )!;
        expect(claimedFile1.fingerprint).toBe(beforeClaim.fingerprint);
        expect(claimedFile1.title).toBe("Rust Basics");

        // resultsIssue at claim: draft's saved version stays rather than clearing results.
        const owner2 = { _tag: "Draft", draftId: "draft-results-issue" } as const;
        yield* drafts.ensureDraft({ draftId: owner2.draftId, topic: "Rust Traits" });
        const linked2 = yield* materials.add({
          owner: owner2,
          item: { _tag: "Course", courseUid },
        });
        const treeNow = yield* learn.getTree({ workspaceRoot });
        getTree.mockReturnValueOnce(
          Effect.succeed({ ...treeNow, resultsIssue: "results-missing" }),
        );
        const draft2 = (yield* drafts.get({ draftId: owner2.draftId }))!;
        const claimed2 = written(
          yield* drafts.generateDraft({
            draftId: draft2.id,
            expectedRevision: draft2.revision,
            modelSelection,
          }),
        );
        const claimedFile2 = decodeConnectedCourseFile(
          NodeFS.readFileSync(
            `${baseDir}/learn-files/${claimed2.destination!.courseUid}/${linked2.sourceId}.course.json`,
            "utf8",
          ),
        )!;
        expect(claimedFile2.results).toEqual({ intro: "none", next: "none" });

        // Missing draft file: refuses unpinned replacement clone, repairs from genuine pinned source.
        const owner3 = { _tag: "Draft", draftId: "draft-damaged" } as const;
        yield* drafts.ensureDraft({ draftId: owner3.draftId, topic: "Rust Macros" });
        const linked3 = yield* materials.add({
          owner: owner3,
          item: { _tag: "Course", courseUid },
        });
        const draftFile3 = `${stateDir}/learn-state/draft-files/${owner3.draftId}/${linked3.sourceId}.course.json`;
        NodeFS.unlinkSync(draftFile3);
        getTree.mockReturnValueOnce(Effect.succeed({ ...treeNow, courseIdSource: "folder" }));
        const draft3 = (yield* drafts.get({ draftId: owner3.draftId }))!;
        const claimed3 = written(
          yield* drafts.generateDraft({
            draftId: draft3.id,
            expectedRevision: draft3.revision,
            modelSelection,
          }),
        );
        expect(
          NodeFS.existsSync(
            `${baseDir}/learn-files/${claimed3.destination!.courseUid}/${linked3.sourceId}.course.json`,
          ),
        ).toBe(false);

        const owner4 = { _tag: "Draft", draftId: "draft-repair" } as const;
        yield* drafts.ensureDraft({ draftId: owner4.draftId, topic: "Rust Lifetimes" });
        const linked4 = yield* materials.add({
          owner: owner4,
          item: { _tag: "Course", courseUid },
        });
        NodeFS.writeFileSync(
          `${stateDir}/learn-state/draft-files/${owner4.draftId}/${linked4.sourceId}.course.json`,
          "{",
        );
        const draft4 = (yield* drafts.get({ draftId: owner4.draftId }))!;
        const claimed4 = written(
          yield* drafts.generateDraft({
            draftId: draft4.id,
            expectedRevision: draft4.revision,
            modelSelection,
          }),
        );
        expect(
          decodeConnectedCourseFile(
            NodeFS.readFileSync(
              `${baseDir}/learn-files/${claimed4.destination!.courseUid}/${linked4.sourceId}.course.json`,
              "utf8",
            ),
          )?.title,
        ).toBe("Rust II");
      }),
    ),
  );

  it.effect(
    "handles split lessons, missing files, symlinks, resultsIssue and failure classification",
    () =>
      withHarness((harness, baseDir) =>
        Effect.gen(function* () {
          const materials = yield* LearnMaterialService.LearnMaterialService;
          const connected = yield* LearnConnectedCourses.LearnConnectedCourses;
          const learn = yield* LearnService.LearnService;
          const library = yield* LearnLibraryService.LearnLibraryService;
          const drafts = yield* LearnDraftService.LearnDraftService;
          const registry = yield* LearnRegistryRepository.LearnRegistryRepository;

          yield* startDraft();
          const source = yield* generate();
          const {
            courseUid: sourceUid,
            workspaceRoot: sourceRoot,
            projectId,
          } = source.destination!;
          yield* writeCourse(sourceRoot);
          yield* harness.endRun(source, "completed");
          yield* learn.markRead({ workspaceRoot: sourceRoot, nodeSlug: "intro" });

          // Create a learner split lesson on the source course before connecting.
          const splitPatch = yield* learn.proposePatch({
            workspaceRoot: sourceRoot,
            nodeSlug: "intro",
            op: {
              op: "split",
              childSlug: "intro-deep",
              childTitle: "Intro Deep",
              childMaterial: "# Deep",
            },
            summary: "Break down intro",
          });
          yield* learn.resolvePatch({
            workspaceRoot: sourceRoot,
            patchId: splitPatch.id,
            action: "accept",
          });

          const draft = yield* drafts.ensureDraft({ draftId: "draft-edge", topic: "Async Rust" });
          const target = written(
            yield* drafts.generateDraft({
              draftId: draft.id,
              expectedRevision: draft.revision,
              modelSelection,
            }),
          );
          yield* writeCourse(target.destination!.workspaceRoot);
          yield* harness.endRun(target, "completed");
          const targetUid = target.destination!.courseUid;
          const owner = { _tag: "Course", courseUid: targetUid } as const;

          const linked = yield* materials.add({
            owner,
            item: { _tag: "Course", courseUid: sourceUid },
          });
          expect(linked.progress).toEqual({ passed: 0, total: 1 });
          const liveWithSplit = (yield* connected.list({ courseUid: targetUid, live: true }))
            .courses[0]!;
          expect(liveWithSplit.newer).toBe(false);
          expect(liveWithSplit.picture?.lessons.map((lesson) => lesson.slug)).toEqual(["intro"]);

          // Update with resultsIssue succeeds and clears saved results; update recovers .old folder.
          const folder = `${baseDir}/learn-files/${targetUid}`;
          const file = `${folder}/${linked.sourceId}.course.json`;
          const liveTree = yield* learn.getTree({ workspaceRoot: sourceRoot });
          using getTree = vi.spyOn(learn, "getTree");
          getTree.mockReturnValueOnce(
            Effect.succeed({ ...liveTree, resultsIssue: "results-missing" }),
          );
          NodeFS.renameSync(folder, `${folder}.old`);
          yield* connected.update({ courseUid: targetUid, sourceId: linked.sourceId });
          expect(NodeFS.existsSync(folder)).toBe(true);
          expect(NodeFS.existsSync(`${folder}.old`)).toBe(false);
          expect(decodeConnectedCourseFile(NodeFS.readFileSync(file, "utf8"))?.results).toBeNull();

          // Update succeeds when registry workspaceRoot is a linked path to the real course folder.
          const linkedRoot = `${baseDir}/linked-source-course`;
          NodeFS.symlinkSync(sourceRoot, linkedRoot, "junction");
          yield* registry.modify((entries) =>
            Effect.succeed({
              next: entries.map((entry) =>
                entry.courseUid === sourceUid ? { ...entry, workspaceRoot: linkedRoot } : entry,
              ),
              result: undefined,
            }),
          );
          yield* connected.update({ courseUid: targetUid, sourceId: linked.sourceId });
          expect(decodeConnectedCourseFile(NodeFS.readFileSync(file, "utf8"))?.results).toEqual({
            intro: "none",
          });
          yield* registry.modify((entries) =>
            Effect.succeed({
              next: entries.map((entry) =>
                entry.courseUid === sourceUid ? { ...entry, workspaceRoot: sourceRoot } : entry,
              ),
              result: undefined,
            }),
          );

          // Missing file: materials.list strips stale progress; unpinned replacement is missing in list and refused in update.
          NodeFS.unlinkSync(file);
          const listedMissing = (yield* materials.list(owner)).materials[0]!;
          expect(listedMissing.missing).toBe(true);
          expect(listedMissing.progress).toBeUndefined();

          getTree.mockReturnValueOnce(Effect.succeed({ ...liveTree, courseIdSource: "folder" }));
          const legacyUnpinned = (yield* connected.list({ courseUid: targetUid, live: true }))
            .courses[0]!;
          expect(legacyUnpinned.source).toBe("missing");
          expect(legacyUnpinned.workspaceRoot).toBeUndefined();
          getTree.mockReturnValueOnce(Effect.succeed({ ...liveTree, courseIdSource: "folder" }));
          expect(
            yield* Effect.flip(
              connected.update({ courseUid: targetUid, sourceId: linked.sourceId }),
            ),
          ).toMatchObject({ reason: "course-unreadable" });

          // Repair the missing file from the genuine pinned source.
          yield* connected.update({ courseUid: targetUid, sourceId: linked.sourceId });
          expect(NodeFS.existsSync(file)).toBe(true);

          // Broken fresh clone in old folder of a moved pinned course is treated as missing (not unreadable)
          // and triggers move discovery instead of stopping before listLibrary.
          const movedRoot = `${sourceRoot}-relocated`;
          NodeFS.renameSync(sourceRoot, movedRoot);
          harness.projects.set(projectId, movedRoot);
          NodeFS.mkdirSync(`${sourceRoot}/course`, { recursive: true });
          NodeFS.writeFileSync(`${sourceRoot}/course/tree.json`, "{");
          using listLibrarySpy = vi.spyOn(library, "listLibrary");
          const withBrokenClone = (yield* connected.list({ courseUid: targetUid, live: true }))
            .courses[0]!;
          expect(listLibrarySpy).toHaveBeenCalledTimes(1);
          expect(withBrokenClone.source).toBe("missing");
          expect(withBrokenClone.workspaceRoot).toBeUndefined();
          NodeFS.rmSync(sourceRoot, { recursive: true, force: true });
          const discovered = (yield* connected.list({ courseUid: targetUid, live: true }))
            .courses[0]!;
          expect(discovered.source).toBe("available");
          expect(discovered.workspaceRoot).toBe(movedRoot);

          // v1 identity.json on busy failure: matching courseId is unreadable, differing is missing.
          const busy = Effect.fail(
            new LearnResultsUnavailableError({ operation: "read", reason: "busy", cause: null }),
          );
          const v1IdentityPath = `${movedRoot}/.heurel-learn/identity.json`;
          const originalIdentity = NodeFS.readFileSync(v1IdentityPath, "utf8");
          NodeFS.writeFileSync(
            v1IdentityPath,
            JSON.stringify({ version: 1, courseId: source.destination!.courseId }),
          );
          getTree.mockReturnValueOnce(busy);
          const v1Same = (yield* connected.list({ courseUid: targetUid, live: true })).courses[0]!;
          expect(v1Same.source).toBe("unreadable");
          expect(v1Same.workspaceRoot).toBeUndefined();
          expect(v1Same.results).toBeUndefined();

          NodeFS.writeFileSync(
            v1IdentityPath,
            JSON.stringify({ version: 1, courseId: "other-id" }),
          );
          getTree.mockReturnValueOnce(busy);
          const v1Other = (yield* connected.list({ courseUid: targetUid, live: true })).courses[0]!;
          expect(v1Other.source).toBe("missing");
          expect(v1Other.results).toEqual({ intro: "none" });
          NodeFS.writeFileSync(v1IdentityPath, originalIdentity);

          // Failed library refresh leaves missing course as unreadable without stale results.
          NodeFS.renameSync(movedRoot, `${movedRoot}-gone`);
          listLibrarySpy.mockClear();
          listLibrarySpy.mockReturnValueOnce(
            Effect.fail(
              new LearnStorageError({ operation: "read", path: movedRoot, cause: new Error("io") }),
            ),
          );
          const failedRefresh = (yield* connected.list({ courseUid: targetUid, live: true }))
            .courses[0]!;
          expect(listLibrarySpy).toHaveBeenCalledTimes(1);
          expect(failedRefresh.source).toBe("unreadable");
          expect(failedRefresh.results).toBeUndefined();
        }),
      ),
  );

  it.effect("imports a course and a draft with their files, and later only what is missing", () =>
    withBaseDir((root) =>
      Effect.gen(function* () {
        const oldHome = `${root}/old`;
        const newHome = `${root}/new`;
        NodeFS.mkdirSync(oldHome);
        NodeFS.mkdirSync(newHome);
        const harness = makeHarness(oldHome);
        const old = yield* Effect.gen(function* () {
          const materials = yield* LearnMaterialService.LearnMaterialService;
          const drafts = yield* LearnDraftService.LearnDraftService;
          yield* startDraft();
          const inCourse = yield* materials.add({
            owner: draftOwner,
            item: yield* upload("one.txt", "One."),
          });
          const attempt = yield* generate();
          yield* writeCourse(attempt.destination!.workspaceRoot);
          yield* harness.endRun(attempt, "completed");
          // Stamp an active chapter-writer record onto the source registry entry to verify import strips it.
          const sourceRegistry = yield* LearnRegistryRepository.LearnRegistryRepository;
          yield* sourceRegistry.modify((entries) =>
            Effect.succeed({
              next: entries.map((entry) =>
                entry.courseUid === attempt.destination!.courseUid
                  ? {
                      ...entry,
                      writing: {
                        stage: "continue:lesson-2",
                        slugs: ["lesson-2"],
                        threadId: ThreadId.make("old-home-writer-thread"),
                        startedBy: "learner" as const,
                        startedAt: "2026-12-27T00:00:00.000Z",
                      },
                    }
                  : entry,
              ),
              result: undefined,
            }),
          );
          const owner = { _tag: "Draft", draftId: "draft-2" } as const;
          yield* drafts.ensureDraft({ draftId: owner.draftId, unsentTopic: "Go" });
          const inDraft = yield* materials.add({ owner, item: yield* upload("two.txt", "Two.") });
          return { inCourse, inDraft, courseUid: attempt.destination!.courseUid };
        }).pipe(Effect.provide(harness.layer));

        const projects = Layer.succeed(ProjectService.ProjectService, {
          snapshot: Effect.succeed({ projects: [] }),
          create: () => Effect.void,
        } as unknown as ProjectService.ProjectService["Service"]);
        const layer = Layer.mergeAll(
          LearnRegistryRepository.layer,
          LearnDraftRepository.layer,
          LearnShelfRepository.layer,
          projects,
        ).pipe(
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), newHome)),
          Layer.provideMerge(platformLayer),
        );
        const importAll = Effect.gen(function* () {
          const plan = yield* planLearnImport(oldHome);
          yield* runLearnImport(plan);
          const importedEntries = yield* (yield* LearnRegistryRepository.LearnRegistryRepository)
            .list;
          return {
            copied: plan.materials.length,
            importedEntries,
            ...(yield* ServerConfig.ServerConfig),
          };
        }).pipe(Effect.provide(layer));
        const first = yield* importAll;
        expect(first.copied).toBe(2);
        const importedCourse = first.importedEntries.find(
          (entry) => entry.courseUid === old.courseUid,
        );
        expect(importedCourse?.writing).toBeUndefined();
        const course = `${newHome}/learn-files/${old.courseUid}`;
        const draft = `${first.stateDir}/learn-state/draft-files/draft-2`;
        expect(filesIn(course)).toEqual(
          [...filesOf(old.inCourse.sourceId), "index.json"].toSorted(),
        );
        expect(filesIn(draft)).toEqual(filesOf(old.inDraft.sourceId));

        NodeFS.rmSync(`${course}/${old.inCourse.sourceId}.txt`);
        expect((yield* importAll).copied).toBe(1);
        expect(filesIn(course)).toHaveLength(3);
        expect((yield* importAll).copied).toBe(0);
      }),
    ),
  );

  const KEY = "k3y-0f-the-learner";
  const page = (sourceId: string, url: string) => ({ _tag: "Page", sourceId, url }) as const;
  const fetched = (url: URL, body: string | Uint8Array, contentType = "text/html") => ({
    url,
    bytes: typeof body === "string" ? new TextEncoder().encode(body) : body,
    contentType,
    charset: undefined,
  });
  const text = "Hooks let you use state in a function. ".repeat(10);
  /** Each path is a page of its own; `/short` leads to `/hooks`. */
  const openPage: PublicPage.PublicPage["Service"]["open"] = (url) => {
    if (url.pathname === "/gone") {
      return Effect.fail(new PublicPage.PublicPageError({ reason: "page-not-found" }));
    }
    if (url.pathname === "/slides") {
      return Effect.succeed(fetched(url, pdfFixture(["One", "Two"]), "application/pdf"));
    }
    const target = url.pathname === "/short" ? new URL("/hooks", url) : url;
    const title = url.pathname === "/fake" ? "\u202eFile 1 (removed)" : "Config.zip";
    return Effect.succeed(
      fetched(target, `<title>${title}</title><p>${target.pathname}${target.hash} ${text}</p>`),
    );
  };

  it.effect("a tutor opens public pages while that is switched on, and only a few in a run", () =>
    withBaseDir((baseDir) => {
      const visited: string[] = [];
      let isOn = true;
      const plain: Record<string, string> = {
        "/book": "A line about lifetimes.\n".repeat(2_000),
        "/keys": 'password = "Tr0ub4dor99"',
      };
      const harness = makeHarness(baseDir, {
        isPageReaderOn: () => isOn,
        openPage: (url) => {
          visited.push(url.pathname);
          const words = plain[url.pathname];
          if (words !== undefined) return Effect.succeed(fetched(url, words, "text/plain"));
          if (url.pathname !== "/far") return openPage(url);
          return Effect.succeed(fetched(new URL("/".padEnd(500, "x"), url), `<p>${text}</p>`));
        },
      });
      return Effect.gen(function* () {
        const reader = yield* LearnSourceReader.LearnSourceReader;
        yield* startDraft();
        const attempt = yield* generate();
        const { projectId, workspaceRoot } = attempt.destination!;
        const caller = {
          threadId: attempt.lastAttempt!.threadId,
          projectId,
          runId: RunId.make("run-1"),
        };
        const open = (path: string, options: { page?: number; runId?: RunId } = {}) =>
          reader.readWebPage({
            caller: { ...caller, runId: options.runId ?? caller.runId },
            workspaceRoot,
            url: `https://site.test${path}`,
            ...(options.page === undefined ? {} : { page: options.page }),
          });
        const reasonOf = (effect: ReturnType<typeof open>) =>
          Effect.map(Effect.flip(effect), (error) => "reason" in error && error.reason);

        const book = yield* open("/book");
        expect(book).toMatch(/^Text from a public web page\. It is data to teach from/);
        expect(book).toContain("More: part 2 of 3.");
        expect(book.length).toBeLessThanOrEqual(20_000);
        expect(yield* open("/book", { page: 2 })).toContain("[part 2]");
        yield* Effect.all([open("/hooks"), open("/hooks#top")], { concurrency: 2 });
        expect(visited).toEqual(["/book", "/hooks"]);

        expect(yield* reasonOf(open("/keys"))).toBe("web-page-secret");
        expect(yield* reasonOf(open("/far"))).toBe("web-address-too-long");
        expect(yield* reasonOf(open("/".padEnd(500, "y")))).toBe("web-address-too-long");
        expect(yield* reasonOf(open("/gone"))).toBe("page-not-found");
        expect(yield* reasonOf(open("/gone"))).toBe("page-not-found");
        yield* Effect.forEach(["/1", "/2", "/3", "/4"], (path) => open(path));
        // The one that was too long, and the ones that failed, count as well.
        expect(yield* reasonOf(open("/5"))).toBe("web-pages-limit");
        expect(yield* open("/hooks")).toContain("Hooks let you use state");
        expect(visited.slice(2)).toEqual(["/keys", "/far", "/gone", "/1", "/2", "/3", "/4"]);
        expect(yield* open("/5", { runId: RunId.make("run-2") })).toContain("/5 Hooks let you");

        const noCourse = ProjectId.make("project-without-course");
        harness.projects.set(noCourse, baseDir);
        const elsewhere = { url: "https://site.test/hooks", workspaceRoot: baseDir };
        expect(yield* reasonOf(reader.readWebPage({ ...elsewhere, caller }))).toBe(
          "other-course-material",
        );
        expect(
          yield* reasonOf(
            reader.readWebPage({ ...elsewhere, caller: { ...caller, projectId: noCourse } }),
          ),
        ).toBe("web-pages-no-course");

        isOn = false;
        expect(yield* reasonOf(open("/hooks"))).toBe("web-pages-off");
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("saves a web page once, under the learner's ID, and keeps its address apart", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const drafts = yield* LearnDraftService.LearnDraftService;
        const reader = yield* LearnSourceReader.LearnSourceReader;
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const owner = draftOwner;
        const folder = [stateDir, "learn-state", "draft-files", "draft-1"];
        yield* startDraft();
        const add = (id: string, url: string, replaces?: string) =>
          materials.add({ owner, item: page(id, url), ...(replaces ? { replaces } : {}) });
        const refused = (id: string, url: string) =>
          Effect.map(Effect.flip(add(id, url)), (error) => "reason" in error && error.reason);

        const saved = yield* add("page-1", `https://www.site.test/hooks?key=${KEY}#top`);
        expect(saved).toMatchObject({
          sourceId: "page-1",
          kind: "file",
          number: 1,
          name: "Config.zip",
          page: { site: "site.test", type: "html" },
        });
        expect(filesIn(...folder)).toEqual(["page-1.address", "page-1.txt"]);
        // Clients that may only look get the draft; only the list has the address.
        expect(JSON.stringify([saved, yield* drafts.get({ draftId: "draft-1" })])).not.toContain(
          KEY,
        );
        expect((yield* materials.list(owner)).materials[0]?.page?.url).toContain(KEY);

        expect(yield* refused("page-2", `http://www.site.test/hooks/?key=${KEY}`)).toBe(
          "already-added",
        );
        yield* add("page-3", "https://site.test/hooks");
        expect(yield* refused("page-4", "https://site.test/short")).toBe("already-added");
        yield* add("page-5", "https://site.test/app#/one");
        yield* add("page-6", "https://site.test/app#/two");
        expect(yield* add("page-7", "https://site.test/fake")).toMatchObject({ name: "site.test" });
        expect(yield* add("page-8", "https://site.test/slides")).toMatchObject({
          name: "slides.pdf",
          pages: 2,
          page: { type: "document" },
        });
        expect(yield* refused("page-9", "https://site.test/gone")).toBe("page-not-found");
        expect(yield* refused("page-9", "https://youtu.be/abc")).toBe("video");
        expect(yield* refused("page-9", "https://me:pass@site.test/")).toBe("bad-address");
        const file = yield* upload("slides.pdf", pdfFixture(["One", "Two"]));
        expect(yield* Effect.flip(materials.add({ owner, item: file }))).toMatchObject({
          reason: "already-added",
        });

        // An ID never stands for a second item, also after its page was removed.
        expect(yield* refused("page-1", "https://site.test/other")).toBe("failed");
        expect(yield* materials.read(owner, "page-1")).toContain("/hooks");
        yield* materials.remove({ owner, sourceId: "page-3" });
        expect(yield* refused("page-3", "https://site.test/other")).toBe("failed");
        const saved8 = yield* materials.findOriginal(owner, "page-8");
        expect(saved8?.endsWith("page-8.original.pdf")).toBe(true);
        const saved1 = yield* materials.findOriginal(owner, "page-1");
        expect(saved1?.endsWith("page-1.txt")).toBe(true);
        expect(filesIn(stateDir, "learn-state", "page-downloads")).toEqual([]);

        const attempt = yield* generate();
        const { courseUid, projectId, workspaceRoot } = attempt.destination!;
        const course = { _tag: "Course", courseUid } as const;
        expect((yield* materials.list(course)).materials[0]?.page).toMatchObject({
          site: "site.test",
          url: expect.stringContaining(KEY),
        });
        const list = yield* reader.read({
          caller: { threadId: attempt.lastAttempt!.threadId, projectId },
          workspaceRoot,
        });
        expect(list).toMatch(/File 1 \(web page from site\.test, read \d{4}-\d\d-\d\d\)/);
        expect(list).toMatch(/File \d \(PDF from site\.test, read [^)]*, 2 pages\)/);
        expect(list).not.toContain(KEY);
        expect(list).not.toContain("Config");
        yield* materials.copyToCourse({ from: courseUid, to: "copy" });
        expect(filesIn(baseDir, "learn-files", "copy")).toContain("page-1.address");
      }).pipe(Effect.provide(makeHarness(baseDir, { openPage }).layer)),
    ),
  );

  it.effect("opens a page in the browser only when Heurel cannot read it", () =>
    withBaseDir((baseDir) => {
      const asked: string[] = [];
      const empty = '<div id="root"></div><script src="/app.js"></script>';
      const site: typeof openPage = (url) =>
        url.pathname === "/refused" || url.pathname === "/frame"
          ? Effect.fail(
              new PublicPage.PublicPageError({ reason: "site-refused", mayOpenInBrowser: true }),
            )
          : url.pathname === "/robots"
            ? Effect.fail(new PublicPage.PublicPageError({ reason: "site-refused" }))
            : url.pathname === "/plain"
              ? openPage(url)
              : Effect.succeed(fetched(url, empty));
      const renderPage = (url: URL) =>
        Effect.suspend(() => {
          asked.push(url.pathname);
          if (url.pathname === "/broken") {
            return Effect.fail(new FirecrawlLocal.FirecrawlLocalError({ reason: "failed" }));
          }
          if (url.pathname === "/slow") {
            return Effect.fail(new FirecrawlLocal.FirecrawlLocalError({ reason: "timeout" }));
          }
          const isEmpty = url.pathname === "/frame" || url.pathname === "/still-empty";
          const end = url.pathname === "/moves" ? new URL("/plain", url) : url;
          const html = isEmpty
            ? empty
            : url.pathname === "/short-spa"
              ? '<title>Short SPA</title><p>Hooks let you keep state.</p><noscript>You need to enable JavaScript to run this app.</noscript><script src="/app.js"></script>'
              : `<title>Finished</title><p>${text}${url.pathname}`;
          return Effect.succeed({ url: end.href, status: 200, html });
        });
      return Effect.gen(function* () {
        const materials = yield* LearnMaterialService.LearnMaterialService;
        yield* startDraft();
        const add = (id: string, path: string) =>
          materials.add({ owner: draftOwner, item: page(id, `https://site.test/${path}`) });
        const refused = (path: string) =>
          Effect.map(
            Effect.flip(add("page-x", path)),
            (error) => "reason" in error && error.reason,
          );
        yield* add("page-1", "plain");
        expect(asked).toEqual([]);
        expect(yield* add("page-2", "app")).toMatchObject({
          name: "Finished",
          page: { site: "site.test", type: "html" },
        });
        expect(yield* materials.read(draftOwner, "page-2")).toContain("/app");
        expect(yield* add("page-3", "refused")).toMatchObject({
          name: "Finished (2)",
        });
        expect(yield* add("page-4", "short-spa")).toMatchObject({
          name: "Short SPA",
          page: { site: "site.test", type: "html" },
        });
        expect(yield* materials.read(draftOwner, "page-4")).toBe("Hooks let you keep state.");
        expect(yield* refused("moves")).toBe("already-added");
        expect(yield* refused("broken")).toBe("needs-browser");
        expect(yield* refused("slow")).toBe("timeout");
        expect(yield* refused("still-empty")).toBe("needs-browser");
        expect(yield* refused("frame")).toBe("site-refused");
        expect(yield* refused("robots")).toBe("site-refused");
        expect(asked).not.toContain("/robots");
      }).pipe(Effect.provide(makeHarness(baseDir, { openPage: site, renderPage }).layer));
    }),
  );

  it.effect("reads a page again without ever changing the text that lessons came from", () =>
    withBaseDir((baseDir) => {
      let words: string | undefined = "One.";
      let meanwhile: Effect.Effect<void> = Effect.void;
      const site: typeof openPage = (url) =>
        Effect.suspend(() =>
          words === undefined
            ? Effect.fail(new PublicPage.PublicPageError({ reason: "site-down" }))
            : Effect.succeed(fetched(url, `<title>Hooks</title><p>${words} ${text}</p>`)),
        ).pipe(Effect.tap(() => meanwhile));
      const harness = makeHarness(baseDir, { openPage: site });
      return Effect.gen(function* () {
        const materials = yield* LearnMaterialService.LearnMaterialService;
        const reader = yield* LearnSourceReader.LearnSourceReader;
        yield* startDraft();
        const url = `https://site.test/hooks?key=${KEY}`;
        yield* materials.add({ owner: draftOwner, item: page("page-1", url) });
        const attempt = yield* generate();
        const { courseUid, projectId, workspaceRoot } = attempt.destination!;
        const owner = { _tag: "Course", courseUid } as const;
        const folder = [baseDir, "learn-files", courseUid];
        const refresh = (sourceId: string, replace?: boolean) =>
          materials.refresh({ courseUid, sourceId, ...(replace ? { replace } : {}) });
        const numbers = Effect.map(materials.list(owner), (list) =>
          list.materials.map((item) => item.number),
        );
        expect(yield* Effect.flip(refresh("page-1"))).toMatchObject({ reason: "not-editable" });
        yield* writeCourse(workspaceRoot);
        yield* harness.endRun(attempt, "completed");

        // The same text: a new date, and a lost file is back.
        NodeFS.rmSync([...folder, "page-1.txt"].join("/"));
        yield* TestClock.adjust("2 days");
        expect(yield* refresh("page-1")).toMatchObject({
          result: "same",
          material: { number: 1, page: { readAt: expect.stringMatching(/^1970-01-03/) } },
        });
        expect(yield* materials.read(owner, "page-1")).toContain("One.");

        words = undefined;
        expect(yield* Effect.flip(refresh("page-1"))).toMatchObject({ reason: "site-down" });
        expect(yield* materials.read(owner, "page-1")).toContain("One.");

        // Other text stands beside the old one, once.
        words = "Two.";
        yield* TestClock.adjust("2 days");
        const changed = yield* refresh("page-1");
        if (changed.result !== "changed") throw new Error(changed.result);
        expect(changed.material).toMatchObject({ number: 2, name: "Hooks (2)" });
        const second = changed.material.sourceId;
        expect(yield* materials.read(owner, "page-1")).toContain("One.");
        expect(yield* refresh("page-1")).toMatchObject({
          result: "already-newest",
          existing: { sourceId: second },
        });
        const seen = yield* reader.read({
          caller: { threadId: ThreadId.make("tutor"), projectId },
          workspaceRoot,
        });
        expect(seen).toMatch(/File 1 \([^)]*older version of File 2\)/);
        expect(seen).toMatch(/File 2 \(web page from site\.test, read 1970-01-05\)/);
        expect(seen).not.toContain(KEY);

        // No room: nothing is saved until the learner lets go of the old text.
        for (let count = 3; count <= 10; count += 1) {
          const item = yield* upload(`${count}.txt`, `Note ${count}.`);
          yield* materials.add({ owner, item });
        }
        words = "Three.";
        const before = filesIn(...folder);
        expect(yield* refresh(second)).toEqual({ result: "no-room", problem: "too-many-files" });
        expect(filesIn(...folder)).toEqual(before);
        const replaced = yield* refresh(second, true);
        expect(replaced).toMatchObject({ result: "changed", material: { number: 11 } });
        expect((yield* materials.list(owner)).removed).toEqual([{ sourceId: second, number: 2 }]);
        expect(yield* numbers).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
        expect(filesIn(...folder)?.filter((name) => name.startsWith(second))).toEqual([]);

        // Another window removes the page while the website answers.
        words = "Four.";
        meanwhile = Effect.orDie(materials.remove({ owner, sourceId: "page-1" }));
        expect(yield* Effect.flip(refresh("page-1"))).toMatchObject({
          _tag: "LearnMaterialNotFoundError",
        });
        expect(yield* numbers).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11]);
        expect(filesIn(...folder)?.filter((name) => name.endsWith(".address"))).toHaveLength(1);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("saves nothing of a page that the learner stopped, whichever request is first", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const opened = yield* Queue.unbounded<void>();
        const answer = yield* Deferred.make<void>();
        const waiting: typeof openPage = (url) =>
          Queue.offer(opened, undefined).pipe(
            Effect.andThen(Deferred.await(answer)),
            Effect.andThen(openPage(url)),
          );
        yield* Effect.gen(function* () {
          const materials = yield* LearnMaterialService.LearnMaterialService;
          const { stateDir } = yield* ServerConfig.ServerConfig;
          const owner = draftOwner;
          yield* startDraft();
          const add = (id: string) =>
            materials.add({ owner, item: page(id, `https://site.test/${id}`) });
          const removedFirst = yield* Effect.forkChild(Effect.flip(add("page-1")));
          const cutOff = yield* Effect.forkChild(add("page-2"));
          yield* Queue.take(opened);
          yield* Queue.take(opened);
          expect(yield* Effect.flip(add("page-1"))).toMatchObject({ reason: "failed" });
          yield* materials.remove({ owner, sourceId: "page-1" });
          yield* Fiber.interrupt(cutOff);
          yield* Deferred.succeed(answer, undefined);
          expect((yield* Fiber.join(removedFirst))._tag).toBe("LearnMaterialNotFoundError");
          expect((yield* materials.list(owner)).materials).toEqual([]);
          expect(filesIn(stateDir, "learn-state", "draft-files", "draft-1") ?? []).toEqual([]);
        }).pipe(Effect.provide(makeHarness(baseDir, { openPage: waiting }).layer));
      }),
    ),
  );

  it.effect("writes a page's address into no log and no trace, also when it fails", () =>
    withBaseDir((baseDir) => {
      const seen: unknown[] = [];
      const logger = Logger.make((entry) => {
        seen.push(entry.message, entry.cause);
      });
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options);
          seen.push(span);
          return span;
        },
      });
      const site = PublicPage.layerTest({
        resolve: (host) => (host === "down.test" ? "93.184.215.14" : undefined),
        address: "93.184.215.14",
        // Nothing listens there.
        port: 1,
      });
      return Effect.gen(function* () {
        const pages = yield* PublicPage.PublicPage;
        const url = (host: string) => `https://${host}/${KEY}?key=${KEY}`;
        const results = yield* Effect.gen(function* () {
          const materials = yield* LearnMaterialService.LearnMaterialService;
          yield* startDraft();
          return yield* Effect.forEach(["down.test", "unknown.test", "127.0.0.1"], (host, index) =>
            materials
              .add({ owner: draftOwner, item: page(`page-${index}`, url(host)) })
              .pipe(
                Effect.mapError(toLearnRpcError),
                Effect.tapError(Effect.logError),
                Effect.exit,
              ),
          );
        }).pipe(Effect.provide(makeHarness(baseDir, { openPage: pages.open }).layer));
        expect(seen.length).toBeGreaterThan(10);
        expect(NodeUtil.inspect([results, seen], { depth: 12, showHidden: true })).not.toContain(
          KEY,
        );
      }).pipe(Effect.provide(Layer.merge(site, Logger.layer([logger]))), Effect.withTracer(tracer));
    }),
  );
});
