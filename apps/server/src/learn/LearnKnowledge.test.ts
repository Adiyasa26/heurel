// oxlint-disable effecttsgo/node-builtin-import -- the index is made from real course folders on disk
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { type LearnKnownIdeaCheck, LearnDraft } from "@heurel/contracts/learn";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as LearnDraftRepository from "./LearnDraftRepository.ts";
import * as LearnKnowledge from "./LearnKnowledge.ts";
import * as LearnKnowledgeStore from "./LearnKnowledgeStore.ts";
import * as LearnLibraryService from "./LearnLibraryService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";

const SECRET = "marmalade";
const AT = "2026-12-30T10:00:00.000Z";
const decodeDraft = Schema.decodeUnknownSync(LearnDraft);

const temporaryFolder = Effect.acquireRelease(
  Effect.sync(() =>
    NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "heurel-knowledge-"))),
  ),
  (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);

const writeText = (root: string, rel: string, content: string) => {
  const full = NodePath.join(root, rel);
  NodeFS.mkdirSync(NodePath.dirname(full), { recursive: true });
  NodeFS.writeFileSync(full, content, "utf8");
};

const readFolder = (dir: string): string =>
  NodeFS.existsSync(dir)
    ? NodeFS.readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => NodeFS.readFileSync(NodePath.join(entry.parentPath, entry.name), "utf8"))
        .join("\n")
    : "";

const writeCourse = (root: string, id: string) => {
  writeText(
    root,
    "course/tree.json",
    JSON.stringify({
      id,
      title: `Course ${id}`,
      nodes: [
        { slug: "loops", title: "Loops", kind: "article" },
        { slug: "fix", title: "Fix a loop", kind: "hands-on", prerequisites: ["loops"] },
      ],
    }),
  );
  writeText(root, "course/nodes/loops/material.md", `# Loops\n\nA text about ${SECRET} loops.`);
  writeText(
    root,
    "course/nodes/fix/material.md",
    "---\nkind: hands-on\ncheck:\n  command: node checks/fix.mjs\n---\n\n# Fix a loop\n\nFix it.",
  );
  writeText(root, "checks/fix.mjs", "process.exit(0);\n");
  // The JSON files cannot be parsed, so opening one of them would fail the read.
  writeText(root, ".heurel-learn/journal.md", `I wrote ${SECRET} here.`);
  for (const file of ["margin-notes.json", "journal-proposals.json"]) {
    writeText(root, `.heurel-learn/overlay/${id}/${file}`, `not json: ${SECRET}`);
  }
};

const progressWithSecrets = JSON.stringify({
  version: 1,
  activeNodeSlug: "fix",
  lastActiveAt: AT,
  lastSessionHandoff: { nodeSlug: "fix", summary: SECRET, updatedAt: AT },
  nodes: {
    fix: {
      hintLevel: 0,
      lastCheck: {
        passed: true,
        exitCode: 0,
        output: SECRET,
        truncated: false,
        usedDirenv: false,
        ranAt: AT,
        verifier: "shell",
      },
      checkHistory: [{ ranAt: AT, passed: true }],
    },
  },
  mistakes: [
    {
      id: "mistake-1",
      nodeSlug: "fix",
      category: "concept",
      summary: SECRET,
      status: "active",
      cleanReps: 0,
      requiredCleanReps: 2,
      createdAt: AT,
      updatedAt: AT,
    },
  ],
});

const QUESTIONS = ["q1", "q2"];
const checkInMaterial = [
  "---",
  "quiz:",
  "  passThreshold: 0.8",
  "  questions:",
  ...QUESTIONS.flatMap((id) => [
    `    - id: ${id}`,
    "      kind: single-choice",
    `      prompt: Which one is right in ${id}?`,
    "      options: [Yes, No]",
    "      correctIndices: [0]",
    "      explanation: Yes is right.",
  ]),
  "---",
  "# Check-in",
  "",
].join("\n");

/** One chapter: Loops, its practice, the check-in, and an article that comes after the check-in. */
const writeChapter = (
  root: string,
  id: string,
  { checkInNeeds = "loops", loopsNeeds = [] as string[], nodes = {} } = {},
) => {
  const chapter = { cluster: "one" };
  writeText(
    root,
    "course/tree.json",
    JSON.stringify({
      id,
      title: `Course ${id}`,
      clusters: [{ id: "one", title: "One" }],
      nodes: [
        { slug: "fix", title: "Repair", kind: "hands-on", ...chapter },
        { slug: "loops", title: "Loops", kind: "article", prerequisites: loopsNeeds, ...chapter },
        { slug: "late", title: "Late", kind: "article", prerequisites: ["check-in"], ...chapter },
        {
          slug: "check-in",
          title: "Check-in",
          kind: "quiz",
          prerequisites: ["loops", checkInNeeds],
          ...chapter,
        },
      ],
    }),
  );
  for (const slug of ["loops", "late"]) {
    writeText(root, `course/nodes/${slug}/material.md`, `# ${slug}\n\nA text.`);
  }
  writeText(
    root,
    "course/nodes/fix/material.md",
    "---\nkind: hands-on\ncheck:\n  command: node checks/fix.mjs\n---\n\n# Repair\n\nFix it.",
  );
  writeText(root, "checks/fix.mjs", "process.exit(0);\n");
  writeText(root, "course/nodes/check-in/material.md", checkInMaterial);
  writeText(
    root,
    `.heurel-learn/progress/${id}.json`,
    JSON.stringify({ version: 1, activeNodeSlug: "loops", lastActiveAt: AT, nodes }),
  );
};

/** Lists the registered courses as the library does; a test deletes one by taking it out. */
const layerLibrary = Layer.effect(
  LearnLibraryService.LearnLibraryService,
  Effect.gen(function* () {
    const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
    return {
      listLibrary: () =>
        Effect.map(registry.list, (entries) => ({
          drafts: [],
          courses: entries.map(({ courseId, courseUid, edition, workspaceRoot }) => ({
            courseId,
            courseUid,
            edition,
            workspaceRoot,
            title: courseId,
            ...(NodeFS.existsSync(workspaceRoot) ? {} : { issue: "missing_folder" }),
          })),
        })),
    } as unknown as LearnLibraryService.LearnLibraryService["Service"];
  }),
);

/** Every file can be written, but a damaged one cannot be set aside. */
const layerWithoutBackups = Layer.effect(
  FileSystem.FileSystem,
  Effect.map(FileSystem.FileSystem, (fileSystem) => ({
    ...fileSystem,
    rename: (from: string, to: string) =>
      to.includes(".corrupt.")
        ? fileSystem.rename(`${from}.missing`, to)
        : fileSystem.rename(from, to),
  })),
);

const makeLayer = (
  home: string,
  files: typeof layerWithoutBackups = Layer.effect(FileSystem.FileSystem, FileSystem.FileSystem),
) =>
  LearnKnowledge.layer.pipe(
    Layer.provide(layerLibrary),
    Layer.provideMerge(Layer.merge(LearnService.layer, LearnKnowledgeStore.layer)),
    Layer.provideMerge(Layer.merge(LearnRegistryRepository.layer, LearnDraftRepository.layer)),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), home)),
    Layer.provide(files),
    Layer.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
  );

const register = Effect.fn("test.register")(function* (courseUid: string, workspaceRoot: string) {
  const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
  const entry = LearnRegistryRepository.createLearnRegistryEntry({
    courseUid,
    courseId: courseUid,
    workspaceRoot,
    at: AT,
  });
  yield* registry.modify((entries) =>
    Effect.succeed({ next: [...entries, entry], result: undefined }),
  );
});

describe("LearnKnowledge", () => {
  it.live("keeps results and titles, and never the learner's own words", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const home = NodePath.join(folder, "home");
      const [studied, fresh] = [NodePath.join(folder, "studied"), NodePath.join(folder, "fresh")];
      writeCourse(studied, "studied");
      writeCourse(fresh, "fresh");
      writeText(studied, ".heurel-learn/progress/studied.json", progressWithSecrets);

      yield* Effect.gen(function* () {
        const knowledge = yield* LearnKnowledge.LearnKnowledge;
        const learn = yield* LearnService.LearnService;
        const { stateDir } = yield* ServerConfig.ServerConfig;
        writeText(stateDir, "learn-state/profile.json", SECRET);
        writeText(stateDir, "learn-state/courses/studied/private-notes.json", SECRET);
        yield* register("studied", studied);
        yield* register("fresh", fresh);

        const read = yield* knowledge.get({ live: true });
        expect(
          read.courses.map(({ courseUid, lessons, source }) => ({
            courseUid,
            source,
            states: lessons.map(({ shownIn, state }) => ({ state, shownIn })),
          })),
        ).toEqual([
          {
            courseUid: "fresh",
            source: "available",
            states: [{ state: "none" }, { state: "none" }],
          },
          {
            courseUid: "studied",
            source: "available",
            states: [{ state: "alone", shownIn: "fix" }, { state: "alone" }],
          },
        ]);
        // The library asks this on the way to the index.
        yield* learn.getOverview({ workspaceRoot: fresh });

        NodeFS.renameSync(studied, `${studied}-unplugged`);
        const unplugged = yield* knowledge.get({ live: true });
        expect(unplugged.courses[1]).toEqual({ ...read.courses[1], source: "missing" });
        expect(yield* knowledge.get({ live: false })).toEqual(unplugged);

        const saved = readFolder(NodePath.join(stateDir, "learn-state", "knowledge"));
        expect(saved).toContain("Fix a loop");
        expect(saved + JSON.stringify([read, unplugged])).not.toContain(SECRET);
      }).pipe(Effect.provide(makeLayer(home)));
    }).pipe(Effect.scoped),
  );

  it.live("counts a lesson passed alone that is locked again, and marks a changed check", () =>
    Effect.gen(function* () {
      const root = yield* temporaryFolder;
      const slugs = ["redone", "alone", "changed"];
      writeText(
        root,
        "course/tree.json",
        JSON.stringify({
          id: "locked",
          title: "Locked",
          nodes: slugs.map((slug) => ({
            slug,
            title: slug,
            kind: "hands-on",
            prerequisites: slug === "redone" ? [] : ["redone"],
          })),
        }),
      );
      for (const slug of slugs) {
        writeText(
          root,
          `course/nodes/${slug}/material.md`,
          `---\nkind: hands-on\ncheck:\n  command: node checks/fix.mjs\n---\n\n# ${slug}\n\nText.`,
        );
      }
      writeText(root, "checks/fix.mjs", "process.exit(0);\n");
      const passed = JSON.parse(progressWithSecrets).nodes.fix;
      writeText(
        root,
        ".heurel-learn/progress/locked.json",
        JSON.stringify({
          version: 1,
          activeNodeSlug: "redone",
          lastActiveAt: AT,
          nodes: {
            alone: passed,
            changed: { ...passed, passedAssessmentRevision: "of an older check" },
          },
        }),
      );
      yield* Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        const tree = yield* learn.getTree({ workspaceRoot: root });
        expect(tree.nodes.map((node) => node.status)).toEqual(["active", "locked", "locked"]);
        const read = yield* learn.readKnowledge({ workspaceRoot: root });
        expect(read.lessons.map((lesson) => lesson.state)).toEqual(["none", "alone", "changed"]);
      }).pipe(Effect.provide(makeLayer(NodePath.join(root, "home"))));
    }).pipe(Effect.scoped),
  );

  it.live("tells a course that lost its private folder from another course in its place", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      writeCourse(root, "map-id");
      writeText(root, ".heurel-learn/progress/map-id.json", progressWithSecrets);
      yield* Effect.gen(function* () {
        const knowledge = yield* LearnKnowledge.LearnKnowledge;
        yield* register("one", root);
        const look = Effect.map(knowledge.get({ live: true }), ({ courses }) =>
          courses.map(({ lessons, source }) => [source, ...lessons.map(({ slug }) => slug)]),
        );
        expect(yield* look).toEqual([["available", "loops", "fix"]]);

        NodeFS.rmSync(NodePath.join(root, ".heurel-learn"), { recursive: true });
        const treeFile = NodePath.join(root, "course/tree.json");
        const tree = JSON.parse(NodeFS.readFileSync(treeFile, "utf8"));
        writeText(root, "course/tree.json", JSON.stringify({ ...tree, id: "another-id" }));
        expect(yield* look).toEqual([["available", "loops", "fix"]]);

        writeText(root, ".heurel-learn/progress/another-id.json", progressWithSecrets);
        yield* look;
        NodeFS.rmSync(root, { recursive: true });
        const nodes = [{ slug: "chords", title: "Chords", kind: "article" }];
        writeText(root, "course/tree.json", JSON.stringify({ id: "x", title: "Guitar", nodes }));
        expect(yield* look).toEqual([["missing", "loops", "fix"]]);
      }).pipe(Effect.provide(makeLayer(NodePath.join(folder, "home"))));
    }).pipe(Effect.scoped),
  );

  it.live("keeps what the learner decided about ideas, and never a result", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const home = NodePath.join(folder, "home");
      const [one, two] = [NodePath.join(folder, "one"), NodePath.join(folder, "two")];
      writeCourse(one, "one");
      writeCourse(two, "two");
      writeText(one, ".heurel-learn/progress/one.json", progressWithSecrets);
      const knowledgeDir = yield* Effect.gen(function* () {
        const knowledge = yield* LearnKnowledge.LearnKnowledge;
        yield* register("one", one);
        yield* register("two", two);
        const before = yield* knowledge.get({ live: true });
        expect(before.suggestions.map(({ lesson }) => lesson.slug)).toEqual(["loops", "fix"]);
        const [loops, fix] = before.suggestions;
        expect(yield* knowledge.joinIdeas({ lessons: [loops!.lesson, ...loops!.others] })).toEqual({
          outcome: "saved",
        });
        yield* knowledge.keepApart(fix!);
        const { courses } = yield* knowledge.get({ live: true });
        expect(courses).toMatchObject(before.courses.map(({ lessons }) => ({ lessons })));
        // Opening a course gives its lessons ids, and its next refresh notes them.
        const learn = yield* LearnService.LearnService;
        NodeFS.rmSync(NodePath.join(one, ".heurel-learn/overlay"), { recursive: true });
        yield* learn.openCourse({ workspaceRoot: one });
        yield* knowledge.get({ live: true });
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const dir = NodePath.join(stateDir, "learn-state", "knowledge");
        const { ideas } = JSON.parse(NodeFS.readFileSync(NodePath.join(dir, "links.json"), "utf8"));
        expect(ideas[0].lessons[1]).toMatchObject({
          courseUid: "one",
          lessonId: expect.any(String),
        });
        return dir;
      }).pipe(Effect.provide(makeLayer(home)));

      NodeFS.rmSync(NodePath.join(knowledgeDir, "courses"), { recursive: true });
      yield* Effect.gen(function* () {
        const knowledge = yield* LearnKnowledge.LearnKnowledge;
        const { ideas, suggestions } = yield* knowledge.get({ live: true });
        expect(ideas.map(({ lessons }) => lessons.map(({ courseUid }) => courseUid))).toEqual([
          ["two", "one"],
        ]);
        expect(suggestions).toEqual([]);

        const linksFile = NodePath.join(knowledgeDir, "links.json");
        // Neither readable nor to be set aside, so it is never written over.
        NodeFS.renameSync(linksFile, `${linksFile}.kept`);
        NodeFS.mkdirSync(linksFile);
        const lessons = ideas[0]!.lessons;
        expect(yield* Effect.flip(knowledge.joinIdeas({ lessons }))).toMatchObject({
          _tag: "LearnStorageError",
          operation: "read",
        });
        NodeFS.rmdirSync(linksFile);
        NodeFS.renameSync(`${linksFile}.kept`, linksFile);

        writeText(knowledgeDir, "links.json", "not json");
        const damaged = yield* knowledge.get({ live: false });
        expect(damaged).toMatchObject({ ideas: [], areIdeasDamaged: true });
        expect(NodeFS.readdirSync(knowledgeDir)).toEqual([
          "courses",
          expect.stringMatching(/^links\.corrupt\.\d+\.json$/),
        ]);
      }).pipe(Effect.provide(makeLayer(home)));

      writeText(knowledgeDir, "links.json", "not json");
      yield* Effect.gen(function* () {
        const knowledge = yield* LearnKnowledge.LearnKnowledge;
        const { suggestions } = yield* knowledge.get({ live: true });
        expect(yield* Effect.flip(knowledge.keepApart(suggestions[0]!))).toMatchObject({
          _tag: "LearnStorageError",
        });
        expect(NodeFS.readFileSync(NodePath.join(knowledgeDir, "links.json"), "utf8")).toBe(
          "not json",
        );
      }).pipe(Effect.provide(makeLayer(home, layerWithoutBackups)));
    }).pipe(Effect.scoped),
  );

  it.live("never brings back a deleted course, or an older look at one", () =>
    Effect.gen(function* () {
      const folder = yield* temporaryFolder;
      const root = NodePath.join(folder, "course");
      yield* Effect.gen(function* () {
        const store = yield* LearnKnowledgeStore.LearnKnowledgeStore;
        const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
        const course = { courseUid: "one", workspaceRoot: root };
        yield* register("one", root);
        const entry = (title: string) => () => ({
          version: 1 as const,
          courseUid: "one",
          courseId: "one",
          title,
          source: "available" as const,
          readAt: AT,
          chapters: [],
          lessons: [],
        });

        const slow = yield* store.beginLook;
        yield* store.saveCourse(yield* store.beginLook, course, entry("Newer"));
        yield* store.saveCourse(slow, course, entry("Older"));
        expect((yield* store.getCourse("one"))?.title).toBe("Newer");

        const whileDeleting = yield* store.beginLook;
        yield* registry.modify(() => Effect.succeed({ next: [], result: undefined }));
        yield* store.removeCourse("one");
        yield* store.saveCourse(whileDeleting, course, entry("Back"));
        expect(yield* store.getCourse("one")).toBeUndefined();
      }).pipe(Effect.provide(makeLayer(NodePath.join(folder, "home"))));
    }).pipe(Effect.scoped),
  );

  const openChapter = Effect.fn("test.openChapter")(function* (
    options?: Parameters<typeof writeChapter>[2],
  ) {
    const folder = yield* temporaryFolder;
    const [old, fresh] = [NodePath.join(folder, "old"), NodePath.join(folder, "fresh")];
    writeCourse(old, "old");
    writeText(old, ".heurel-learn/progress/old.json", progressWithSecrets);
    writeChapter(fresh, "fresh", options);
    const services = yield* Layer.build(makeLayer(NodePath.join(folder, "home")));
    const knowledge = Context.get(services, LearnKnowledge.LearnKnowledge);
    const learn = Context.get(services, LearnService.LearnService);
    yield* register("old", old).pipe(Effect.provide(services));
    yield* register("fresh", fresh).pipe(Effect.provide(services));
    const at = (nodeSlug: string) => ({ workspaceRoot: fresh, courseUid: "fresh", nodeSlug });
    const pair = [
      { courseUid: "old", slug: "loops" },
      { courseUid: "fresh", slug: "loops" },
    ];
    const offerFor = (nodeSlug: string) =>
      Effect.map(knowledge.getKnownIdeas(at(nodeSlug)), ({ offer }) => offer);
    const checkOffer = Effect.map(offerFor("loops"), (offer) => {
      if (offer?._tag !== "Check") throw new Error(`Expected a check, got ${offer?._tag}`);
      return offer;
    });
    const answer = (
      offer: LearnKnownIdeaCheck,
      { choice = 0, unassisted = true }: { choice?: number; unassisted?: boolean } = {},
    ) =>
      knowledge.submitKnownIdeas({
        ...at("loops"),
        source: offer.source,
        sampleRevision: offer.sampleRevision,
        answers: offer.questions.map(({ nodeSlug, questionId }, index) => ({
          nodeSlug,
          questionId,
          selectedIndices: [index === 0 ? choice : 0],
        })),
        unassisted,
      });
    const nodes = Effect.map(learn.getTree({ workspaceRoot: fresh }), (tree) =>
      Object.fromEntries(
        tree.nodes.map((node) => [
          node.slug,
          node.testedOut === true ? "tested out" : node.readAt === undefined ? "open" : "read",
        ]),
      ),
    );
    return { answer, checkOffer, fresh, knowledge, learn, nodes, offerFor, old, pair };
  });
  const NOTHING = { fix: "open", loops: "open", late: "open", "check-in": "open" };

  it.live("asks about the same title, then lets one check-in stand for one known article", () =>
    Effect.gen(function* () {
      const course = yield* openChapter();
      const ask = yield* course.offerFor("loops");
      expect(ask).toMatchObject({
        _tag: "Ask",
        lesson: { courseUid: "fresh", courseTitle: "Course fresh" },
        others: [{ courseUid: "old", courseTitle: "Course old" }],
      });
      yield* course.knowledge.joinIdeas({ lessons: course.pair });
      const offer = yield* course.checkOffer;
      expect(offer).toMatchObject({
        source: { courseUid: "old", slug: "loops" },
        shownInTitle: "Fix a loop",
        checkInTitle: "Check-in",
        checkInCounts: true,
      });
      expect(offer.questions.map(({ questionId }) => questionId)).toEqual(QUESTIONS);
      expect(JSON.stringify(offer)).not.toMatch(/correctIndices|Yes is right/);

      expect(yield* course.answer(offer, { choice: 1 })).toEqual({ _tag: "Failed" });
      expect(yield* course.answer(offer, { unassisted: false })).toEqual({ _tag: "Failed" });
      expect(yield* course.nodes).toEqual(NOTHING);

      expect(yield* course.answer(offer)).toMatchObject({ _tag: "Passed", checkInCounted: true });
      expect(yield* course.nodes).toEqual({ ...NOTHING, loops: "read", "check-in": "tested out" });
      expect(yield* course.offerFor("loops")).toBeUndefined();
      expect(yield* course.answer(offer)).toEqual({ _tag: "Changed" });
      const { courses } = yield* course.knowledge.get({ live: true });
      const states = courses.find(({ courseUid }) => courseUid === "fresh")?.lessons;
      expect(states?.find(({ slug }) => slug === "loops")?.state).toBe("read");
    }).pipe(Effect.scoped),
  );

  it.live("leaves a locked check-in for later, and saves nothing once it is unlocked", () =>
    Effect.gen(function* () {
      const course = yield* openChapter({ checkInNeeds: "fix" });
      yield* course.offerFor("loops");
      yield* course.knowledge.joinIdeas({ lessons: course.pair });
      const promised = yield* course.checkOffer;
      expect(promised.checkInCounts).toBe(false);
      const passed = JSON.parse(progressWithSecrets).nodes.fix;
      writeChapter(course.fresh, "fresh", { checkInNeeds: "fix", nodes: { fix: passed } });
      expect(yield* course.answer(promised)).toEqual({ _tag: "Changed" });
      expect((yield* course.checkOffer).checkInCounts).toBe(true);

      writeChapter(course.fresh, "fresh", { checkInNeeds: "fix" });
      expect(yield* course.answer(yield* course.checkOffer)).toMatchObject({
        _tag: "Passed",
        checkInCounted: false,
      });
      expect(yield* course.nodes).toEqual({ ...NOTHING, loops: "read" });
    }).pipe(Effect.scoped),
  );

  it.live("saves nothing when the reason for the offer is gone", () =>
    Effect.gen(function* () {
      const course = yield* openChapter();
      yield* course.offerFor("loops");
      yield* course.knowledge.joinIdeas({ lessons: course.pair });
      const offer = yield* course.checkOffer;

      NodeFS.renameSync(course.old, `${course.old}-unplugged`);
      expect(yield* course.answer(offer)).toEqual({ _tag: "SourceUnavailable" });
      NodeFS.renameSync(`${course.old}-unplugged`, course.old);

      const progressFile = ".heurel-learn/progress/old.json";
      writeText(course.old, progressFile, JSON.stringify({ version: 1, nodes: {} }));
      expect(yield* course.answer(offer)).toEqual({ _tag: "Changed" });
      writeText(course.old, progressFile, progressWithSecrets);

      const other = `${course.fresh}-other`;
      writeChapter(other, "other");
      yield* course.learn.openCourse({ workspaceRoot: other });
      NodeFS.renameSync(course.fresh, `${course.fresh}-moved`);
      NodeFS.renameSync(other, course.fresh);
      expect(yield* course.offerFor("loops")).toBeUndefined();
      expect(yield* course.answer(offer)).toEqual({ _tag: "Changed" });
      expect(yield* course.nodes).toEqual(NOTHING);
      NodeFS.renameSync(course.fresh, other);
      NodeFS.renameSync(`${course.fresh}-moved`, course.fresh);

      const again = yield* course.checkOffer;
      const [lesson] = course.pair;
      yield* course.knowledge.separateIdea({ lesson: lesson!, lessons: course.pair });
      expect(yield* course.answer(again)).toEqual({ _tag: "Changed" });
      expect(yield* course.nodes).toEqual(NOTHING);
    }).pipe(Effect.scoped),
  );

  it.live("offers nothing for a passed check-in, a locked article or one after the check-in", () =>
    Effect.gen(function* () {
      const quizPass = { ...JSON.parse(progressWithSecrets).nodes.fix.lastCheck, verifier: "quiz" };
      const course = yield* openChapter();
      yield* course.offerFor("loops");
      yield* course.knowledge.joinIdeas({ lessons: course.pair });
      const offer = yield* course.checkOffer;
      for (const assisted of [false, true]) {
        const lastCheck = { ...quizPass, score: 1, ...(assisted ? { assisted } : {}) };
        writeChapter(course.fresh, "fresh", {
          nodes: { "check-in": { hintLevel: 0, lastCheck, checkHistory: [] } },
        });
        expect(yield* course.offerFor("loops")).toBeUndefined();
        expect(yield* course.answer(offer)).toEqual({ _tag: "Changed" });
        expect((yield* course.nodes).loops).toBe("open");
      }
      writeChapter(course.fresh, "fresh", { loopsNeeds: ["fix"] });
      expect(yield* course.offerFor("loops")).toBeUndefined();

      writeChapter(course.fresh, "fresh");
      expect(yield* course.offerFor("loops")).toBeDefined();
      yield* course.knowledge.separateIdea({ lesson: course.pair[1]!, lessons: course.pair });
      yield* course.knowledge.joinIdeas({
        lessons: [course.pair[0]!, { courseUid: "fresh", slug: "late" }],
      });
      expect(yield* course.offerFor("late")).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.live(
    "keeps every island where it is, from the first draft of a course to its last lesson",
    () =>
      Effect.gen(function* () {
        const folder = yield* temporaryFolder;
        const home = NodePath.join(folder, "home");
        const rootOf = (id: string) => NodePath.join(folder, id);
        for (const id of ["first", "second", "drafted"]) writeCourse(rootOf(id), id);
        writeText(rootOf("first"), ".heurel-learn/progress/first.json", progressWithSecrets);
        const draftOf = (id: string, phase: string, courseUid?: string) =>
          decodeDraft({
            id,
            revision: 1,
            phase,
            sources: [],
            linkedCourses: [],
            ...(courseUid === undefined
              ? {}
              : {
                  destination: {
                    courseUid,
                    courseId: courseUid,
                    projectId: "project",
                    workspaceRoot: rootOf(courseUid),
                  },
                }),
            createdAt: "2026-12-31T10:00:00.000Z",
            updatedAt: AT,
          });
        const spot = (one: { readonly x: number; readonly y: number; readonly color: number }) => ({
          x: one.x,
          y: one.y,
          color: one.color,
        });

        const before = yield* Effect.gen(function* () {
          const knowledge = yield* LearnKnowledge.LearnKnowledge;
          const drafts = yield* LearnDraftRepository.LearnDraftRepository;
          yield* register("first", rootOf("first"));
          yield* register("second", rootOf("second"));
          const alone = yield* knowledge.getLand({ live: true });
          expect(alone.courses[0]).toMatchObject({
            title: "Course first",
            island: { done: [1], mistakes: [1], links: [0, 1], written: 2, next: 0 },
          });

          // The server registers a course while its tutor still writes it.
          yield* register("drafted", rootOf("drafted"));
          yield* drafts.put(draftOf("draft", "generating", "drafted"));
          yield* drafts.put(draftOf("idea", "drafting"));
          const writing = yield* knowledge.getLand({ live: true });
          expect(writing.courses).toEqual(alone.courses);
          expect(writing.drafts.map(({ draftId }) => draftId)).toEqual(["draft", "idea"]);
          expect(spot(writing.drafts[0]!)).toEqual(alone.next);
          expect(writing.drafts[0]!.island?.places).toHaveLength(4);
          expect(JSON.stringify(writing)).not.toContain(SECRET);
          yield* drafts.put(draftOf("draft", "ready", "drafted"));
          return writing;
        }).pipe(Effect.provide(makeLayer(home)));

        // A restart in between, and the course has got one more lesson.
        const tree = JSON.parse(
          NodeFS.readFileSync(NodePath.join(rootOf("first"), "course/tree.json"), "utf8"),
        );
        tree.nodes.unshift({ slug: "start", title: "Start", kind: "article" });
        writeText(rootOf("first"), "course/tree.json", JSON.stringify(tree));
        yield* Effect.gen(function* () {
          const knowledge = yield* LearnKnowledge.LearnKnowledge;
          const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
          const saved = yield* knowledge.getLand({ live: false });
          const ready = saved.courses.find(({ courseUid }) => courseUid === "drafted")!;
          expect(spot(ready)).toEqual(spot(before.drafts[0]!));
          expect(ready.island?.places).toHaveLength(4);
          expect(saved.drafts.map(spot)).toEqual([spot(before.drafts[1]!)]);

          const grown = yield* knowledge.getLand({ live: true });
          const first = grown.courses.find(({ courseUid }) => courseUid === "first")!;
          expect(spot(first)).toEqual(spot(before.courses[0]!));
          expect(first.island!.places.slice(2)).toEqual(before.courses[0]!.island!.places);
          expect(first.island!.listKey).not.toBe(before.courses[0]!.island!.listKey);
          expect(spot(grown.courses.find(({ courseUid }) => courseUid === "drafted")!)).toEqual(
            spot(ready),
          );

          yield* registry.modify((entries) =>
            Effect.succeed({
              next: entries.filter(({ courseUid }) => courseUid !== "second"),
              result: undefined,
            }),
          );
          const left = yield* knowledge.getLand({ live: true });
          expect(left.courses.map(spot)).toEqual(
            grown.courses.filter(({ courseUid }) => courseUid !== "second").map(spot),
          );
        }).pipe(Effect.provide(makeLayer(home)));
      }).pipe(Effect.scoped),
  );
});
