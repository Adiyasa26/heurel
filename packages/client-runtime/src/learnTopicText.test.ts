import type { LearnMaterial } from "@heurel/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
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
