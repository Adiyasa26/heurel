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

// A table escapes the bar, and `[[1]](url)` or `[[1]][ref]` is a link whose text is `[1]`.
const GLOSSARY_REF = /\[\[([^[\]|\n]{1,200}?)(?:\\?\|([^[\]\n]{1,200}))?\]\](?!\(|\[(?!\[))/y;

/** Where the backtick run at `start` ends, with the code span it opens if a like run closes it. */
function codeSpanEnd(line: string, start: number): number {
  const runEnd = (from: number) => {
    let end = from;
    while (line[end] === "`") end += 1;
    return end;
  };
  const opened = runEnd(start);
  for (let at = line.indexOf("`", opened); at !== -1;) {
    const end = runEnd(at);
    if (end - at === opened - start) return end;
    at = line.indexOf("`", end);
  }
  return opened;
}

/** The end of each escape and code span, and the closing bracket of each `[`, by their start. */
function readInline(line: string): ReadonlyMap<number, number> {
  const ends = new Map<number, number>();
  const open: number[] = [];
  for (let at = 0; at < line.length;) {
    const char = line[at];
    if (char === "\\" || char === "`") {
      const end = char === "`" ? codeSpanEnd(line, at) : at + 2;
      ends.set(at, end);
      at = end;
      continue;
    }
    if (char === "[") open.push(at);
    const start = char === "]" ? open.pop() : undefined;
    if (start !== undefined) ends.set(start, at);
    at += 1;
  }
  return ends;
}

type ReplaceRef = (ref: LearnGlossaryRef, written: string) => string;

function mapLine(line: string, replace: ReplaceRef): string {
  if (!line.includes("[[")) return line;
  const ends = readInline(line);
  let output = "";
  let linkEnd = -1;
  for (let at = 0; at < line.length;) {
    const char = line[at];
    const end = ends.get(at);
    if (char !== "[") {
      output += line.slice(at, end ?? at + 1);
      at = end ?? at + 1;
      continue;
    }
    GLOSSARY_REF.lastIndex = at;
    const [written, term, label] = GLOSSARY_REF.exec(line) ?? [];
    const trimmed = term?.trim();
    if (written !== undefined && trimmed) {
      output += replace(
        { term: trimmed, label: label?.trim() || trimmed, inLink: at < linkEnd },
        written,
      );
      at += written.length;
      continue;
    }
    if (end !== undefined && /^\](?:\(|\[(?!\[))/.test(line.slice(end, end + 3))) {
      linkEnd = Math.max(linkEnd, end);
    }
    output += char;
    at += 1;
  }
  return output;
}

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
      return fence === undefined ? mapLine(line, replace) : line;
    })
    .join("\n");
}

/** The text with each reference as its label, for where no definition can open. */
export const stripLearnGlossaryRefs = (markdown: string): string =>
  mapLearnGlossaryRefs(markdown, (ref) => ref.label);
