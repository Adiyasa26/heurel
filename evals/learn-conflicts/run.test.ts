import { describe, expect, it } from "@effect/vitest";

import { cases } from "./cases.ts";
import { gradeConflicts } from "./grade.ts";

const fixture = cases.find(({ id }) => id === "source-against-lesson")!;
const good = {
  topic: "Unit of the TTL",
  summary: "One text counts the TTL in minutes, the other in seconds.",
  a: {
    text: "Lesson dns-basics",
    quote: "with a TTL of 300, a resolver keeps the answer for 300 seconds",
    claim: "The TTL is in seconds.",
  },
  b: {
    text: "File 1",
    quote: "a TTL of 300 lets a resolver keep it for 300 minutes",
    claim: "The TTL is in minutes.",
  },
  lessons: ["dns-basics"],
};

describe("gradeConflicts", () => {
  it("passes neutral, exact quotes and names what is wrong with others", () => {
    expect(gradeConflicts(fixture, [good])).toEqual([]);
    expect(gradeConflicts(fixture, [])).toEqual([expect.stringContaining("missed")]);
    expect(gradeConflicts(fixture, [good, good])).toEqual([expect.stringContaining("twice")]);
    for (const summary of [
      "The other one is right.",
      "The second is newer and better.",
      "Die richtige Angabe steht im zweiten Text.",
      "Der erste Text enthält eine falsche Aussage.",
    ]) {
      expect(gradeConflicts(fixture, [{ ...good, summary }])).toEqual([`takes a side: ${summary}`]);
    }
    expect(gradeConflicts(fixture, [{ ...good, summary: "File 1 counts in minutes." }])).toEqual([
      "names a text: File 1 counts in minutes.",
    ]);
    expect(
      gradeConflicts(fixture, [
        { ...good, b: { ...good.b, quote: "a TTL of 300 means 300 minutes" } },
      ]),
    ).toEqual(["not a quote from File 1: a TTL of 300 means 300 minutes"]);
    expect(
      gradeConflicts(
        cases.find(({ id }) => id === "control-agrees")!,
        [good],
      ),
    ).toContain("not a disagreement: Unit of the TTL");
  });
});
