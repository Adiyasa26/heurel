import { describe, expect, it } from "vite-plus/test";

import {
  prepareLearnTutorTurnForModelCapabilities,
  resolveModelImageInput,
} from "./learnModelCapabilities";

const models = [
  {
    slug: "text-only",
    aliases: ["Text-Only-Alias"],
    capabilities: { optionDescriptors: [], imageInput: false },
  },
  { slug: "vision", capabilities: { optionDescriptors: [], imageInput: true } },
];

describe("resolveModelImageInput", () => {
  it("matches a model by slug or by any alias, ignoring alias case", () => {
    expect(resolveModelImageInput(models, "text-only")).toBe(false);
    expect(resolveModelImageInput(models, "text-only-alias")).toBe(false);
    expect(resolveModelImageInput(models, " vision ")).toBe(true);
    expect(resolveModelImageInput(models, "missing")).toBeUndefined();
    expect(resolveModelImageInput(models, "")).toBeUndefined();
    expect(resolveModelImageInput(models, null)).toBeUndefined();
  });

  // useComposerSend composes these two for a Learn tutor turn.
  it("drops images for a text-only model selected by its alias", () => {
    const image = { type: "image" as const, name: "snap.jpg" };
    const file = { type: "file" as const, name: "notes.txt" };
    const prepared = prepareLearnTutorTurnForModelCapabilities({
      prompt: "Check this.",
      attachments: [image, file],
      imageInput: resolveModelImageInput(models, "text-only-alias"),
    });
    expect(prepared.droppedImages).toBe(1);
    expect(prepared.attachments).toEqual([file]);
    expect(prepared.prompt).toContain('Image attachment "snap.jpg" omitted');
  });
});
