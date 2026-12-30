import type {
  LearnSelectionAnchor,
  LearnSimplifiedQuote,
  LearnSimplifyScope,
} from "@heurel/contracts/learn";
import {
  formatComposerContextHref,
  toComposerContextId,
} from "@heurel/shared/composerContextReferences";
import {
  endsInLearnProse,
  isLearnPassageTooLarge,
  markLearnSimplified,
  prepareLearnSimplifySource,
  snapLearnSimplifyPassage,
} from "@heurel/shared/learnSimplify";
import { type LearnTextRange, resolveLearnSelectionAnchor } from "@heurel/shared/learnTree";

/** Links that {@link LearnShownLesson.marked} holds, by the id of their part. */
export const LEARN_SIMPLIFIED_CONTROL_KIND = "learn-simplified";
/** Stands at the end of each paragraph of simplified text. */
export const LEARN_SIMPLIFIED_PARAGRAPH_KIND = "learn-simplified-paragraph";
/** The id is `<part id>_<index of the hard word>`. */
export const LEARN_HARD_TERM_KIND = "learn-hard-term";

const CONTEXT = 32;
const MAX_QUOTE = 4_000;

/** A part of a lesson that has a simpler version, or is getting one. */
export interface LearnSimplifiablePart {
  readonly id: string;
  readonly anchor: LearnSelectionAnchor;
  /** The text to show in place of the original. Without it the original stays. */
  readonly simplified?:
    | { readonly markdown: string; readonly hardTerms: ReadonlyArray<string> }
    | undefined;
}

interface PlacedPart {
  readonly part: LearnSimplifiablePart;
  /** Where the original text is in the lesson. */
  readonly source: LearnTextRange;
  /** Where the text that stands for it is in {@link LearnShownLesson.shown}. */
  readonly shown: LearnTextRange;
}

/** The text of a lesson with its simpler parts, and the way back to the lesson's own text. */
export interface LearnShownLesson {
  readonly material: string;
  /** What the learner reads. Selections and highlights are found in this text. */
  readonly shown: string;
  /** `shown` with the links that the page draws as controls and as hard words. */
  readonly marked: string;
  readonly parts: ReadonlyArray<PlacedPart>;
}

const overlaps = (a: LearnTextRange, b: LearnTextRange) => a.start < b.end && b.start < a.end;

const linkTo = (kind: string, id: string, label: string) =>
  `[${label.replace(/[\\[\]]/g, "\\$&")}](${formatComposerContextHref(kind, toComposerContextId(id))})`;

export function buildLearnShownLesson(
  material: string,
  parts: ReadonlyArray<LearnSimplifiablePart>,
): LearnShownLesson {
  const found = parts
    .flatMap((part) => {
      const source = resolveLearnSelectionAnchor(material, part.anchor);
      return source === null ? [] : [{ part, source }];
    })
    .sort((a, b) => a.source.start - b.source.start);
  const placed: PlacedPart[] = [];
  let shown = "";
  let marked = "";
  let at = 0;
  for (const { part, source } of found) {
    // An old part can come back when an edit of the lesson is undone.
    if (source.start < at) continue;
    const { simplified } = part;
    const before = material.slice(at, source.start);
    const text = simplified?.markdown ?? material.slice(source.start, source.end);
    const start = shown.length + before.length;
    shown += before + text;
    placed.push({ part, source, shown: { start, end: start + text.length } });
    marked +=
      before +
      (simplified === undefined
        ? text
        : markLearnSimplified(
            text,
            simplified.hardTerms,
            (written, term) =>
              linkTo(
                LEARN_HARD_TERM_KIND,
                `${part.id}_${simplified.hardTerms.indexOf(term)}`,
                written,
              ),
            linkTo(LEARN_SIMPLIFIED_PARAGRAPH_KIND, part.id, "."),
            material,
          )) +
      (endsInLearnProse(text) ? " " : "\n\n") +
      linkTo(LEARN_SIMPLIFIED_CONTROL_KIND, part.id, ".");
    at = source.end;
  }
  const rest = material.slice(at);
  return { material, shown: shown + rest, marked: marked + rest, parts: placed };
}

/** Moves a range between the two texts. A range that enters a simplified part takes all of it. */
function moveRange(
  parts: ReadonlyArray<PlacedPart>,
  { end, start }: LearnTextRange,
  from: "source" | "shown",
): LearnTextRange {
  const to = from === "source" ? "shown" : "source";
  const move = (offset: number, edge: "start" | "end") => {
    let delta = 0;
    for (const placed of parts) {
      if (offset <= placed[from].start) break;
      if (offset < placed[from].end && placed.part.simplified !== undefined) {
        return placed[to][edge];
      }
      if (offset < placed[from].end) return offset - placed[from].start + placed[to].start;
      delta = placed[to].end - placed[from].end;
    }
    return offset + delta;
  };
  return { start: move(start, "start"), end: move(end, "end") };
}

const anchorAt = (text: string, { end, start }: LearnTextRange): LearnSelectionAnchor => ({
  text: text.slice(start, end),
  start,
  end,
  prefix: text.slice(Math.max(0, start - CONTEXT), start),
  suffix: text.slice(end, end + CONTEXT),
});

/** A range of the shown text in the lesson's own text. */
export const toLearnSourceRange = (lesson: LearnShownLesson, range: LearnTextRange) =>
  moveRange(lesson.parts, range, "shown");

/**
 * The passage of the lesson's own text behind an anchor in the shown text, and the simplified
 * words when the anchor has any, because the lesson does not hold those.
 */
export function toLearnSourceAnchor(
  lesson: LearnShownLesson,
  anchor: LearnSelectionAnchor,
): { readonly anchor: LearnSelectionAnchor; readonly simplified?: LearnSimplifiedQuote } {
  const simplifiedPart = lesson.parts.find(
    ({ part, shown }) => part.simplified !== undefined && overlaps(shown, anchor),
  );
  const range = moveRange(lesson.parts, anchor, "shown");
  const { headingPath } = anchor;
  const moved = {
    ...anchorAt(lesson.material, range),
    ...(headingPath === undefined ? {} : { headingPath }),
  };
  const text = anchor.text.trim().slice(0, MAX_QUOTE).trim();
  if (simplifiedPart === undefined || text === "") return { anchor: moved };
  const start = anchor.start + anchor.text.indexOf(text) - simplifiedPart.shown.start;
  return {
    anchor: moved,
    simplified: { simplificationId: simplifiedPart.part.id, text, start: Math.max(0, start) },
  };
}

/** Where the page shows a passage of the lesson. Null when the lesson no longer has it. */
export function toLearnShownAnchor(
  lesson: LearnShownLesson,
  note: {
    readonly anchor: LearnSelectionAnchor;
    readonly simplified?: LearnSimplifiedQuote | undefined;
  },
): LearnSelectionAnchor | null {
  const source = resolveLearnSelectionAnchor(lesson.material, note.anchor);
  if (source === null) return null;
  const range = moveRange(lesson.parts, source, "source");
  const { simplified } = note;
  const shownPart = lesson.parts.find(
    ({ part }) => part.id === simplified?.simplificationId && part.simplified !== undefined,
  );
  if (simplified !== undefined && shownPart !== undefined) {
    const { text } = simplified;
    const wanted = shownPart.shown.start + simplified.start;
    let nearest = -1;
    for (
      let at = lesson.shown.indexOf(text, range.start);
      at !== -1 && at + text.length <= range.end;
      at = lesson.shown.indexOf(text, at + 1)
    ) {
      if (nearest === -1 || Math.abs(at - wanted) < Math.abs(nearest - wanted)) nearest = at;
    }
    if (nearest !== -1) {
      return anchorAt(lesson.shown, { start: nearest, end: nearest + text.length });
    }
  }
  return anchorAt(lesson.shown, range);
}

/** What "Simpler" would rewrite for a passage: whole sentences or blocks. Null where it cannot. */
export function findLearnSimplifyTarget(
  lesson: LearnShownLesson,
  passage: LearnSelectionAnchor,
  /** The part of the lesson's own text that the page shows, such as one beat. */
  within?: LearnTextRange,
): { readonly anchor: LearnSelectionAnchor; readonly scope: LearnSimplifyScope } | null {
  const { material, parts } = lesson;
  const snapped = snapLearnSimplifyPassage(material, passage, within);
  if (
    snapped === null ||
    isLearnPassageTooLarge(snapped.end - snapped.start, material.length) ||
    parts.some(({ source }) => overlaps(source, snapped)) ||
    prepareLearnSimplifySource(
      material.slice(snapped.start, snapped.end),
      snapped.scope,
      "00000000",
      material,
    ) === null
  ) {
    return null;
  }
  const { headingPath } = passage;
  return {
    scope: snapped.scope,
    anchor: {
      ...anchorAt(material, snapped),
      ...(headingPath === undefined ? {} : { headingPath }),
    },
  };
}
