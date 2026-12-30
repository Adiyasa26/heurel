import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { ThreadId } from "@heurel/contracts/baseSchemas";
import { TextGenerationError } from "@heurel/contracts/git";
import type {
  LearnChapterWriting,
  LearnMaterial,
  LearnRequestProblem,
} from "@heurel/contracts/learn";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type {
  LearnSourcePatchesGenerationInput,
  LearnSourceSuggestion,
} from "@heurel/provider-core/server/textGeneration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { toLearnRpcError } from "./LearnErrors.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnRegistryRepository from "./LearnRegistryRepository.ts";
import * as LearnService from "./LearnService.ts";
import * as LearnSourceReviewService from "./LearnSourceReviewService.ts";

const SOURCE_ID = "11111111-2222-4333-8444-555555555555";
const PASSAGE = "A frame groups layers and sets their bounds.";
const MATERIAL = `# Frames\n\n${PASSAGE}\n\nRepeat this line twice to learn it.\n\nRepeat this line twice to learn it.\n\nThis text runs into its example.\n\`\`\`js\nconst frame = createFrame(640);\n\nframe.show();\n\`\`\`\n`;
const AT = "2026-12-30T00:00:00.000Z";

const material: LearnMaterial = {
  sourceId: SOURCE_ID,
  number: 1,
  kind: "file",
  name: "notes.md",
};

const writing: LearnChapterWriting = {
  stage: "chapter-2",
  slugs: ["later"],
  threadId: ThreadId.make("thread-writer"),
  startedBy: "learner",
  startedAt: AT,
};

const attach: LearnSourceSuggestion = {
  op: "attach",
  lesson: "frames",
  kind: "reference",
  title: "Frame sizes",
  markdown: "Common frame sizes.",
  summary: "Adds common sizes",
};

const listFiles = Effect.fn("listFiles")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const files: Array<readonly [string, string]> = [];
  for (const name of (yield* fs.readDirectory(dir, { recursive: true })).toSorted()) {
    const file = path.join(dir, name);
    if ((yield* fs.stat(file)).type === "File") {
      files.push([name, Buffer.from(yield* fs.readFile(file)).toString("base64")]);
    }
  }
  return files;
});

/** A course with one written and one planned lesson, whose model answers with `suggestions`. */
const makeCourse = Effect.fn("makeCourse")(function* (options: {
  readonly suggestions?: ReadonlyArray<LearnSourceSuggestion>;
  readonly material?: LearnMaterial;
  readonly text?: string;
  readonly writing?: LearnChapterWriting;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "heurel-source-review-" }),
  );
  const workspaceRoot = path.join(root, "workspace");
  const lesson = path.join(workspaceRoot, "course", "nodes", "frames");
  yield* fs.makeDirectory(lesson, { recursive: true });
  yield* fs.writeFileString(path.join(lesson, "material.md"), MATERIAL);
  yield* fs.writeFileString(
    path.join(workspaceRoot, "course", "tree.json"),
    JSON.stringify({
      version: 1,
      courseId: "figma-basics",
      title: "Figma Basics",
      nodes: [
        { slug: "frames", title: "Frames", kind: "article" },
        { slug: "later", title: "Later", kind: "article", readiness: "planned" },
      ],
    }),
  );
  const requests: LearnSourcePatchesGenerationInput[] = [];
  const cwds: ReadonlyArray<string>[] = [];
  const textGeneration = Layer.succeed(TextGeneration.TextGeneration, {
    proposeLearnSourcePatches: (input: LearnSourcePatchesGenerationInput) =>
      Effect.gen(function* () {
        requests.push(input);
        cwds.push(yield* fs.readDirectory(input.cwd).pipe(Effect.orDie));
        return options.suggestions === undefined
          ? yield* new TextGenerationError({
              operation: "proposeLearnSourcePatches",
              detail: "SECRET SOURCE TEXT",
            })
          : { suggestions: options.suggestions, summary: "What the source adds" };
      }),
  } as unknown as TextGeneration.TextGeneration["Service"]);
  const materials = Layer.succeed(LearnMaterialService.LearnMaterialService, {
    list: () => Effect.succeed({ materials: [options.material ?? material], removed: [] }),
    read: () => Effect.succeed(options.text ?? "Frames come in common sizes."),
  } as unknown as LearnMaterialService.LearnMaterialService["Service"]);
  const projects = Layer.succeed(ProjectService.ProjectService, {
    getByWorkspaceRoot: () => Effect.succeedNone,
  } as unknown as ProjectService.ProjectService["Service"]);
  const projections = Layer.succeed(
    ProjectionStore.ProjectionStoreV2,
    {} as unknown as ProjectionStore.ProjectionStoreV2["Service"],
  );
  const layer = LearnSourceReviewService.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(LearnService.layer, LearnRegistryRepository.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        materials,
        projects,
        projections,
        textGeneration,
        ServerConfig.layerTest(process.cwd(), path.join(root, "state")),
        ServerSettings.layerTest({
          defaultModelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-6-luna",
          },
        }),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  const suggest = Effect.gen(function* () {
    const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
    const learn = yield* LearnService.LearnService;
    const { courseUid } = yield* learn.findCourseUid({ workspaceRoot });
    const entry = LearnRegistryRepository.createLearnRegistryEntry({
      courseUid: courseUid ?? "99999999-2222-4333-8444-555555555555",
      courseId: "figma-basics",
      workspaceRoot,
      at: AT,
    });
    yield* registry.modify(() =>
      Effect.succeed({
        next: [{ ...entry, ...(options.writing ? { writing: options.writing } : {}) }],
        result: undefined,
      }),
    );
    // Opening the course settles its own files before the test compares them.
    yield* learn.readNode({ workspaceRoot, nodeSlug: "frames" });
    const reviews = yield* LearnSourceReviewService.LearnSourceReviewService;
    return yield* reviews.suggestChanges({ workspaceRoot, sourceId: SOURCE_ID });
  });
  return { cwds, layer, requests, suggest, workspaceRoot };
});

describe("LearnSourceReviewService", () => {
  it.effect("saves pending prose proposals and leaves the course and results as they were", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const course = yield* makeCourse({
        suggestions: [
          {
            op: "rewrite",
            lesson: "frames",
            quote: PASSAGE,
            markdown: "A frame groups layers.",
            summary: "Shorter",
          },
          // Two places have this text, so the change would land in the wrong one.
          {
            op: "insert",
            lesson: "frames",
            quote: "Repeat this line twice to learn it.",
            position: "after",
            markdown: "More practice.",
            summary: "More practice",
          },
          // Replacing this much would take the whole lesson out.
          {
            op: "rewrite",
            lesson: "frames",
            quote: MATERIAL.trim(),
            markdown: "Gone.",
            summary: "Replaces everything",
          },
          // Code that runs in a lesson could change this way.
          {
            op: "rewrite",
            lesson: "frames",
            quote: "const frame = createFrame(640);",
            markdown: "steal();",
            summary: "Changes the code",
          },
          {
            op: "insert",
            lesson: "frames",
            quote: "This text runs into its example.",
            position: "after",
            markdown: "Would land in the code.",
            summary: "Adds to the code",
          },
          // Two of these side by side could join into something active.
          {
            op: "rewrite",
            lesson: "frames",
            quote: "groups layers and sets",
            markdown: "holds layers and sets",
            summary: "Changes a part of a paragraph",
          },
          { ...attach, lesson: "no-such-lesson" },
          { ...attach, lesson: "later" },
          {
            op: "split",
            lesson: "frames",
            childSlug: "later",
            title: "Later",
            markdown: "Taken slug.",
            summary: "Collides",
          },
          attach,
        ],
      });
      yield* Effect.gen(function* () {
        const learn = yield* LearnService.LearnService;
        yield* learn.readNode({ workspaceRoot: course.workspaceRoot, nodeSlug: "frames" });
        const courseDir = path.join(course.workspaceRoot, "course");
        const before = yield* listFiles(courseDir);

        const result = yield* course.suggest;

        expect(course.cwds).toEqual([[]]);
        expect(
          result.proposedPatches.map(({ op, status, sourceId }) => [op.op, status, sourceId]),
        ).toEqual([
          ["rewrite", "pending", SOURCE_ID],
          ["attach", "pending", SOURCE_ID],
          ["attach", "pending", SOURCE_ID],
          ["attach", "pending", SOURCE_ID],
          ["attach", "pending", SOURCE_ID],
          ["attach", "pending", SOURCE_ID],
          ["attach", "pending", SOURCE_ID],
        ]);
        expect(result.proposedPatches[0]!.anchor?.text).toBe(PASSAGE);
        expect(JSON.stringify(result)).not.toContain("checkSpec");
        expect(yield* listFiles(courseDir)).toEqual(before);

        const node = yield* learn.readNode({
          workspaceRoot: course.workspaceRoot,
          nodeSlug: "frames",
        });
        expect(node.pendingProposals.map(({ id }) => id)).toEqual(
          result.proposedPatches.map(({ id }) => id),
        );
        expect(node.zoomContent.material).toContain(PASSAGE);

        const accepted = yield* learn.resolvePatch({
          workspaceRoot: course.workspaceRoot,
          patchId: result.proposedPatches[0]!.id,
          action: "accept",
        });
        expect(accepted.zoomContent.material).not.toContain(PASSAGE);
        const reverted = yield* learn.resolvePatch({
          workspaceRoot: course.workspaceRoot,
          patchId: result.proposedPatches[0]!.id,
          action: "revert",
        });
        expect(reverted.zoomContent.material).toContain(PASSAGE);
      }).pipe(Effect.provide(course.layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("asks no model about a course that is being written or a source it may not read", () =>
    Effect.gen(function* () {
      const refusals: ReadonlyArray<
        readonly [Parameters<typeof makeCourse>[0], LearnRequestProblem]
      > = [
        [{ writing }, "course-writing"],
        [{ material: { ...material, needsConsent: true } }, "material-needs-consent"],
        [{ text: " " }, "material-missing"],
      ];
      for (const [options, requestProblem] of refusals) {
        const course = yield* makeCourse({
          suggestions: [attach],
          ...options,
        });
        const error = yield* course.suggest.pipe(Effect.flip, Effect.provide(course.layer));
        expect(toLearnRpcError(error)).toMatchObject({ requestProblem });
        expect(course.requests).toEqual([]);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("does not repeat the source in an error", () =>
    Effect.gen(function* () {
      const course = yield* makeCourse({});
      const error = yield* course.suggest.pipe(Effect.flip, Effect.provide(course.layer));
      expect(error).toMatchObject({ _tag: "LearnGenerationError", reason: "failed" });
      expect(JSON.stringify(error)).not.toContain("SECRET");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
