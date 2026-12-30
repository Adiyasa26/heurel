import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { type LearnSelectionAnchor, LearnSlug } from "@heurel/contracts/learn";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import * as TextGenerationOperations from "@heurel/provider-core/server/textGenerationOperations";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { toLearnRpcError } from "./LearnErrors.ts";
import * as LearnProfileService from "./LearnProfileService.ts";
import * as LearnService from "./LearnService.ts";
import * as LearnSimplifyService from "./LearnSimplifyService.ts";

const MODEL_SELECTION = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" };
const PASSAGE = "The interval preceding replenishment, `lead_days`, necessitates anticipation.";
const CODE = "```ts\nconst wait = 4;\n```";
const FILLER = Array.from(
  { length: 20 },
  (_, at) => `Line ${at} says to count the boxes again.`,
).join("\n\n");
const MATERIAL = `# Lead\n\n${PASSAGE}\n\n${CODE}\n\n${FILLER}\n`;
const LEAD = LearnSlug.make("lead");

const anchorFor = (text: string): LearnSelectionAnchor => {
  const start = MATERIAL.indexOf(text);
  return { text, start, end: start + text.length, prefix: "", suffix: "" };
};

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspaceRoot = yield* fs.makeTempDirectoryScoped({ prefix: "heurel-simplify-course-" });
  const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "heurel-simplify-state-" });
  const write = Effect.fnUntraced(function* (file: string, contents: string) {
    const target = path.join(workspaceRoot, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, contents);
  });
  const tree = {
    version: 1,
    id: "stock-basics",
    title: "Stock basics",
    nodes: [
      { slug: LEAD, title: "Lead", kind: "practice", cognitiveType: "procedure", hasCheck: true },
    ],
  };
  yield* write("course/tree.json", JSON.stringify(tree));
  yield* write(`course/nodes/${LEAD}/material.md`, MATERIAL);

  const prompts: Array<string> = [];
  /** What the model makes of the passage it is given, in turn. The last one is used again. */
  const replies: Array<(passage: string) => string> = [];
  /** Runs while the model writes, before its answer. */
  const pause = { wait: Effect.void as Effect.Effect<void> };
  const answers = TextGenerationOperations.fromRunner("Test", (request) => {
    prompts.push(request.prompt);
    const passage = /<passage>\n([\s\S]*)\n<\/passage>/.exec(request.prompt)![1]!;
    const reply = replies.length > 1 ? replies.shift()! : replies[0]!;
    const decoded = TextGenerationOperations.decodeJsonReply(
      request,
      "Test",
      JSON.stringify({
        simplifiedMarkdown: reply(passage),
        hardTerms: [
          { term: "wait", definition: "The time until something comes." },
          { term: "absent", definition: "Not in the text." },
        ],
      }),
    );
    return Effect.andThen(pause.wait, decoded);
  });
  const layer = LearnSimplifyService.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(LearnService.layer, LearnProfileService.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        ServerConfig.layerTest(process.cwd(), stateDir),
        ServerSettings.layerTest({ defaultModelSelection: MODEL_SELECTION }),
        Layer.succeed(TextGeneration.TextGeneration, answers),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  return { layer, pause, prompts, replies, workspaceRoot, write };
});

const token = (passage: string) => /\[\[HEUREL_KEEP_[^\]]*\]\]/.exec(passage)![0];
const good = (passage: string) => `The wait before new stock comes is ${token(passage)}.`;

const problemOf = <A, R>(effect: Effect.Effect<A, Parameters<typeof toLearnRpcError>[0], R>) =>
  Effect.map(Effect.flip(effect), (error) => toLearnRpcError(error).requestProblem);

describe("LearnSimplifyService", () => {
  it.effect("keeps one simpler version of a part, asks once, and leaves the course alone", () =>
    Effect.gen(function* () {
      const { layer, prompts, replies, workspaceRoot, write } = yield* setup;
      yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const simplify = yield* LearnSimplifyService.LearnSimplifyService;
        const file = path.join(workspaceRoot, `course/nodes/${LEAD}/material.md`);
        const input = {
          workspaceRoot,
          nodeSlug: LEAD,
          scope: "paragraph",
          anchor: anchorFor(PASSAGE),
          modelSelection: MODEL_SELECTION,
        } as const;
        replies.push(good);
        const made = yield* simplify.simplifyPassage(input);
        expect(made).toMatchObject({
          active: true,
          simplifiedMarkdown: "The wait before new stock comes is `lead_days`.",
          hardTerms: [{ term: "wait" }],
        });

        yield* simplify.setSimplificationActive({
          workspaceRoot,
          simplificationId: made.id,
          active: false,
        });
        expect(yield* simplify.listSimplifications(input)).toEqual([{ ...made, active: false }]);
        expect(yield* simplify.simplifyPassage(input)).toEqual(made);
        expect(prompts).toHaveLength(1);
        expect(yield* simplify.simplifyPassage({ ...input, regenerate: true })).toMatchObject({
          id: made.id,
        });
        expect(prompts).toHaveLength(2);
        expect(yield* fs.readFileString(file)).toBe(MATERIAL);

        yield* write(`course/nodes/${LEAD}/material.md`, MATERIAL.replace(PASSAGE, "New text."));
        expect(yield* simplify.listSimplifications(input)).toEqual([]);
        yield* write(`course/nodes/${LEAD}/material.md`, MATERIAL);
        yield* simplify.deleteSimplification({ workspaceRoot, simplificationId: made.id });
        expect(yield* simplify.listSimplifications(input)).toEqual([]);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses too much text, code alone, and text that overlaps, before asking", () =>
    Effect.gen(function* () {
      const { layer, prompts, replies, workspaceRoot } = yield* setup;
      yield* Effect.gen(function* () {
        const simplify = yield* LearnSimplifyService.LearnSimplifyService;
        const ask = (text: string, scope: "paragraph" | "section") =>
          simplify.simplifyPassage({
            workspaceRoot,
            nodeSlug: LEAD,
            scope,
            anchor: anchorFor(text),
            modelSelection: MODEL_SELECTION,
          });
        expect(yield* problemOf(ask(MATERIAL.trimEnd(), "section"))).toBe(
          "simplify-scope-too-large",
        );
        expect(yield* problemOf(ask(CODE, "section"))).toBe("simplify-nothing-to-rewrite");
        expect(prompts).toEqual([]);
        replies.push(good);
        yield* ask(PASSAGE, "paragraph");
        expect(yield* problemOf(ask(`${PASSAGE}\n\n${CODE}`, "section"))).toBe("simplify-overlap");
        expect(prompts).toHaveLength(1);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("stores nothing for a part that changed or went while the model wrote", () =>
    Effect.gen(function* () {
      const { layer, pause, replies, workspaceRoot, write } = yield* setup;
      yield* Effect.gen(function* () {
        const simplify = yield* LearnSimplifyService.LearnSimplifyService;
        const input = {
          workspaceRoot,
          nodeSlug: LEAD,
          scope: "paragraph",
          anchor: anchorFor(PASSAGE),
          modelSelection: MODEL_SELECTION,
        } as const;
        /** Makes a request, and does something else before the model answers it. */
        const during = Effect.fnUntraced(function* <A, E, R>(
          request: typeof input & { readonly regenerate?: boolean },
          meanwhile: Effect.Effect<A, E, R>,
        ) {
          const asked = yield* Deferred.make<void>();
          const answer = yield* Deferred.make<void>();
          pause.wait = Effect.andThen(Deferred.succeed(asked, undefined), Deferred.await(answer));
          const running = yield* Effect.forkChild(simplify.simplifyPassage(request));
          yield* Deferred.await(asked);
          pause.wait = Effect.void;
          yield* meanwhile;
          yield* Deferred.succeed(answer, undefined);
          return Fiber.join(running);
        });
        const file = `course/nodes/${LEAD}/material.md`;
        replies.push(good);
        const gone = yield* during(input, write(file, MATERIAL.replace(PASSAGE, "New text.")));
        expect(yield* problemOf(gone)).toBe("anchor-unresolved");
        yield* write(file, MATERIAL);
        expect(yield* simplify.listSimplifications(input)).toEqual([]);

        let section = "";
        const overlapping = yield* during(
          input,
          Effect.gen(function* () {
            replies.splice(0, 1, (passage) => passage);
            const anchor = anchorFor(`${PASSAGE}\n\n${CODE}`);
            section = (yield* simplify.simplifyPassage({ ...input, scope: "section", anchor })).id;
            replies.splice(0, 1, good);
          }),
        );
        expect(yield* problemOf(overlapping)).toBe("simplify-overlap");
        yield* simplify.deleteSimplification({ workspaceRoot, simplificationId: section });

        const { id: simplificationId } = yield* simplify.simplifyPassage(input);
        const again = { ...input, regenerate: true };
        const hidden = yield* during(
          again,
          simplify.setSimplificationActive({ workspaceRoot, simplificationId, active: false }),
        );
        expect(yield* hidden).toMatchObject({ id: simplificationId, active: false });
        const removed = yield* during(
          again,
          simplify.deleteSimplification({ workspaceRoot, simplificationId }),
        );
        expect(toLearnRpcError(yield* Effect.flip(removed)).message).toBe(
          "This simpler version is gone. Reopen the lesson.",
        );
        expect(yield* simplify.listSimplifications(input)).toEqual([]);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("asks once more when the model breaks a kept part, then stores nothing", () =>
    Effect.gen(function* () {
      const { layer, prompts, replies, workspaceRoot } = yield* setup;
      yield* Effect.gen(function* () {
        const simplify = yield* LearnSimplifyService.LearnSimplifyService;
        const input = {
          workspaceRoot,
          nodeSlug: LEAD,
          scope: "paragraph",
          anchor: anchorFor(PASSAGE),
          modelSelection: MODEL_SELECTION,
        } as const;
        replies.push(() => "The wait before new stock comes.");
        const error = toLearnRpcError(yield* Effect.flip(simplify.simplifyPassage(input)));
        expect(error.message).toBe("This part could not be made simpler. Try again.");
        expect(prompts).toHaveLength(2);
        expect(yield* simplify.listSimplifications(input)).toEqual([]);

        replies.splice(0, 1, () => "Lost.", good);
        expect((yield* simplify.simplifyPassage(input)).simplifiedMarkdown).toContain(
          "`lead_days`",
        );
        expect(prompts).toHaveLength(4);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
