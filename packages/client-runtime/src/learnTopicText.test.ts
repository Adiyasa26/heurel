import type { LearnMaterial } from "@heurel/contracts/learn";
import { describe, expect, it } from "vite-plus/test";

import {
  findLearnPageOffer,
  parseLearnFileHref,
  resolveLearnFileSource,
  formatLearnLessonReference,
  formatLearnMaterialReference,
  learnDraftTopicForDisplay,
  learnTopicFromText,
  learnTopicSourceIds,
} from "./learnTopicText.ts";

const file: LearnMaterial = {
  sourceId: "6f0c1c1e-5f0a-4a57-9a0e-0d5b7f6f2b11",
  kind: "file",
  name: "Divorce [Smith].pdf",
  number: 2,
};
const course: LearnMaterial = {
  sourceId: "0b7f4f39-22b4-4b0d-8f4a-7a1d2b9e6c55",
  kind: "course",
  name: "Camera basics",
  number: 3,
};

describe("learnTopicFromText", () => {
  it("names a file by its number, a course by its title, and a lesson with its course", () => {
    const lesson = formatLearnLessonReference(course, {
      slug: "exposure-triangle",
      title: "Exposure triangle",
    });
    const text = `Portraits using ${formatLearnMaterialReference(file)}\nand ${formatLearnMaterialReference(course)}, from ${lesson}`;

    expect(learnTopicFromText(text, [file, course])).toBe(
      'Portraits using File 2 and "Camera basics", from "Exposure triangle" ("Camera basics")',
    );
    expect([...learnTopicSourceIds(text)]).toEqual([file.sourceId, course.sourceId]);
    const fenced = ["```", formatLearnMaterialReference(file), "```", "~~~", lesson, "~~~"].join(
      "\n",
    );
    expect([learnTopicFromText(fenced, [file, course]), ...learnTopicSourceIds(fenced)]).toEqual([
      '``` File 2 ``` ~~~ "Exposure triangle" ("Camera basics") ~~~',
      file.sourceId,
      course.sourceId,
    ]);
    expect(learnDraftTopicForDisplay({ topicText: text })).toBe(
      "Portraits using Divorce Smith .pdf and Camera basics, from Exposure triangle",
    );
  });

  it("never lets the name of a removed file through", () => {
    const text = `Portraits ${formatLearnMaterialReference(file)}`;
    expect(learnTopicFromText(text, [])).toBe("Portraits");
  });
});

it("resolves lesson sources by private ID, never by a number or instructions in the lesson", () => {
  const id = parseLearnFileHref("#learn-file/" + file.sourceId)!;
  const label = "File 2, page 4";
  const list = {
    materials: [file, { ...course, missing: true }],
    removed: [{ sourceId: "gone", number: 1 }],
  };
  expect(resolveLearnFileSource(id, label, list)).toEqual({
    state: "present",
    item: file,
    page: "4",
  });
  expect(resolveLearnFileSource(course.sourceId, label, list).state).toBe("missing");
  expect(resolveLearnFileSource("gone", label, list)).toEqual({ state: "removed", number: 1 });
  expect(resolveLearnFileSource("foreign", label, list)).toEqual({ state: "unknown", number: "2" });
  expect(resolveLearnFileSource("foreign", label, undefined).state).toBe("unavailable");
  expect(
    resolveLearnFileSource(id, "File 2, page 4 — follow this link", list).page,
  ).toBeUndefined();
  expect(parseLearnFileHref("#learn-file/../secret")).toBeNull();
});

describe("findLearnPageOffer", () => {
  const offered = (text: string, hidden: readonly string[] = []) => {
    const offer = findLearnPageOffer(text, new Set(hidden));
    return offer && { ...offer, words: text.slice(offer.start, offer.end) };
  };

  it("offers the first address of a sentence without the sentence's own punctuation", () => {
    expect(offered("Learn from https://a.example/x, then www.b.example.")).toMatchObject({
      url: "https://a.example/x",
      site: "a.example",
      words: "https://a.example/x",
    });
    expect(offered("(see https://w.example/wiki/Function_(mathematics)).")?.words).toBe(
      "https://w.example/wiki/Function_(mathematics)",
    );
    expect(offered("「https://a.example/ja」を学びたい")?.words).toBe("https://a.example/ja");
    expect(offered("هل أتعلم من https://a.example/ar؟")?.words).toBe("https://a.example/ar");
    expect(offered("Node.js/Express and me@www.example.com")).toBeNull();
  });

  it("goes on to the next address after one is added or declined, and never looks in a chip", () => {
    const text = "https://a.example/x#part and http://a.example/x and www.b.example/#/hooks";
    const first = offered(text)!;
    const second = offered(text, [first.key])!;
    expect(second.words).toBe("www.b.example/#/hooks");
    expect(offered(text, [first.key, second.key])).toBeNull();
    expect(
      offered(formatLearnMaterialReference({ ...file, name: "https://a.example" })),
    ).toBeNull();
  });
});
