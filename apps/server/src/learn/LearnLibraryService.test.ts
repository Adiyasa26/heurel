// oxlint-disable-next-line effecttsgo/node-builtin-import -- a symlink checks path escape on rename
import * as NodeFS from "node:fs";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ProjectId, ThreadId } from "@heurel/contracts/baseSchemas";
import { TextGenerationError } from "@heurel/contracts/git";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { OrchestrationV2RunStatus } from "@heurel/contracts/orchestrationV2";
import type { Project } from "@heurel/contracts/project";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS } from "@heurel/contracts/settings";
import type { ProviderInstance } from "@heurel/provider-core/server/driver";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as PublicPage from "../net/PublicPage.ts";
import * as FirecrawlLocal from "../webReader/FirecrawlLocal.ts";
import * as LearnDraftService from "./LearnDraftService.ts";
import * as LearnIntakeService from "./LearnIntakeService.ts";
import * as LearnLibraryService from "./LearnLibraryService.ts";
import * as LearnProfileService from "./LearnProfileService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnMapIds from "./LearnMapIds.ts";
import * as LearnService from "./LearnService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

const platformLayer = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);

const defaultTextGenModel: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-haiku-4-5",
};

interface HarnessOptions {
  readonly generateThreadTitle?: TextGeneration.TextGeneration["Service"]["generateThreadTitle"];
  readonly runsByThread?: ReadonlyMap<
    string,
    ReadonlyArray<{ readonly status: OrchestrationV2RunStatus }>
  >;
  readonly projectThreads?: ReadonlyMap<string, ReadonlyArray<ThreadId>>;
  readonly providers?: ReadonlyArray<{
    readonly instanceId: string;
    readonly supportsTextGeneration?: boolean;
  }>;
}

/** Projects as the library lists them; tests move and copy folders, then repoint these. */
const makeHarness = (baseDir: string, options: HarnessOptions = {}) => {
  const projects = new Map<string, string>();
  const deletedProjects: Array<string> = [];
  const titleRequests: Array<{ readonly message: string; readonly model: string }> = [];
  const gitCalls: Array<ReadonlyArray<string>> = [];
  // In-memory stand-ins: only the project reads and mutations the library makes.
  const projectService = Layer.succeed(ProjectService.ProjectService, {
    listPage: () =>
      Effect.succeed({
        projects: [...projects].map(
          ([id, workspaceRoot]) => ({ id, workspaceRoot }) as unknown as Project,
        ),
        nextCursor: null,
      }),
    getByWorkspaceRoot: (workspaceRoot: string) => {
      const found = [...projects].find(([, root]) => root === workspaceRoot);
      return Effect.succeed(
        found
          ? Option.some({ id: found[0], workspaceRoot: found[1] } as unknown as Project)
          : Option.none(),
      );
    },
    getById: (projectId: string) =>
      Effect.succeed(
        projects.has(projectId)
          ? Option.some({ id: projectId } as unknown as Project)
          : Option.none(),
      ),
    delete: (input: { readonly projectId: ProjectId }) => {
      if (!projects.delete(input.projectId)) {
        return Effect.fail(new ProjectService.ProjectNotFoundError({ projectId: input.projectId }));
      }
      deletedProjects.push(input.projectId);
      return Effect.succeed({ id: input.projectId } as unknown as Project);
    },
  } as unknown as ProjectService.ProjectService["Service"]);
  const folders = Layer.succeed(ManagedProjectFolders.ManagedProjectFolders, {
    isScratchProject: () => Effect.succeed(false),
  } as unknown as ManagedProjectFolders.ManagedProjectFolders["Service"]);
  const projections = Layer.succeed(ProjectionStore.ProjectionStoreV2, {
    findThread: () => Effect.succeed(null),
    getThreadShell: () => Effect.succeed(null),
    listAppOwnedChildThreadIds: () => Effect.succeed([]),
    getThreadRecords: (threadId: string) =>
      Effect.succeed({
        messages: [],
        runs: options.runsByThread?.get(threadId) ?? [],
        turnItems: [],
      }),
    getShellSnapshot: (input: { readonly projectId?: string }) =>
      Effect.succeed({
        threads: (input.projectId ? (options.projectThreads?.get(input.projectId) ?? []) : []).map(
          (id) => ({ id }),
        ),
        archivedThreads: [],
      }),
  } as unknown as ProjectionStore.ProjectionStoreV2["Service"]);
  const textGeneration = Layer.succeed(TextGeneration.TextGeneration, {
    generateThreadTitle: (input: TextGeneration.ThreadTitleGenerationInput) => {
      titleRequests.push({
        message: input.message,
        model: `${input.modelSelection.instanceId}:${input.modelSelection.model}`,
      });
      return options.generateThreadTitle
        ? options.generateThreadTitle(input)
        : Effect.succeed({ title: "Fresh Course Title" });
    },
  } as unknown as TextGeneration.TextGeneration["Service"]);
  const settings = ServerSettings.layerTest({
    ...DEFAULT_SERVER_SETTINGS,
    textGenerationModelSelection: defaultTextGenModel,
  });
  const providerInstances = (
    options.providers ?? [
      { instanceId: "claudeAgent", supportsTextGeneration: true },
      { instanceId: "codex", supportsTextGeneration: true },
    ]
  ).map(
    (entry) =>
      ({
        instanceId: ProviderInstanceId.make(entry.instanceId),
        driverKind: entry.instanceId,
        enabled: true,
        snapshot: {
          getSnapshot: Effect.succeed({
            instanceId: entry.instanceId,
            enabled: true,
            installed: true,
            status: "ready",
            auth: { status: "authenticated" },
            supportsTextGeneration: entry.supportsTextGeneration ?? true,
            models: [],
          }),
        },
      }) as unknown as ProviderInstance,
  );
  const providers = Layer.succeed(ProviderInstanceRegistry.ProviderInstanceRegistry, {
    getInstance: (instanceId: string) =>
      Effect.succeed(providerInstances.find((agent) => agent.instanceId === instanceId)),
    listInstances: Effect.succeed(providerInstances),
  } as unknown as ProviderInstanceRegistry.ProviderInstanceRegistry["Service"]);
  const git = Layer.succeed(GitVcsDriver.GitVcsDriver, {
    execute: (input: { readonly args: ReadonlyArray<string> }) => {
      gitCalls.push(input.args);
      return Effect.succeed({ exitCode: 0, stdout: "", stderr: "" });
    },
  } as unknown as GitVcsDriver.GitVcsDriver["Service"]);
  const intake = Layer.succeed(LearnIntakeService.LearnIntakeService, {
    planWizard: () => Effect.die("unused"),
  } as unknown as LearnIntakeService.LearnIntakeService["Service"]);
  const threads = Layer.succeed(
    ThreadManagementService.ThreadManagementService,
    {} as unknown as ThreadManagementService.ThreadManagementService["Service"],
  );
  const threadLaunch = Layer.succeed(ThreadLaunchService.ThreadLaunchService, {
    launch: () => Effect.die("unused"),
  } as unknown as ThreadLaunchService.ThreadLaunchService["Service"]);
  const layer = Layer.mergeAll(
    LearnLibraryService.layer,
    LearnDraftService.layer,
    LearnRegistryRepository.layer,
    LearnMapIds.layer,
  ).pipe(
    Layer.provideMerge(LearnProfileService.layer),
    Layer.provideMerge(LearnService.layer),
    Layer.provide(PublicPage.layer),
    Layer.provide(FirecrawlLocal.layer.pipe(Layer.provide(FetchHttpClient.layer))),
    Layer.provide(
      Layer.mergeAll(
        projectService,
        folders,
        projections,
        textGeneration,
        settings,
        providers,
        git,
        intake,
        threadLaunch,
        threads,
      ),
    ),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), baseDir)),
    Layer.provideMerge(platformLayer),
  );
  return { layer, projects, deletedProjects, titleRequests, gitCalls };
};

const withBaseDir = <A, E, R>(use: (baseDir: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const baseDir = yield* fileSystem.realPath(
      yield* fileSystem.makeTempDirectoryScoped({ prefix: "heurel-learn-library-" }),
    );
    return yield* use(baseDir);
  }).pipe(Effect.scoped, Effect.provide(platformLayer));

const writeCourse = Effect.fn("test.writeCourse")(function* (workspaceRoot: string, id: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(path.join(workspaceRoot, "course", "nodes", "intro"), {
    recursive: true,
  });
  yield* fileSystem.writeFileString(
    path.join(workspaceRoot, "course", "tree.json"),
    JSON.stringify({ id, title: `Course ${id}`, nodes: [{ slug: "intro" }] }),
  );
  yield* fileSystem.writeFileString(
    path.join(workspaceRoot, "course", "nodes", "intro", "material.md"),
    '---\n{"title":"Intro"}\n---\n# Intro\nHello.',
  );
  return yield* fileSystem.realPath(workspaceRoot);
});

const privateNote = (courseId: string) => ({
  id: "note-1",
  kind: "note",
  courseId,
  body: "Only for me",
  isPrivate: true,
  createdAt: "2026-12-30T00:00:00.000Z",
  updatedAt: "2026-12-30T00:00:00.000Z",
});

describe("LearnLibraryService", () => {
  it.effect("keeps a course's identity through archive, a move, and a copy it can separate", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const library = yield* LearnLibraryService.LearnLibraryService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const original = yield* writeCourse(path.join(baseDir, "course-a"), "rust-basics");
        harness.projects.set("project-1", original);

        const [listed] = (yield* library.listLibrary({})).courses;
        expect(listed).toMatchObject({ courseId: "rust-basics", status: "active" });
        const courseUid = listed!.courseUid;

        const archived = yield* library.setCourseArchived({ courseUid, archived: true });
        expect(archived.status).toBe("archived");
        const restored = yield* library.setCourseArchived({ courseUid, archived: false });
        expect(restored.status).toBe("active");
        expect(restored.archivedAt).toBeUndefined();

        const moved = path.join(baseDir, "course-b");
        yield* fileSystem.rename(original, moved);
        harness.projects.set("project-1", yield* fileSystem.realPath(moved));
        const afterMove = (yield* library.listLibrary({})).courses;
        expect(afterMove).toHaveLength(1);
        expect(afterMove[0]).toMatchObject({ courseUid, projectId: "project-1" });
        expect(afterMove[0]!.issue).toBeUndefined();

        const copy = path.join(baseDir, "course-copy");
        yield* fileSystem.copy(moved, copy);
        harness.projects.set("project-2", yield* fileSystem.realPath(copy));
        const afterCopy = (yield* library.listLibrary({})).courses;
        const copied = afterCopy.find((course) => course.projectId === ProjectId.make("project-2"));
        expect(afterCopy.map((course) => course.courseUid)).toEqual([courseUid, courseUid]);
        expect(copied?.issue).toBe("duplicate");
        expect(
          afterCopy.find((course) => course.projectId === ProjectId.make("project-1"))?.issue,
        ).toBeUndefined();

        const privateNotesOf = (uid: string) =>
          path.join(baseDir, "userdata", "learn-state", "courses", uid, "private-notes.json");
        yield* fileSystem.makeDirectory(path.dirname(privateNotesOf(courseUid)), {
          recursive: true,
        });
        yield* fileSystem.writeFileString(
          privateNotesOf(courseUid),
          JSON.stringify({ version: 1, notes: [privateNote("rust-basics")] }),
        );

        const separated = yield* library.separateDuplicateCourse({
          workspaceRoot: copied!.workspaceRoot,
          courseUid,
        });
        // Both courses keep the learner's private notes, each under its own id.
        expect(
          JSON.parse(yield* fileSystem.readFileString(privateNotesOf(separated.courseUid))).notes,
        ).toEqual([privateNote(separated.courseId)]);
        expect(
          JSON.parse(yield* fileSystem.readFileString(privateNotesOf(courseUid))).notes,
        ).toEqual([privateNote("rust-basics")]);
        expect(separated.courseUid).not.toBe(courseUid);
        expect(separated.courseId).not.toBe("rust-basics");
        expect(separated.issue).toBeUndefined();
        const after = (yield* library.listLibrary({})).courses;
        expect(after.map((course) => course.issue)).toEqual([undefined, undefined]);
        expect(new Set(after.map((course) => course.courseUid)).size).toBe(2);

        // A copy without its private folder has a uid of its own until it is separated.
        const clone = path.join(baseDir, "course-clone");
        yield* fileSystem.copy(moved, clone);
        yield* fileSystem.remove(path.join(clone, ".heurel-learn"), { recursive: true });
        harness.projects.set("project-3", yield* fileSystem.realPath(clone));
        const cloned = (yield* library.listLibrary({})).courses.find(
          (course) => course.issue === "duplicate",
        );
        const own = yield* library.separateDuplicateCourse({
          workspaceRoot: cloned!.workspaceRoot,
          courseUid: cloned!.courseUid,
        });
        const registry = yield* fileSystem.readFileString(
          path.join(baseDir, "userdata/learn-state/registry.json"),
        );
        expect(
          JSON.parse(registry).courses.find(
            (course: { readonly courseUid: string }) => course.courseUid === own.courseUid,
          ),
        ).toMatchObject({ forkedFrom: courseUid });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("follows a course with no identity file to its new folder", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const library = yield* LearnLibraryService.LearnLibraryService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const original = yield* writeCourse(path.join(baseDir, "legacy"), "go-basics");
        harness.projects.set("project-1", original);
        const [before] = (yield* library.listLibrary({})).courses;

        const moved = path.join(baseDir, "legacy-moved");
        yield* fileSystem.rename(original, moved);
        harness.projects.set("project-1", yield* fileSystem.realPath(moved));
        const after = (yield* library.listLibrary({})).courses;
        expect(after).toHaveLength(1);
        expect(after[0]!.courseUid).toBe(before!.courseUid);
        expect(after[0]!.issue).toBeUndefined();
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("resumes the course opened last, at the lesson it was opened on", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const library = yield* LearnLibraryService.LearnLibraryService;
        const path = yield* Path.Path;
        harness.projects.set("project-1", yield* writeCourse(path.join(baseDir, "one"), "one"));
        const second = yield* writeCourse(path.join(baseDir, "two"), "two");
        harness.projects.set("project-2", second);
        expect((yield* library.listLibrary({})).resume).toBeUndefined();

        const tutorThreadId = ThreadId.make("tutor-thread");
        yield* library.recordCourseOpened({
          workspaceRoot: second,
          nodeSlug: "intro",
          introSeen: true,
          tutorThreadId,
        });
        const snapshot = yield* library.listLibrary({});
        expect(snapshot.resume).toMatchObject({ courseId: "two", nodeSlug: "intro" });
        const opened = snapshot.courses.find((course) => course.courseId === "two");
        expect(opened?.tutorThreadId).toBe(tutorThreadId);
        expect(opened?.introSeenAt).toBeDefined();

        yield* library.recordCourseOpened({
          workspaceRoot: harness.projects.get("project-1")!,
          introSeen: true,
        });
        const looked = yield* library.listLibrary({});
        expect(looked.resume).toEqual(snapshot.resume);
        expect(
          looked.courses.find((course) => course.courseId === "one")?.introSeenAt,
        ).toBeDefined();
      }).pipe(Effect.provide(harness.layer));
    }),
  );
  it.effect("gives a copy's tutor to the copy, never to the course it was copied from", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const library = yield* LearnLibraryService.LearnLibraryService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const original = yield* writeCourse(path.join(baseDir, "course-a"), "rust-basics");
        harness.projects.set("project-1", original);
        const [listed] = (yield* library.listLibrary({})).courses;
        const courseUid = listed!.courseUid;
        // Archiving writes the uid into the folder, so a copy of it carries the same uid.
        yield* library.setCourseArchived({ courseUid, archived: true });
        yield* library.setCourseArchived({ courseUid, archived: false });
        const copy = path.join(baseDir, "course-copy");
        yield* fileSystem.copy(original, copy);
        const copyRoot = yield* fileSystem.realPath(copy);
        harness.projects.set("project-2", copyRoot);

        yield* library.recordCourseOpened({
          workspaceRoot: copyRoot,
          courseUid,
          tutorThreadId: ThreadId.make("copy-tutor"),
        });
        const afterCopyOpened = (yield* library.listLibrary({})).courses;
        expect(
          afterCopyOpened.find((course) => course.projectId === ProjectId.make("project-1"))
            ?.tutorThreadId,
        ).toBeUndefined();
        const originalTutor = ThreadId.make("original-tutor");
        yield* library.recordCourseOpened({
          workspaceRoot: original,
          courseUid,
          tutorThreadId: originalTutor,
        });
        const courses = (yield* library.listLibrary({})).courses;
        const kept = courses.find((course) => course.projectId === ProjectId.make("project-1"));
        expect(kept?.issue).toBeUndefined();
        expect(kept?.tutorThreadId).toBe(originalTutor);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("starts with an unreadable registry set aside and finds courses again", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig.ServerConfig.pipe(
          Effect.provide(ServerConfig.layerTest(process.cwd(), baseDir)),
        );
        const stateDir = path.join(config.stateDir, "learn-state");
        yield* fileSystem.makeDirectory(stateDir, { recursive: true });
        yield* fileSystem.writeFileString(path.join(stateDir, "registry.json"), "{ not json");
        harness.projects.set(
          "project-1",
          yield* writeCourse(path.join(baseDir, "course-a"), "rust-basics"),
        );

        const courses = yield* Effect.gen(function* () {
          const library = yield* LearnLibraryService.LearnLibraryService;
          return (yield* library.listLibrary({})).courses;
        }).pipe(Effect.provide(harness.layer));
        expect(courses).toHaveLength(1);
        expect(courses[0]).toMatchObject({ courseId: "rust-basics" });
        const names = yield* fileSystem.readDirectory(stateDir);
        expect(names.some((name) => /^registry\.corrupt\.\d+\.json$/.test(name))).toBe(true);
      });
    }),
  );

  it.effect("persists shelf pins and arranges one section without disturbing others", () =>
    withBaseDir((baseDir) =>
      Effect.gen(function* () {
        const first = makeHarness(baseDir);
        yield* Effect.gen(function* () {
          const library = yield* LearnLibraryService.LearnLibraryService;
          yield* library.updateShelf({ _tag: "Pin", key: "a", pinned: true });
          yield* library.updateShelf({ _tag: "Pin", key: "b", pinned: true });
          // Pinning an already-pinned key is idempotent (keeps existing order).
          const pinnedAgain = yield* library.updateShelf({ _tag: "Pin", key: "a", pinned: true });
          expect(pinnedAgain.pinned).toEqual(["b", "a"]);

          yield* library.updateShelf({
            _tag: "Arrange",
            keys: ["sec1-a", "sec1-b", "sec2-a", "sec2-b"],
          });
          // Arranging only section 2 preserves section 1's relative order.
          const arranged = yield* library.updateShelf({
            _tag: "Arrange",
            keys: ["sec2-b", "sec2-a", "sec2-b"],
          });
          expect(arranged.order).toEqual(["sec2-b", "sec2-a", "sec1-a", "sec1-b"]);
        }).pipe(Effect.provide(first.layer));

        const restarted = makeHarness(baseDir);
        const snapshot = yield* Effect.gen(function* () {
          const library = yield* LearnLibraryService.LearnLibraryService;
          return yield* library.listLibrary({});
        }).pipe(Effect.provide(restarted.layer));
        expect(snapshot.shelf).toEqual({
          pinned: ["b", "a"],
          order: ["sec2-b", "sec2-a", "sec1-a", "sec1-b"],
        });
      }),
    ),
  );

  it.effect(
    "renames courses in tree.json, legacy LEARNING_TREE.md, and missing folders safely",
    () =>
      withBaseDir((baseDir) => {
        const harness = makeHarness(baseDir);
        return Effect.gen(function* () {
          const library = yield* LearnLibraryService.LearnLibraryService;
          const learn = yield* LearnService.LearnService;
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          // 1. tree.json preserving formatting and other fields.
          const jsonRoot = path.join(baseDir, "learn", "rust-course");
          yield* fileSystem.makeDirectory(path.join(jsonRoot, "course", "nodes", "intro"), {
            recursive: true,
          });
          const prettyTree = [
            "{",
            '  "id": "rust-course",',
            '  "title": "Old Rust",',
            '  "goal": "Master ownership",',
            '  "nodes": [',
            '    { "slug": "intro" }',
            "  ]",
            "}",
            "",
          ].join("\n");
          yield* fileSystem.writeFileString(path.join(jsonRoot, "course", "tree.json"), prettyTree);
          yield* fileSystem.writeFileString(
            path.join(jsonRoot, "course", "nodes", "intro", "material.md"),
            '---\n{"title":"Intro"}\n---\n# Intro\nHello.',
          );
          const realJsonRoot = yield* fileSystem.realPath(jsonRoot);
          harness.projects.set("project-json", realJsonRoot);

          // 2. Legacy LEARNING_TREE.md only.
          const mdRoot = path.join(baseDir, "learn", "legacy-course");
          yield* fileSystem.makeDirectory(path.join(mdRoot, "course", "nodes", "intro"), {
            recursive: true,
          });
          yield* fileSystem.writeFileString(
            path.join(mdRoot, "course", "LEARNING_TREE.md"),
            "# Legacy Title\n\n- [Intro](nodes/intro/material.md)\n",
          );
          yield* fileSystem.writeFileString(
            path.join(mdRoot, "course", "nodes", "intro", "material.md"),
            "# Intro\nHello.",
          );
          const realMdRoot = yield* fileSystem.realPath(mdRoot);
          harness.projects.set("project-md", realMdRoot);

          const listed = (yield* library.listLibrary({})).courses;
          const jsonCourse = listed.find((c) => c.projectId === ProjectId.make("project-json"))!;
          const mdCourse = listed.find((c) => c.projectId === ProjectId.make("project-md"))!;

          const renamedJson = yield* library.renameCourse({
            courseUid: jsonCourse.courseUid,
            title: "Rust Ownership",
          });
          expect(renamedJson.title).toBe("Rust Ownership");
          expect((yield* learn.getTree({ workspaceRoot: realJsonRoot })).title).toBe(
            "Rust Ownership",
          );
          const rewrittenTree = yield* fileSystem.readFileString(
            path.join(realJsonRoot, "course", "tree.json"),
          );
          expect(rewrittenTree).toContain('"goal": "Master ownership"');
          expect(rewrittenTree).toContain('  "title": "Rust Ownership",');

          const renamedMd = yield* library.renameCourse({
            courseUid: mdCourse.courseUid,
            title: "Modern Markdown Course",
          });
          expect(renamedMd.title).toBe("Modern Markdown Course");
          expect((yield* learn.getTree({ workspaceRoot: realMdRoot })).title).toBe(
            "Modern Markdown Course",
          );

          // 3. Missing folder renames registry only.
          yield* fileSystem.remove(realMdRoot, { recursive: true, force: true });
          harness.projects.delete("project-md");
          const renamedMissing = yield* library.renameCourse({
            courseUid: mdCourse.courseUid,
            title: "Renamed While Missing",
          });
          expect(renamedMissing.title).toBe("Renamed While Missing");
          expect(renamedMissing.issue).toBe("missing_folder");

          // 4. Symlinked course/ directory escaping workspace is refused.
          const outsideCourse = path.join(baseDir, "outside-course");
          yield* fileSystem.makeDirectory(outsideCourse, { recursive: true });
          yield* fileSystem.writeFileString(path.join(outsideCourse, "tree.json"), prettyTree);
          yield* fileSystem.remove(path.join(realJsonRoot, "course"), {
            recursive: true,
            force: true,
          });
          NodeFS.symlinkSync(outsideCourse, path.join(realJsonRoot, "course"), "junction");
          const escapeError = yield* library
            .renameCourse({ courseUid: jsonCourse.courseUid, title: "Escaped" })
            .pipe(Effect.flip);
          expect(escapeError._tag).toBe("LearnPathEscapeError");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect(
    "gates canDelete and deleteCourse to managed folders, refusing outside folders, copies, and live runs",
    () =>
      withBaseDir((baseDir) => {
        const liveTutor = ThreadId.make("live-tutor-thread");
        const harness = makeHarness(baseDir, {
          runsByThread: new Map([[liveTutor, [{ status: "running" }]]]),
        });
        return Effect.gen(function* () {
          const library = yield* LearnLibraryService.LearnLibraryService;
          const fileSystem = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          const outsideRoot = yield* writeCourse(path.join(baseDir, "user-repo"), "user-course");
          const managedRoot = yield* writeCourse(
            path.join(baseDir, "learn", "managed-course"),
            "managed-course",
          );
          const busyRoot = yield* writeCourse(
            path.join(baseDir, "learn", "busy-course"),
            "busy-course",
          );
          harness.projects.set("project-outside", outsideRoot);
          harness.projects.set("project-managed", managedRoot);
          harness.projects.set("project-busy", busyRoot);

          const before = (yield* library.listLibrary({})).courses;
          const outside = before.find((c) => c.projectId === ProjectId.make("project-outside"))!;
          const managed = before.find((c) => c.projectId === ProjectId.make("project-managed"))!;
          const busy = before.find((c) => c.projectId === ProjectId.make("project-busy"))!;
          expect(outside.canDelete).toBe(false);
          expect(managed.canDelete).toBe(true);
          expect(busy.canDelete).toBe(true);

          // Outside learn/ is refused and left untouched.
          expect(
            yield* library.deleteCourse({ courseUid: outside.courseUid }).pipe(Effect.flip),
          ).toMatchObject({ _tag: "LearnCourseConflictError", reason: "not-deletable" });
          expect(yield* fileSystem.exists(outsideRoot)).toBe(true);

          // A copy (duplicate) is refused and leaves both copies intact.
          const copyRoot = yield* writeCourse(
            path.join(baseDir, "learn", "managed-course-copy"),
            "managed-course",
          );
          harness.projects.set("project-copy", copyRoot);
          const withCopy = (yield* library.listLibrary({})).courses;
          const copyRow = withCopy.find((c) => c.projectId === ProjectId.make("project-copy"))!;
          expect(copyRow.issue).toBe("duplicate");
          expect(copyRow.canDelete).toBe(false);
          expect(
            yield* library.deleteCourse({ courseUid: copyRow.courseUid }).pipe(Effect.flip),
          ).toMatchObject({ _tag: "LearnCourseConflictError", reason: "duplicate" });
          expect(yield* fileSystem.exists(copyRoot)).toBe(true);
          harness.projects.delete("project-copy");
          yield* fileSystem.remove(copyRoot, { recursive: true, force: true });

          // A course with a live tutor run fails with a conflict.
          yield* library.recordCourseOpened({
            workspaceRoot: busyRoot,
            courseUid: busy.courseUid,
            tutorThreadId: liveTutor,
          });
          expect(
            yield* library.deleteCourse({ courseUid: busy.courseUid }).pipe(Effect.flip),
          ).toMatchObject({ _tag: "LearnCourseConflictError", reason: "live-run" });
          expect(yield* fileSystem.exists(busyRoot)).toBe(true);

          // Deleting a valid managed course removes folder, project, registry, and shelf key.
          yield* library.updateShelf({ _tag: "Pin", key: managed.courseUid, pinned: true });
          const privateNotes = path.join(
            baseDir,
            "userdata/learn-state/courses",
            managed.courseUid,
            "private-notes.json",
          );
          yield* fileSystem.makeDirectory(path.dirname(privateNotes), { recursive: true });
          yield* fileSystem.writeFileString(
            privateNotes,
            JSON.stringify({ version: 1, notes: [privateNote("managed-course")] }),
          );
          const links = path.join(baseDir, "userdata/learn-state/knowledge/links.json");
          const lessonOf = (courseUid: string) => ({ courseUid, slug: "loops", title: "Loops" });
          const [mine, ...others] = [managed.courseUid, "other", "third"].map(lessonOf);
          const ideas = [
            { id: "two", lessons: [mine, others[0]] },
            { id: "three", lessons: [mine, ...others] },
          ];
          yield* fileSystem.makeDirectory(path.dirname(links), { recursive: true });
          yield* fileSystem.writeFileString(
            links,
            JSON.stringify({ version: 1, ideas, apart: [[mine, others[0]], others] }),
          );
          yield* library.deleteCourse({ courseUid: managed.courseUid });
          expect(yield* fileSystem.exists(managedRoot)).toBe(false);
          expect(JSON.parse(yield* fileSystem.readFileString(links))).toEqual({
            version: 1,
            ideas: [{ id: "three", lessons: others }],
            apart: [others],
          });
          expect(yield* fileSystem.exists(privateNotes)).toBe(false);
          expect(harness.deletedProjects).toContain("project-managed");
          const after = yield* library.listLibrary({});
          expect(after.courses.some((c) => c.courseUid === managed.courseUid)).toBe(false);
          expect(after.shelf?.pinned).not.toContain(managed.courseUid);
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("writes lesson ids into the map only while no tutor works in the course", () =>
    withBaseDir((baseDir) => {
      const tutor = ThreadId.make("tutor");
      const runs: Array<{ status: OrchestrationV2RunStatus }> = [{ status: "running" }];
      const harness = makeHarness(baseDir, {
        projectThreads: new Map([["project-1", [tutor]]]),
        runsByThread: new Map([[tutor, runs]]),
      });
      return Effect.gen(function* () {
        const mapIds = yield* LearnMapIds.LearnMapIds;
        const learn = yield* LearnService.LearnService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* writeCourse(path.join(baseDir, "learn", "course"), "rust-basics");
        harness.projects.set("project-1", root);
        yield* learn.markRead({ workspaceRoot: root, nodeSlug: "intro" });
        const { lessonId } = yield* learn.readNode({ workspaceRoot: root, nodeSlug: "intro" });
        expect(lessonId).toBeDefined();
        const readMap = fileSystem.readFileString(path.join(root, "course", "tree.json"));
        const before = yield* readMap;

        expect(yield* mapIds.write(root)).toBe(false);
        expect(yield* readMap).toBe(before);
        runs[0] = { status: "completed" };
        expect(yield* mapIds.write(root)).toBe(true);
        expect(JSON.parse(yield* readMap)).toMatchObject({
          nodes: [{ slug: "intro", id: lessonId }],
        });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("never touches the course that took the folder of a missing one", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const library = yield* LearnLibraryService.LearnLibraryService;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* writeCourse(path.join(baseDir, "learn", "course"), "first");
        const other = yield* writeCourse(path.join(baseDir, "learn", "other"), "second");
        harness.projects.set("project-1", folder);
        harness.projects.set("project-2", other);
        const uidOf = Effect.fnUntraced(function* (courseId: string) {
          const { courses } = yield* library.listLibrary({});
          return courses.find((course) => course.courseId === courseId)!.courseUid;
        });
        const first = yield* uidOf("first");
        const second = yield* uidOf("second");
        // Archiving writes the uid into the folder.
        for (const courseUid of [first, second]) {
          yield* library.setCourseArchived({ courseUid, archived: true });
          yield* library.setCourseArchived({ courseUid, archived: false });
        }
        yield* fileSystem.rename(folder, path.join(baseDir, "somewhere-else"));
        yield* fileSystem.rename(other, folder);
        harness.projects.delete("project-2");
        const read = (file: string) => fileSystem.readFileString(path.join(folder, file));
        const identityFile = path.join(".heurel-learn", "identity.json");
        const listed = (yield* library.listLibrary({})).courses;
        expect(listed.find((course) => course.courseUid === first)?.issue).toBe("missing_folder");
        expect(listed.find((course) => course.courseUid === second)?.issue).toBeUndefined();
        const tutorThreadId = ThreadId.make("second-tutor");
        yield* library.recordCourseOpened({
          workspaceRoot: folder,
          courseUid: second,
          tutorThreadId,
        });
        const before = yield* Effect.all([read("course/tree.json"), read(identityFile)]);

        const renamed = yield* library.renameCourse({ courseUid: first, title: "New title" });
        expect(renamed).toMatchObject({ title: "New title", issue: "missing_folder" });
        const archived = yield* library.setCourseArchived({ courseUid: first, archived: true });
        expect(archived).toMatchObject({ status: "archived", issue: "missing_folder" });
        yield* library.regenerateTitle({ _tag: "Course", courseUid: first });
        expect(harness.titleRequests.map(({ message }) => message).join()).not.toContain("second");
        yield* library.deleteCourse({ courseUid: first });
        expect(yield* Effect.all([read("course/tree.json"), read(identityFile)])).toEqual(before);
        expect(harness.deletedProjects).toEqual([]);
        const { courses } = yield* library.listLibrary({});
        expect(courses.map((course) => course.courseUid)).toEqual([second]);
        expect(courses[0]).toMatchObject({ tutorThreadId, status: "active" });

        // A folder that cannot say which course it holds is kept, too.
        yield* fileSystem.writeFileString(path.join(folder, identityFile), "{");
        yield* fileSystem.writeFileString(
          path.join(folder, ".heurel-learn", "progress.sqlite"),
          "SQLite format 3 and then nonsense",
        );
        yield* library.deleteCourse({ courseUid: second }).pipe(Effect.flip);
        yield* library.renameCourse({ courseUid: second, title: "New title" }).pipe(Effect.flip);
        expect(yield* read("course/tree.json")).toBe(before[0]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("deletes a folder without a uid only when it is clear whose folder it is", () =>
    withBaseDir((baseDir) => {
      const harness = makeHarness(baseDir);
      return Effect.gen(function* () {
        const library = yield* LearnLibraryService.LearnLibraryService;
        const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
        const fileSystem = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* writeCourse(path.join(baseDir, "learn", "course"), "first");
        harness.projects.set("project-1", folder);
        const uids = Effect.gen(function* () {
          const { courses } = yield* library.listLibrary({});
          return courses.map(({ courseUid }) => courseUid);
        });
        const [first] = yield* uids;
        const putOtherCourse = Effect.gen(function* () {
          yield* fileSystem.remove(folder, { recursive: true });
          yield* writeCourse(folder, "second");
        });

        // Another course came into the folder after the learner saw the list.
        yield* putOtherCourse;
        yield* library.deleteCourse({ courseUid: first! });
        expect(yield* fileSystem.exists(folder)).toBe(true);
        const [second] = yield* uids;
        expect(second).not.toBe(first);

        // Two entries have the folder, and nothing in it says which one it belongs to.
        yield* registry.modify((entries) =>
          Effect.succeed({
            next: [{ ...entries[0]!, courseUid: "uid-moved-away" }, ...entries],
            result: undefined,
          }),
        );
        yield* library.deleteCourse({ courseUid: "uid-moved-away" });
        expect(yield* fileSystem.exists(folder)).toBe(true);
        expect(harness.deletedProjects).toEqual([]);
        expect(yield* uids).toEqual([second]);

        yield* library.deleteCourse({ courseUid: second! });
        expect(yield* fileSystem.exists(folder)).toBe(false);
        expect(harness.deletedProjects).toEqual(["project-1"]);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect(
    "regenerates draft and course titles without overwriting concurrent learner renames",
    () =>
      withBaseDir((baseDir) =>
        Effect.gen(function* () {
          const started = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          let failProvider = false;
          const harness = makeHarness(baseDir, {
            providers: [
              { instanceId: "claudeAgent", supportsTextGeneration: true },
              { instanceId: "codex", supportsTextGeneration: false },
            ],
            generateThreadTitle: () =>
              failProvider
                ? Effect.fail(
                    new TextGenerationError({
                      operation: "generateThreadTitle",
                      detail: "No text generation provider is available.",
                    }),
                  )
                : Deferred.succeed(started, undefined).pipe(
                    Effect.andThen(Deferred.await(release)),
                    Effect.as({ title: "AI Suggested Title" }),
                  ),
          });
          yield* Effect.gen(function* () {
            const library = yield* LearnLibraryService.LearnLibraryService;
            const drafts = yield* LearnDraftService.LearnDraftService;

            // Draft whose saved model cannot generate text falls back to textGenerationModelSelection.
            const draft = yield* drafts.ensureDraft({
              draftId: "regen-draft-1",
              topic: "SQL window functions",
              modelSelection: {
                instanceId: ProviderInstanceId.make("codex"),
                model: "no-textgen",
              },
            });
            const running = yield* library
              .regenerateTitle({ _tag: "Draft", draftId: draft.id })
              .pipe(Effect.forkChild);
            yield* Deferred.await(started);
            // Concurrent learner rename wins over the in-flight regeneration.
            const renamed = yield* drafts.updateDraft({
              draftId: draft.id,
              expectedRevision: draft.revision,
              title: "Learner Kept Title",
            });
            expect(renamed._tag).toBe("Written");
            yield* Deferred.succeed(release, undefined);
            const result = yield* Fiber.join(running);
            expect(result.title).toBe("Learner Kept Title");
            expect((yield* drafts.get({ draftId: draft.id }))?.title).toBe("Learner Kept Title");
            expect(harness.titleRequests[0]!.model).toBe("claudeAgent:claude-haiku-4-5");

            // Course regeneration passes goal + module titles and renames the course.
            const fileSystem = yield* FileSystem.FileSystem;
            const path = yield* Path.Path;
            const courseRoot = path.join(baseDir, "learn", "sql-course");
            yield* fileSystem.makeDirectory(path.join(courseRoot, "course", "nodes", "intro"), {
              recursive: true,
            });
            yield* fileSystem.writeFileString(
              path.join(courseRoot, "course", "tree.json"),
              JSON.stringify({
                id: "sql-course",
                title: "Old SQL",
                goal: "Write analytical SQL queries",
                clusters: [{ id: "basics", title: "Window Foundations", color: "blue" }],
                nodes: [{ slug: "intro", title: "OVER and PARTITION BY", cluster: "basics" }],
              }),
            );
            yield* fileSystem.writeFileString(
              path.join(courseRoot, "course", "nodes", "intro", "material.md"),
              '---\n{"title":"OVER and PARTITION BY"}\n---\n# OVER and PARTITION BY\nHello.',
            );
            const realCourseRoot = yield* fileSystem.realPath(courseRoot);
            harness.projects.set("project-sql", realCourseRoot);
            const [course] = (yield* library.listLibrary({})).courses;
            const courseRegen = yield* library.regenerateTitle({
              _tag: "Course",
              courseUid: course!.courseUid,
            });
            expect(courseRegen.title).toBe("AI Suggested Title");
            expect(harness.titleRequests[1]!.message).toContain("Write analytical SQL queries");
            expect(harness.titleRequests[1]!.message).toContain("Window Foundations");
            const learn = yield* LearnService.LearnService;
            expect((yield* learn.getTree({ workspaceRoot: realCourseRoot })).title).toBe(
              "AI Suggested Title",
            );

            // Provider failure surfaces as LearnGenerationError, never a silent no-op.
            failProvider = true;
            const err = yield* library
              .regenerateTitle({ _tag: "Draft", draftId: draft.id })
              .pipe(Effect.flip);
            expect(err).toMatchObject({
              _tag: "LearnGenerationError",
              operation: "regenerateTitle",
              reason: "provider_unavailable",
            });
          }).pipe(Effect.provide(harness.layer));
        }),
      ),
  );
});
