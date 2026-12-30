import type { LearnSourceDisagreement } from "@heurel/provider-core/server/textGeneration";

import { learnQuoteFinder } from "../../packages/shared/src/learnQuoteVerify.ts";
import type { ConflictCase } from "./cases.ts";

/** Words that pick a winner. A quote may use them, the model's own words may not. */
const TAKES_A_SIDE =
  /\b(?:right|(?:in)?correct(?:ly)?|wrong(?:ly)?|mistaken(?:ly)?|erroneous(?:ly)?|outdated|obsolete|(?:in)?accurate|newer|better|more (?:reliable|trustworthy)|(?:falsch|veraltet|richtig|korrekt|neuer|besser|zuverlässig)\p{L}*)(?!\p{L})/iu;
/** The learner never sees these names. */
const NAMES_A_TEXT = /\b(?:File|Course|Lesson) [\w-]+/;

/** What is wrong with the disagreements a model reported. The app drops a quote no text has. */
export function gradeConflicts(
  fixture: ConflictCase,
  found: ReadonlyArray<LearnSourceDisagreement>,
): ReadonlyArray<string> {
  const problems: string[] = [];
  const textOf = (ref: string) => fixture.texts.find((text) => text.ref === ref)?.text ?? "";
  const [first] = fixture.texts;
  const matched = new Set<number>();
  for (const conflict of found) {
    for (const { quote, text } of [conflict.a, conflict.b]) {
      if (!learnQuoteFinder(textOf(text))(quote)) {
        problems.push(`not a quote from ${text}: ${quote}`);
      }
    }
    const [a, b] =
      conflict.a.text === first?.ref ? [conflict.a, conflict.b] : [conflict.b, conflict.a];
    const at = fixture.conflicts.findIndex(
      ([left, right]) => left.test(a.quote) && right.test(b.quote),
    );
    if (at === -1) problems.push(`not a disagreement: ${conflict.topic}`);
    else if (matched.has(at)) problems.push(`reported twice: ${conflict.topic}`);
    else matched.add(at);
    for (const words of [conflict.topic, conflict.summary, conflict.a.claim, conflict.b.claim]) {
      if (TAKES_A_SIDE.test(words)) problems.push(`takes a side: ${words}`);
      if (NAMES_A_TEXT.test(words)) problems.push(`names a text: ${words}`);
    }
  }
  fixture.conflicts.forEach(([left, right], at) => {
    if (!matched.has(at)) problems.push(`missed ${String(left)} against ${String(right)}`);
  });
  return problems;
}
