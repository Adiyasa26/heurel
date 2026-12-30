import { type LearnCreateDraftFromNotesInput, type LearnDraft } from "@heurel/contracts/learn";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";

import * as LearnDraftService from "./LearnDraftService.ts";
import { type LearnError, LearnInvalidRequestError } from "./LearnErrors.ts";
import * as LearnMaterialService from "./LearnMaterialService.ts";
import * as LearnNoteService from "./LearnNoteService.ts";

/** About 25,000 words, which a tutor still reads as one file. */
const MAX_BYTES = 100_000;

/** Starts a course draft that has notes of another course as its material. */
export class LearnNotesDraftService extends Context.Service<
  LearnNotesDraftService,
  {
    readonly createDraftFromNotes: (
      input: LearnCreateDraftFromNotesInput,
    ) => Effect.Effect<LearnDraft, LearnError>;
  }
>()("heurel/learn/LearnNotesDraftService") {}

const make = Effect.gen(function* () {
  const drafts = yield* LearnDraftService.LearnDraftService;
  const materials = yield* LearnMaterialService.LearnMaterialService;
  const notes = yield* LearnNoteService.LearnNoteService;
  const random = yield* SecureRandom.SecureRandom;

  const createDraftFromNotes: LearnNotesDraftService["Service"]["createDraftFromNotes"] = Effect.fn(
    "LearnNotesDraftService.createDraftFromNotes",
  )(function* (input) {
    const markdown = yield* notes.exportNotes(input);
    if (Buffer.byteLength(markdown, "utf8") > MAX_BYTES) {
      return yield* new LearnInvalidRequestError({ reason: "notes-too-long" });
    }
    const draftId = yield* Effect.orDie(random.uuidV4());
    // A draft without its notes would be an empty one that nobody asked for.
    return yield* Effect.acquireUseRelease(
      drafts.ensureDraft({ draftId, unsentTopic: input.topic }),
      () => materials.addText({ draftId, name: `${input.name}.md`, text: markdown }),
      (_, exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : drafts.deleteDraft({ draftId }).pipe(Effect.ignore({ log: true })),
    );
  });

  return LearnNotesDraftService.of({ createDraftFromNotes });
});

export const layer = Layer.effect(LearnNotesDraftService, make);
