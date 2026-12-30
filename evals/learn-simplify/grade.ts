import {
  type LearnSimplifySource,
  restoreLearnSimplified,
} from "../../packages/shared/src/learnSimplify.ts";
import type { SimplifyCase } from "./cases.ts";

/** The words of the longest sentence, without code, formulas and tables. */
export function longestSentence(markdown: string): number {
  const prose = markdown
    .replace(/```[\s\S]*?```/g, "")
    .replace(/^\|.*$/gm, "")
    .replace(/`[^`]*`|\$[^$]*\$/g, "x");
  const sentences = prose.split(/(?<=[.!?:;])\s+|\n{2,}/);
  return Math.max(...sentences.map((sentence) => sentence.match(/\p{L}+/gu)?.length ?? 0));
}

export interface SimplifyGrade {
  readonly text: string | null;
  readonly problems: ReadonlyArray<string>;
}

export function gradeSimplified(
  fixture: SimplifyCase,
  source: LearnSimplifySource,
  reply: string,
): SimplifyGrade {
  const text = restoreLearnSimplified(source, reply);
  if (text === null) return { text, problems: ["changed a part that must stay as it is"] };
  const problems = [
    ...fixture.facts.filter((fact) => !fact.test(text)).map((fact) => `lost ${String(fact)}`),
    ...(fixture.wrong ?? [])
      .filter((wrong) => wrong.test(text))
      .map((wrong) => `says ${String(wrong)}`),
  ];
  const [before, after] = [longestSentence(fixture.passage), longestSentence(text)];
  if (fixture.isControl ? after > before + 6 : after > Math.max(20, before * 0.75)) {
    problems.push(`longest sentence has ${after} words, was ${before}`);
  }
  if (text.length > fixture.passage.length * 1.6 + 80) problems.push("much longer than before");
  return { text, problems };
}
