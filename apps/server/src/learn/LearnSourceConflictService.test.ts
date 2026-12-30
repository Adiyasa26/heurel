import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { LearnMaterial } from "@heurel/contracts/learn";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type {
  LearnSourceComparisonInput,
  LearnSourceDisagreement,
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
import * as LearnSourceConflictService from "./LearnSourceConflictService.ts";

const PDF_ID = "11111111-2222-4333-8444-555555555555";
const PAGE_ID = "22222222-2222-4333-8444-555555555555";
const AT = "2026-12-30T00:00:00.000Z";

const pdf: LearnMaterial = {
  sourceId: PDF_ID,
  number: 1,
  kind: "file",
  name: "manual.pdf",
  cut: true,
};
const page: LearnMaterial = {
  sourceId: PAGE_ID,
  number: 2,
  kind: "file",
  name: "Frames today",
  addedAt: "2026-12-01T00:00:00.000Z",
  page: {
    type: "html",
    url: "https://example.com/frames",
    site: "example.com",
    readAt: "2026-12-02T00:00:00.000Z",
  },
};
const TEXTS = new Map([
  // A PDF breaks its lines and pages in the middle of a sentence.
  [PDF_ID, "Frames\n\nA frame clips its\n\fcontent by default.\n"],
  [
    PAGE_ID,
    `Since the last version, a frame shows content outside its bounds. ${"More. ".repeat(3_000)}`,
  ],
]);

const disagreement = (
  a: Partial<LearnSourceDisagreement["a"]> = {},
  b: Partial<LearnSourceDisagreement["b"]> = {},
): LearnSourceDisagreement => ({
  topic: "Clipping",
  summary: "They describe another default.",
  a: {
    text: "File 1",
    quote: "A frame clips its content by default.",
    claim: "Frames clip.",
    ...a,
  },
  b: {
    text: "File 2",
    quote: "a frame shows content outside its bounds",
    claim: "Frames do not clip.",
    ...b,
  },
  lessons: ["frames", "no-such-lesson"],
});

/** A course with one written lesson and two sources, whose model answers with `answer`. */
const makeCourse = Effect.fn("makeCourse")(function* (answer: LearnSourceDisagreement[]) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.realPath(
    yield* fs.makeTempDirectoryScoped({ prefix: "heurel-source-conflict-" }),
  );
  const workspaceRoot = path.join(root, "workspace");
  const lesson = path.join(workspaceRoot, "course", "nodes", "frames");
  yield* fs.makeDirectory(lesson, { recursive: true });
  yield* fs.writeFileString(
    path.join(lesson, "material.md"),
    "# Frames\n\nA frame **never** clips its content unless you ask for it.\n",
  );
  yield* fs.writeFileString(
    path.join(workspaceRoot, "course", "tree.json"),
    JSON.stringify({
      version: 1,
      courseId: "figma-basics",
      title: "Figma Basics",
      nodes: [{ slug: "frames", title: "Frames", kind: "article" }],
    }),
  );
  const items = [pdf, page];
  const requests: LearnSourceComparisonInput[] = [];
  const cwds: ReadonlyArray<string>[] = [];
  const textGeneration = Layer.succeed(TextGeneration.TextGeneration, {
    compareLearnSources: (input: LearnSourceComparisonInput) =>
      Effect.gen(function* () {
        requests.push(input);
        cwds.push(yield* fs.readDirectory(input.cwd).pipe(Effect.orDie));
        return { conflicts: answer };
      }),
  } as unknown as TextGeneration.TextGeneration["Service"]);
  const materials = Layer.succeed(LearnMaterialService.LearnMaterialService, {
    list: () => Effect.sync(() => ({ materials: [...items], removed: [] })),
    read: (_owner: unknown, sourceId: string) => Effect.succeed(TEXTS.get(sourceId)),
  } as unknown as LearnMaterialService.LearnMaterialService["Service"]);
  const layer = LearnSourceConflictService.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(LearnService.layer, LearnRegistryRepository.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        materials,
        Layer.succeed(ProjectService.ProjectService, {
          getByWorkspaceRoot: () => Effect.succeedNone,
        } as unknown as ProjectService.ProjectService["Service"]),
        Layer.succeed(
          ProjectionStore.ProjectionStoreV2,
          {} as unknown as ProjectionStore.ProjectionStoreV2["Service"],
        ),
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
  const open = Effect.gen(function* () {
    const registry = yield* LearnRegistryRepository.LearnRegistryRepository;
    const learn = yield* LearnService.LearnService;
    const { courseUid } = yield* learn.findCourseUid({ workspaceRoot });
    const entry = LearnRegistryRepository.createLearnRegistryEntry({
      courseUid: courseUid ?? "99999999-2222-4333-8444-555555555555",
      courseId: "figma-basics",
      workspaceRoot,
      at: AT,
    });
    yield* registry.modify(() => Effect.succeed({ next: [entry], result: undefined }));
    return yield* LearnSourceConflictService.LearnSourceConflictService;
  });
  return { cwds, items, layer, open, requests, workspaceRoot };
});

describe("LearnSourceConflictService", () => {
  it.effect("keeps both quotes with their origins, and only the learner decides", () =>
    Effect.gen(function* () {
      const answer = [disagreement()];
      const course = yield* makeCourse(answer);
      yield* Effect.gen(function* () {
        const { workspaceRoot } = course;
        const service = yield* course.open;
        const compared = yield* service.compare({ workspaceRoot, sourceIds: [PDF_ID, PAGE_ID] });

        expect(course.cwds).toEqual([[]]);
        expect(course.requests[0]!.texts.map(({ ref }) => ref)).toEqual(["File 1", "File 2"]);
        expect(compared).toMatchObject({
          added: 1,
          cutTexts: [{ refId: PDF_ID }, { refId: PAGE_ID }],
          conflicts: [
            {
              resolution: "unresolved",
              affectedLessonSlugs: ["frames"],
              sideA: { refId: PDF_ID, label: "File 1", origin: "file" },
              sideB: { refId: PAGE_ID, origin: "page", site: "example.com" },
            },
          ],
        });
        const [conflict] = compared.conflicts;
        // This file was added before Heurel kept dates.
        expect(conflict!.sideA).not.toHaveProperty("date");
        expect(conflict!.sideB.date).toBe(page.page!.readAt);

        const id = { workspaceRoot, conflictId: conflict!.id };
        yield* service.resolve({ ...id, resolution: "prefer-b" });
        // The model quotes the same place a little longer, and the other way round.
        const { a, b } = disagreement({}, { quote: "a frame shows content outside its bounds." });
        answer[0] = { ...disagreement(), a: b, b: a };
        const again = yield* service.compare({ workspaceRoot, sourceIds: [PDF_ID, PAGE_ID] });
        expect(again.added).toBe(0);
        expect(again.conflicts.map(({ resolution }) => resolution)).toEqual(["prefer-b"]);

        yield* service.resolve({ ...id, resolution: "unresolved" });
        course.items.shift();
        const { conflicts } = yield* service.list({ workspaceRoot });
        expect(conflicts).toMatchObject([
          { resolution: "unresolved", sideA: { sourceRemoved: true } },
        ]);
        expect(conflicts[0]!.sideB).not.toHaveProperty("sourceRemoved");

        const missing = yield* service
          .resolve({ ...id, conflictId: "conflict-gone", resolution: "dismissed" })
          .pipe(Effect.flip);
        expect(toLearnRpcError(missing)).toMatchObject({ requestProblem: "conflict-missing" });
      }).pipe(Effect.provide(course.layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("compares one source with the lessons and drops quotes that no text has", () =>
    Effect.gen(function* () {
      const lesson = {
        text: "Lesson frames",
        quote: "A frame never clips its content unless you ask for it.",
      };
      const course = yield* makeCourse([
        disagreement({}, lesson),
        disagreement({ quote: "A frame always clips its content by default." }, lesson),
        disagreement({}, { ...lesson, quote: "A frame never clips … unless you ask for it." }),
        disagreement({}, { ...lesson, text: "Lesson elsewhere" }),
      ]);
      yield* Effect.gen(function* () {
        const service = yield* course.open;
        const { conflicts, lessons } = yield* service.compare({
          workspaceRoot: course.workspaceRoot,
          sourceIds: [PDF_ID],
        });
        expect(conflicts.map(({ sideB }) => [sideB.kind, sideB.refId, sideB.label])).toEqual([
          ["lesson", "frames", "Frames"],
        ]);
        expect(lessons).toEqual({ compared: 1, open: 1 });
        expect(conflicts[0]!.sideB).not.toHaveProperty("textChanged");

        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* fs.writeFileString(
          path.join(course.workspaceRoot, "course", "nodes", "frames", "material.md"),
          "# Frames\n\nA frame clips its content.\n",
        );
        const changed = yield* service.list({ workspaceRoot: course.workspaceRoot });
        expect(changed.conflicts).toMatchObject([{ sideB: { textChanged: true } }]);
      }).pipe(Effect.provide(course.layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("sends nothing to a model when one source may not be read", () =>
    Effect.gen(function* () {
      const course = yield* makeCourse([disagreement()]);
      course.items[1] = { ...page, needsConsent: true };
      const error = yield* Effect.gen(function* () {
        const service = yield* course.open;
        return yield* service
          .compare({ workspaceRoot: course.workspaceRoot, sourceIds: [PDF_ID, PAGE_ID] })
          .pipe(Effect.flip);
      }).pipe(Effect.provide(course.layer));
      expect(toLearnRpcError(error)).toMatchObject({ requestProblem: "material-needs-consent" });
      expect(course.requests).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
