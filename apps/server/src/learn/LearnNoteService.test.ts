import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { type LearnSelectionAnchor, LearnSlug } from "@heurel/contracts/learn";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import * as TextGenerationOperations from "@heurel/provider-core/server/textGenerationOperations";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { toLearnRpcError } from "./LearnErrors.ts";
import * as LearnNoteService from "./LearnNoteService.ts";
import * as LearnProfileService from "./LearnProfileService.ts";
import * as LearnService from "./LearnService.ts";

const MODEL_SELECTION = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" };
const PASSAGE = "Lead is the time before you need it.";
const MATERIAL = `# Lead\n\nBuy early.\n\n${PASSAGE}\n\nCount backwards.\n`;
const FAKE_KEY = `sk-ant-api03-${"a1B2c3D4e5".repeat(9)}`;
const ANSWER = "It is the wait between the order and the delivery.";
const OPEN = LearnSlug.make("lead");
const LOCKED = LearnSlug.make("stock");

const anchorFor = (text: string, material = MATERIAL): LearnSelectionAnchor => {
  const start = material.indexOf(text);
  const end = start + text.length;
  return {
    text,
    start,
    end,
    prefix: material.slice(Math.max(0, start - 32), start),
    suffix: material.slice(end, end + 32),
  };
};

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const workspaceRoot = yield* fs.makeTempDirectoryScoped({ prefix: "heurel-notes-course-" });
  const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "heurel-notes-state-" });
  const write = Effect.fnUntraced(function* (file: string, contents: string) {
    const target = path.join(workspaceRoot, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, contents);
  });
  yield* write(
    "course/tree.json",
    JSON.stringify({
      version: 1,
      id: "stock-basics",
      title: "Stock basics",
      nodes: [
        { slug: OPEN, title: "Lead", kind: "practice", cognitiveType: "procedure", hasCheck: true },
        {
          slug: LOCKED,
          title: "Stock",
          kind: "practice",
          cognitiveType: "procedure",
          hasCheck: true,
          prerequisites: [OPEN],
        },
      ],
    }),
  );
  yield* write(`course/nodes/${OPEN}/material.md`, MATERIAL);
  yield* write(`course/nodes/${LOCKED}/material.md`, MATERIAL);

  const asked: Array<TextGeneration.LearnMarginAnswerInput & { readonly files: number }> = [];
  const answers = TextGenerationOperations.fromRunner("Test", (request) =>
    TextGenerationOperations.decodeJsonReply(request, "Test", JSON.stringify({ answer: ANSWER })),
  );
  const layer = LearnNoteService.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(LearnService.layer, LearnProfileService.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        ServerConfig.layerTest(process.cwd(), stateDir),
        ServerSettings.layerTest({ defaultModelSelection: MODEL_SELECTION }),
        Layer.succeed(TextGeneration.TextGeneration, {
          ...answers,
          answerLearnMarginQuestion: (input) =>
            Effect.gen(function* () {
              const files = yield* fs.readDirectory(input.cwd).pipe(Effect.orDie);
              asked.push({ ...input, files: files.length });
              return yield* answers.answerLearnMarginQuestion(input);
            }),
        }),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );
  /** Every text below a folder, so a test can say that something is nowhere in it. */
  const textIn = Effect.fnUntraced(function* (folder: string) {
    const files = yield* fs.readDirectory(folder, { recursive: true });
    const texts = yield* Effect.forEach(files, (file) =>
      fs.readFileString(path.join(folder, file)).pipe(Effect.orElseSucceed(() => "")),
    );
    return texts.join("\n");
  });
  return { asked, layer, stateDir, textIn, workspaceRoot, write };
});

const problemOf = <A, R>(effect: Effect.Effect<A, Parameters<typeof toLearnRpcError>[0], R>) =>
  Effect.map(Effect.flip(effect), (error) => toLearnRpcError(error).requestProblem);

describe("LearnNoteService", () => {
  it.effect("keeps every private note that is saved at the same time in a new course", () =>
    Effect.gen(function* () {
      const { layer, workspaceRoot } = yield* setup;
      yield* Effect.gen(function* () {
        const notes = yield* LearnNoteService.LearnNoteService;
        const bodies = ["one", "two", "three"];
        yield* Effect.forEach(
          bodies,
          (body) => notes.createNote({ workspaceRoot, nodeSlug: OPEN, body, isPrivate: true }),
          { concurrency: "unbounded" },
        );
        expect(yield* notes.listNotes({ workspaceRoot })).toHaveLength(bodies.length);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a private note out of the course folder, through moves and a crash", () =>
    Effect.gen(function* () {
      const { layer, stateDir, textIn, workspaceRoot, write } = yield* setup;
      yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const notes = yield* LearnNoteService.LearnNoteService;
        const body = "I mix this up with safety stock";
        const note = yield* notes.createNote({
          workspaceRoot,
          nodeSlug: OPEN,
          anchor: anchorFor(PASSAGE),
          body,
          isPrivate: true,
        });
        expect(yield* textIn(workspaceRoot)).not.toContain(body);
        expect(yield* textIn(stateDir)).toContain(body);

        yield* notes.setNotePrivacy({ workspaceRoot, noteId: note.id, isPrivate: false });
        const sharedFile = path.join(
          workspaceRoot,
          ".heurel-learn/overlay/stock-basics/margin-notes.json",
        );
        const shared = yield* fs.readFileString(sharedFile);
        expect(shared).toContain(body);
        expect(yield* textIn(stateDir)).not.toContain(body);

        yield* notes.setNotePrivacy({ workspaceRoot, noteId: note.id, isPrivate: true });
        expect(yield* textIn(workspaceRoot)).not.toContain(body);

        // As after a crash between the two writes of the last move.
        yield* write(".heurel-learn/overlay/stock-basics/margin-notes.json", shared);
        const listed = yield* notes.listNotes({ workspaceRoot });
        expect(listed.map(({ id, isPrivate }) => ({ id, isPrivate }))).toEqual([
          { id: note.id, isPrivate: true },
        ]);
        expect(yield* textIn(workspaceRoot)).not.toContain(body);

        yield* notes.deleteNote({ workspaceRoot, noteId: note.id });
        expect(yield* notes.listNotes({ workspaceRoot })).toEqual([]);
        expect(yield* textIn(stateDir)).not.toContain(body);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("removes a note that an older course id still has, and no other note there", () =>
    Effect.gen(function* () {
      const { layer, textIn, workspaceRoot, write } = yield* setup;
      yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const learn = yield* LearnService.LearnService;
        const notes = yield* LearnNoteService.LearnNoteService;
        const overlayOf = (courseId: string) =>
          `.heurel-learn/overlay/${courseId}/margin-notes.json`;
        const create = (body: string) =>
          notes.createNote({ workspaceRoot, nodeSlug: OPEN, body, isPrivate: false });
        const first = yield* create("I mix this up with safety stock");
        const shared = yield* fs.readFileString(
          path.join(workspaceRoot, overlayOf("stock-basics")),
        );
        yield* notes.setNotePrivacy({ workspaceRoot, noteId: first.id, isPrivate: true });
        // As a course that was separated before Heurel removed these copies.
        yield* write(overlayOf("older-id"), shared);
        const onlyThere = { ...first, id: "note-only-there", body: "Nobody else has this" };
        yield* write(
          overlayOf("oldest-id"),
          JSON.stringify({ version: 1, notes: [first, onlyThere] }),
        );

        yield* write(overlayOf("broken-id"), "{");

        const listed = yield* notes.listNotes({ workspaceRoot });
        expect(listed).toEqual([expect.objectContaining({ id: first.id, isPrivate: true })]);
        const inFolder = yield* textIn(workspaceRoot);
        expect(inFolder).not.toContain(first.body);
        expect(inFolder).toContain(onlyThere.body);

        // Nobody knows what the broken file holds, so only a note that has to leave the folder waits.
        const second = yield* create("Fridays sell out");
        const refused = yield* Effect.flip(
          notes.setNotePrivacy({ workspaceRoot, noteId: second.id, isPrivate: true }),
        );
        expect(refused._tag).toBe("LearnStorageError");
        yield* fs.remove(path.join(workspaceRoot, overlayOf("broken-id")));

        // As a read that began before the course was separated and got its id from here.
        const { workspace } = yield* learn.readNoteCourse({ workspaceRoot });
        yield* Effect.flip(learn.dropMarginNoteCopies(workspace, "older-id", [second]));
        expect((yield* notes.listNotes({ workspaceRoot })).map(({ id }) => id)).toContain(
          second.id,
        );
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("moves a journal entry out of the course folder and back, whole", () =>
    Effect.gen(function* () {
      const { layer, stateDir, textIn, workspaceRoot, write } = yield* setup;
      yield* Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const learn = yield* LearnService.LearnService;
        const notes = yield* LearnNoteService.LearnNoteService;
        const journalFile = path.join(workspaceRoot, ".heurel-learn/journal.md");
        const text = `I sell out on Fridays. ${"x".repeat(1_969)} the end`;
        expect(text).toHaveLength(2_000);
        // The tutor writes the entry first, and the learner accepts it.
        const proposal = yield* learn.proposeJournal({
          workspaceRoot,
          kind: "insight",
          text,
          nodeSlug: OPEN,
        });
        // As after the course got another id: the file of the older one stays, and is not answered.
        yield* write(
          ".heurel-learn/overlay/older-id/journal-proposals.json",
          JSON.stringify({ version: 1, proposals: [proposal] }),
        );
        yield* learn.appendJournal({
          workspaceRoot,
          proposalId: proposal.id,
          kind: "insight",
          text,
          nodeSlug: OPEN,
        });
        yield* learn.appendJournal({ workspaceRoot, kind: "mission", text: "Never run out" });
        const before = yield* notes.getNotebook({ workspaceRoot });
        expect(before).toMatchObject({
          courseTitle: "Stock basics",
          items: [
            { kind: "journal", body: "Never run out" },
            { kind: "journal", body: text, nodeSlug: OPEN, isPrivate: false },
          ],
        });
        const noteId = before.items[1]!.id;
        const shared = yield* fs.readFileString(journalFile);

        yield* notes.setNotePrivacy({ workspaceRoot, noteId, isPrivate: true });
        expect(yield* textIn(workspaceRoot)).not.toContain("I sell out");
        expect(yield* textIn(stateDir)).toContain(text);
        const seenByTutor = JSON.stringify([
          yield* learn.getTree({ workspaceRoot }),
          yield* learn.readNode({ workspaceRoot, nodeSlug: OPEN }),
        ]);
        expect(seenByTutor).toContain("Never run out");
        expect(seenByTutor).not.toContain("I sell out");
        expect(yield* notes.listNotes({ workspaceRoot })).toEqual([]);

        // As after a crash before the entry left the journal.
        yield* write(".heurel-learn/journal.md", shared);
        expect((yield* learn.getTree({ workspaceRoot })).journal).toMatchObject([
          { text: "Never run out" },
        ]);
        const settled = yield* notes.getNotebook({ workspaceRoot });
        expect(settled.items).toHaveLength(2);
        expect(settled.items[1]).toMatchObject({ id: noteId, isPrivate: true });
        expect(yield* textIn(workspaceRoot)).not.toContain("I sell out");

        // The same, and then the learner edited what was left in the file.
        yield* write(".heurel-learn/journal.md", shared.replace("Fridays", "Mondays"));
        const rescued = (yield* notes.getNotebook({ workspaceRoot })).items.filter(
          ({ isPrivate }) => isPrivate,
        );
        expect(rescued).toHaveLength(2);
        expect(yield* textIn(workspaceRoot)).not.toContain("Mondays");
        const edited = rescued.find(({ id }) => id !== noteId)!;
        expect(edited).toMatchObject({ body: text.replace("Fridays", "Mondays") });
        yield* notes.deleteNote({ workspaceRoot, noteId: edited.id });

        // Too long to keep whole, so nothing is removed and the learner hears of it.
        const tooLong = shared.replace("Fridays", "Fridays and Mondays");
        yield* write(".heurel-learn/journal.md", tooLong);
        const unfinished = yield* notes.getNotebook({ workspaceRoot });
        expect(unfinished.isMoveUnfinished).toBe(true);
        expect(unfinished.items).toHaveLength(2);
        expect(yield* fs.readFileString(journalFile)).toBe(tooLong);
        yield* write(".heurel-learn/journal.md", shared);

        yield* notes.setNotePrivacy({ workspaceRoot, noteId, isPrivate: false });
        expect(yield* textIn(stateDir)).not.toContain("I sell out");
        expect((yield* learn.getTree({ workspaceRoot })).journal).toMatchObject([
          { text: "Never run out" },
          { id: noteId, kind: "insight", text, nodeSlug: OPEN },
        ]);

        // Text written by hand below an entry belongs to it, and a private note cannot hold it all.
        yield* fs.writeFileString(
          journalFile,
          `${yield* fs.readFileString(journalFile)}\nAnd more.\n`,
        );
        expect(
          yield* problemOf(notes.setNotePrivacy({ workspaceRoot, noteId, isPrivate: true })),
        ).toBe("journal-entry-not-whole");
        expect(yield* fs.readFileString(journalFile)).toContain("And more.");

        yield* notes.deleteNote({ workspaceRoot, noteId });
        expect((yield* notes.getNotebook({ workspaceRoot })).items).toMatchObject([
          { body: "Never run out" },
        ]);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("lists a note where its passage is now", () =>
    Effect.gen(function* () {
      const { layer, workspaceRoot, write } = yield* setup;
      yield* Effect.gen(function* () {
        const notes = yield* LearnNoteService.LearnNoteService;
        const add = (passage: string) =>
          notes.createNote({
            workspaceRoot,
            nodeSlug: OPEN,
            anchor: anchorFor(passage),
            body: passage,
            isPrivate: passage === PASSAGE,
          });
        yield* add(PASSAGE);
        yield* add("Buy early.");
        const bodies = Effect.map(notes.getNotebook({ workspaceRoot }), ({ items }) =>
          items.map((item) => (item.kind === "note" ? item.body : item.kind)),
        );
        expect(yield* bodies).toEqual(["Buy early.", PASSAGE]);
        yield* write(
          `course/nodes/${OPEN}/material.md`,
          `# Lead\n\n${PASSAGE}\n\nCount backwards.\n\nBuy early.\n`,
        );
        expect(yield* bodies).toEqual([PASSAGE, "Buy early."]);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("refuses a secret in a shared card and a locked lesson before any model is asked", () =>
    Effect.gen(function* () {
      const { asked, layer, textIn, workspaceRoot } = yield* setup;
      yield* Effect.gen(function* () {
        const notes = yield* LearnNoteService.LearnNoteService;
        const secret = {
          workspaceRoot,
          nodeSlug: OPEN,
          anchor: anchorFor(PASSAGE),
          question: `Why does ${FAKE_KEY} fail?`,
          modelSelection: MODEL_SELECTION,
        };
        expect(yield* problemOf(notes.askMarginQuestion(secret))).toBe("likely-secret");
        const simplified = { simplificationId: "simplified-1", text: FAKE_KEY, start: 0 };
        expect(
          yield* problemOf(notes.askMarginQuestion({ ...secret, question: "Why?", simplified })),
        ).toBe("likely-secret");
        expect(
          yield* problemOf(
            notes.askMarginQuestion({ ...secret, nodeSlug: LOCKED, question: "Why?" }),
          ),
        ).toBe("node-locked");
        expect(asked).toEqual([]);

        const kept = yield* notes.createNote({
          workspaceRoot,
          nodeSlug: OPEN,
          body: FAKE_KEY,
          isPrivate: true,
        });
        expect(
          yield* problemOf(
            notes.setNotePrivacy({ workspaceRoot, noteId: kept.id, isPrivate: false }),
          ),
        ).toBe("likely-secret");
        expect(yield* textIn(workspaceRoot)).not.toContain(FAKE_KEY);
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "asks from an empty folder, keeps private text with one provider, and stops at five",
    () =>
      Effect.gen(function* () {
        const { asked, layer, workspaceRoot } = yield* setup;
        yield* Effect.gen(function* () {
          const notes = yield* LearnNoteService.LearnNoteService;
          const input = {
            workspaceRoot,
            nodeSlug: OPEN,
            anchor: anchorFor(PASSAGE),
            modelSelection: MODEL_SELECTION,
          };
          const shared = yield* notes.askMarginQuestion({ ...input, question: "What is lead?" });
          expect(shared.turns.map(({ answer }) => answer)).toEqual([ANSWER]);
          expect(asked[0]).toMatchObject({
            passage: PASSAGE,
            priorTurns: [],
            allowCrossProviderFallback: true,
            files: 0,
          });
          expect(asked[0]!.cwd).not.toContain(workspaceRoot);

          let thread = yield* notes.askMarginQuestion({
            ...input,
            question: "First",
            isPrivate: true,
          });
          for (const question of ["Second", "Third", "Fourth", "Fifth"]) {
            // A follow-up cannot make the card public by leaving the flag out.
            thread = yield* notes.askMarginQuestion({ ...input, question, noteId: thread.id });
          }
          expect(thread.isPrivate).toBe(true);
          expect(asked.slice(1).every((call) => call.allowCrossProviderFallback === false)).toBe(
            true,
          );
          expect(asked.at(-1)!.priorTurns).toHaveLength(4);
          expect(
            yield* problemOf(
              notes.askMarginQuestion({ ...input, question: "Sixth", noteId: thread.id }),
            ),
          ).toBe("note-full");
          expect(asked).toHaveLength(6);

          // Another window made the card shared, and this one still shows it as private.
          const stale = yield* notes.askMarginQuestion({
            ...input,
            question: "One",
            isPrivate: true,
          });
          yield* notes.setNotePrivacy({ workspaceRoot, noteId: stale.id, isPrivate: false });
          expect(
            yield* problemOf(
              notes.askMarginQuestion({
                ...input,
                question: "Mine",
                noteId: stale.id,
                isPrivate: true,
              }),
            ),
          ).toBe("note-changed");
          expect(asked).toHaveLength(7);
        }).pipe(Effect.provide(layer));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect("keeps a note whose text is gone, and attaches it to a new passage", () =>
    Effect.gen(function* () {
      const { layer, workspaceRoot, write } = yield* setup;
      yield* Effect.gen(function* () {
        const notes = yield* LearnNoteService.LearnNoteService;
        const { id } = yield* notes.createNote({
          workspaceRoot,
          nodeSlug: OPEN,
          anchor: anchorFor(PASSAGE),
          body: "Ask the supplier",
          isPrivate: false,
        });
        const changed = MATERIAL.replace(PASSAGE, "Lead time is how long a delivery takes.");
        yield* write(`course/nodes/${OPEN}/material.md`, changed);
        expect(yield* notes.listNotes({ workspaceRoot, nodeSlug: OPEN })).toMatchObject([
          { id, orphaned: true, body: "Ask the supplier" },
        ]);
        yield* notes.reanchorNote({
          workspaceRoot,
          noteId: id,
          anchor: anchorFor("how long a delivery takes", changed),
        });
        const [attached] = yield* notes.listNotes({ workspaceRoot, nodeSlug: OPEN });
        expect(attached).toMatchObject({ id, anchor: { text: "how long a delivery takes" } });
        expect(attached?.orphaned).toBeUndefined();
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
