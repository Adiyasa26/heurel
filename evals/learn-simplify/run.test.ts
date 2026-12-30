import { describe, expect, it } from "@effect/vitest";

import { prepareLearnSimplifySource } from "../../packages/shared/src/learnSimplify.ts";
import { cases } from "./cases.ts";
import { gradeSimplified } from "./grade.ts";

const fixture = cases.find(({ id }) => id === "sentence-condition")!;
const source = prepareLearnSimplifySource(
  fixture.passage,
  fixture.scope,
  "0a1b2c3d",
  fixture.passage,
)!;
const grade = (reply: string) => gradeSimplified(fixture, source, reply).problems;

describe("gradeSimplified", () => {
  it("passes a faithful simpler text and names what is wrong with others", () => {
    expect(
      grade(
        "Demand may change by less than 15 percent. Then you can wait until stock falls to the reorder point. Order at once when it does.",
      ),
    ).toEqual([]);
    expect(grade(fixture.passage)).toEqual([expect.stringContaining("longest sentence")]);
    expect(grade("Order at the reorder point.")).toEqual(["lost /15\\s*(?:%|percent)/i"]);
    expect(grade("If it is above 15 percent, wait for the reorder point.")).toHaveLength(1);
    expect(grade("Use `code` at 15 percent and the reorder point.")).toEqual([
      "changed a part that must stay as it is",
    ]);
  });

  it("has cases that the app would send to a model", () => {
    for (const { id, passage, scope } of cases) {
      expect(prepareLearnSimplifySource(passage, scope, "0a1b2c3d", passage), id).not.toBeNull();
    }
  });
});
