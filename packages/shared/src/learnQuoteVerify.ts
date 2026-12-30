/** Shorter text says too little to show that a source has it. */
const LEARN_QUOTE_MIN_CHARS = 20;

/** Scripts that write words without spaces, where a quote may start inside a run of letters. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}]/gu;
/** One such character says about as much as this many letters. */
const UNSPACED_CHAR_WEIGHT = 3;

/** A hyphen at the end of a line, which can be the layout's or the word's own. */
const LINE_HYPHEN = "\uE000";
const markLineHyphens = (text: string): string =>
  text.replace(/(?<=\p{L})[-\u2010\u00ad]\s*[\n\f]\s*(?=\p{L})/gu, LINE_HYPHEN);

/** Not NFKC: that would turn the source's 10⁵ into 105. */
const normalizeText = (text: string): string =>
  text
    .normalize("NFC")
    .replace(/[\uFB00-\uFB06\uFF01-\uFF5E]/g, (char) => char.normalize("NFKC"))
    .replace(/\u00ad/g, "")
    .replace(/[\u2010\u2011\u2212]/g, "-")
    .replace(/[“”„‟«»]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[\s\f]+/g, " ")
    .trim();

/** A `>` that follows a normal line can be the source's own "more than". */
const stripBlockquotes = (text: string): string => {
  let mayStart = true;
  return text
    .split("\n")
    .map((line) => {
      const inner = mayStart ? line.replace(/^ {0,3}(?:> ?)+/, "") : line;
      mayStart = inner !== line || line.trim() === "";
      return inner;
    })
    .join("\n");
};

/** Takes off the marks around words. A lone `*`, as in `2 * 3`, is part of what the text says. */
const stripMarkdown = (text: string): string =>
  stripBlockquotes(text)
    .replace(
      /\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g,
      (_, term: string, shown?: string) => shown ?? term,
    )
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/(`+)([^`]+)\1/g, "$2")
    .replace(/(\*{1,3})(?=\S)([^*]+?)(?<=\S)\1/g, "$2")
    .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?=\S)([^_]+?)(?<=\S)\1(?![\p{L}\p{N}_])/gu, "$2");

/** What stands left and right of a place where a cut would change a word or a number. */
const BAD_CUTS: ReadonlyArray<readonly [left: RegExp, right: RegExp]> = [
  // "able" in "unable", "blocking" in "non-blocking", "can" in "can't"
  [/[\p{L}\p{N}\p{M}]$/u, /^[-']?[\p{L}\p{N}\p{M}]/u],
  [/[\p{L}\p{N}\p{M}][-']$/u, /^[\p{L}\p{N}\p{M}]/u],
  [/[!¬]$/u, /^[\p{L}\p{N}]/u],
  // "5" in "-5", "1.5", "10,000", "1/2", "10 000" or "5%"
  [/[-+±~≈<>≤≥.]$/u, /^\p{Nd}/u],
  [/\p{Nd}$/u, /^(?:[.,:/]\p{Nd}|[%‰°]| \p{Nd}{3}(?!\p{Nd}))/u],
  [/\p{Nd}[.,:/]$/u, /^\p{Nd}/u],
  [/\p{Nd} $/u, /^\p{Nd}{3}(?!\p{Nd})/u],
];

const isBadCut = (text: string, at: number): boolean => {
  const left = text.slice(Math.max(0, at - 6), at).replaceAll(LINE_HYPHEN, "");
  const right = text.slice(at, at + 6).replaceAll(LINE_HYPHEN, "");
  const touching = `${Array.from(left).at(-1) ?? ""}${Array.from(right)[0] ?? ""}`;
  if (touching.search(UNSPACED) !== -1) return false;
  return BAD_CUTS.some(([before, after]) => before.test(left) && after.test(right));
};

/** Where the quote that starts at `start` ends in the text, or -1 when the text says otherwise. */
const matchEnd = (text: string, quote: string, start: number): number => {
  let at = start;
  for (let index = 0; index < quote.length; index += 1) {
    if (text[at] === LINE_HYPHEN && quote[index] !== LINE_HYPHEN) {
      at += 1;
      if (quote[index] === "-") continue;
    }
    if (text[at] !== quote[index]) return -1;
    at += 1;
  }
  return at;
};

const hasQuote = (text: string, quote: string): boolean => {
  for (let at = text.indexOf(quote[0]!); at !== -1; at = text.indexOf(quote[0]!, at + 1)) {
    const end = matchEnd(text, quote, at);
    if (end !== -1 && !isBadCut(text, at) && !isBadCut(text, end)) return true;
  }
  return false;
};

const isLongEnough = (quote: string): boolean => {
  const unspaced = quote.match(UNSPACED)?.length ?? 0;
  return quote.length + unspaced * (UNSPACED_CHAR_WEIGHT - 1) >= LEARN_QUOTE_MIN_CHARS;
};

const readings = (text: string): ReadonlySet<string> =>
  new Set(
    [text, markLineHyphens(text)].flatMap((layout) => [
      normalizeText(layout),
      normalizeText(stripMarkdown(layout)),
    ]),
  );

/**
 * Whether the text really has this quote, word for word. It forgives only what a PDF's layout, a
 * typeset quote mark, or Markdown changes, never a word or a number.
 */
export const isLearnQuoteInText = (quote: string, text: string): boolean => {
  const texts = readings(text);
  for (const wanted of readings(quote)) {
    if (!isLongEnough(wanted)) continue;
    for (const candidate of texts) if (hasQuote(candidate, wanted)) return true;
  }
  return false;
};

/** Whether two quotes of one text are the same place, quoted a little longer or shorter. */
export const isSameLearnQuote = (one: string, other: string): boolean => {
  const [a, b] = [one, other].map((quote) => normalizeText(stripMarkdown(quote))) as [
    string,
    string,
  ];
  if (a.includes(b) || b.includes(a)) return true;
  for (let size = Math.min(a.length, b.length) - 1; size >= LEARN_QUOTE_MIN_CHARS; size -= 1) {
    if (a.endsWith(b.slice(0, size)) || b.endsWith(a.slice(0, size))) return true;
  }
  return false;
};
