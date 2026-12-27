/** An inline `[[term]]` or `[[term|label]]` glossary reference. */
export interface LearnGlossaryRef {
  readonly term: string;
  /** The text shown in place; the term itself unless a `|label` is given. */
  readonly label: string;
  /** Written inside a link's text, which can hold no link of its own. */
  readonly inLink: boolean;
}

/** A fence's marker and info string. A backtick after the marker makes the line inline code. */
export const FENCE_OPEN = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})(.*)$/;

export const closesFence = (line: string, fence: string) => {
  const trimmed = line.trim();
  return trimmed.length >= fence.length && [...trimmed].every((char) => char === fence[0]);
};

// In reading order: an escaped character, a backtick run with the code span it opens, a link's
// text that holds a reference, and a reference. A table escapes the bar of a reference, and
// `[[1]](url)` or `[[1]][ref]` is a link whose text is `[1]`.
const INLINE_PIECE =
  /\\[^\n]|(`+)(?:.*?(?<!`)\1(?!`))?|\[((?:[^[\]\n]|\[\[[^[\]\n]+\]\](?!\())+)\](?=\(|\[(?!\[))|\[\[([^[\]|\n]{1,200}?)(?:\\?\|([^[\]\n]{1,200}))?\]\](?!\(|\[(?!\[))/g;

type ReplaceRef = (ref: LearnGlossaryRef, written: string) => string;

const mapLine = (line: string, replace: ReplaceRef, inLink: boolean): string =>
  line.replace(
    INLINE_PIECE,
    (
      written: string,
      _ticks: string | undefined,
      linkText: string | undefined,
      term: string | undefined,
      label: string | undefined,
    ) => {
      if (linkText !== undefined) return `[${mapLine(linkText, replace, true)}]`;
      if (term === undefined) return written;
      const trimmed = term.trim();
      return replace({ term: trimmed, label: label?.trim() || trimmed, inLink }, written);
    },
  );

/** Applies `replace` to every `[[term]]` reference outside code spans and fenced blocks. */
export function mapLearnGlossaryRefs(markdown: string, replace: ReplaceRef): string {
  let fence: string | undefined;
  return markdown
    .split("\n")
    .map((line) => {
      if (fence !== undefined) {
        if (closesFence(line, fence)) fence = undefined;
        return line;
      }
      fence = FENCE_OPEN.exec(line)?.[1];
      return fence === undefined ? mapLine(line, replace, false) : line;
    })
    .join("\n");
}

/** The text with each reference as its label, for where no definition can open. */
export const stripLearnGlossaryRefs = (markdown: string): string =>
  mapLearnGlossaryRefs(markdown, (ref) => ref.label);
