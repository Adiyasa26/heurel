/** Shorter text says too little to show that a source has it. */
const LEARN_QUOTE_MIN_CHARS = 20;

const WORD = /[\p{L}\p{N}]/u;
/** Scripts that write words without spaces, where a quote may start inside a run of letters. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}]/u;

const normalizeText = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(/\u00ad/g, "")
    .replace(/[“”„‟«»]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[\s\f]+/g, " ")
    .trim();

/** Takes off the marks around words. A lone `*`, as in `2 * 3`, is part of what the text says. */
const stripInlineMarkdown = (text: string): string =>
  text
    .replace(
      /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g,
      (_, term: string, shown?: string) => shown ?? term,
    )
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/(`+)([^`]+)\1/g, "$2")
    .replace(/(\*{1,3})(?=\S)([^*]+?)(?<=\S)\1/g, "$2");

const isSplitWord = (before: string | undefined, after: string | undefined): boolean =>
  before !== undefined &&
  after !== undefined &&
  WORD.test(before) &&
  WORD.test(after) &&
  !UNSPACED.test(before) &&
  !UNSPACED.test(after);

const hasWholeWords = (text: string, quote: string): boolean => {
  const first = Array.from(quote.slice(0, 2))[0];
  const last = Array.from(quote.slice(-2)).at(-1);
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    const before = at === 0 ? undefined : Array.from(text.slice(Math.max(0, at - 2), at)).at(-1);
    const after = Array.from(text.slice(end, end + 2))[0];
    // "able to run" inside "unable to run" would say the opposite of the source.
    if (!isSplitWord(before, first) && !isSplitWord(last, after)) return true;
  }
  return false;
};

/**
 * Whether the text really has this quote, word for word. It forgives only what a PDF's layout, a
 * typeset quote mark, or inline Markdown changes, never a word.
 */
export const isLearnQuoteInText = (quote: string, text: string): boolean => {
  const quotes = new Set([normalizeText(quote), normalizeText(stripInlineMarkdown(quote))]);
  // A hyphen at the end of a line can be the layout's or the word's own.
  const layouts = [text, text.replace(/(?<=\p{L})[-\u2010]\s*[\n\f]\s*(?=\p{L})/gu, "")].concat(
    text.replace(/(?<=\p{L})([-\u2010])\s*[\n\f]\s*(?=\p{L})/gu, "$1"),
  );
  const texts = new Set(
    layouts.flatMap((layout) => [
      normalizeText(layout),
      normalizeText(stripInlineMarkdown(layout)),
    ]),
  );
  for (const wanted of quotes) {
    if (wanted.length < LEARN_QUOTE_MIN_CHARS) continue;
    for (const candidate of texts) if (hasWholeWords(candidate, wanted)) return true;
  }
  return false;
};
