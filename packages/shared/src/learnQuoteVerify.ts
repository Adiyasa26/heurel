/** Shorter text says too little to show that a source has it. */
const LEARN_QUOTE_MIN_CHARS = 20;

/** Scripts that write words without spaces, where a quote may start inside a run of letters. */
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}]/gu;
/** One such character says about as much as this many letters. */
const UNSPACED_CHAR_WEIGHT = 3;

/** A hyphen at the end of a line, which can be the layout's or the word's own. */
const LINE_HYPHEN = "\uE000";
const markLineHyphens = (text: string): string =>
  text.replace(/(?<=\p{L})[-\u2010\u00ad]\s{0,20}[\n\f]\s{0,20}(?=\p{L})/gu, LINE_HYPHEN);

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

/** A `>` before a number or after a normal line can be the source's own "more than". */
const stripBlockquotes = (text: string): string => {
  let mayStart = true;
  return text
    .split("\n")
    .map((line) => {
      const inner = mayStart ? line.replace(/^ {0,3}(?:>(?! ?\d) ?)+/, "") : line;
      mayStart = inner !== line || line.trim() === "";
      return inner;
    })
    .join("\n");
};

/**
 * Takes off the marks around words. A lone `*`, as in `2 * 3`, is part of what the text says. Every
 * repeat is bounded: a web page can be one long line of open brackets.
 */
const stripMarkdown = (text: string): string =>
  stripBlockquotes(text)
    .replace(
      /\[\[([^[\]|\n]{1,200})(?:\|([^[\]\n]{1,200}))?\]\]/g,
      (_, term: string, shown?: string) => shown ?? term,
    )
    .replace(/!?\[([^[\]\n]{0,500})\]\([^()\n]{0,1000}\)/g, "$1")
    .replace(/(?<!`)(`{1,3})(?!`)([^`]{1,1000})\1(?!`)/g, "$2")
    .replace(/(?<!\*)(\*{1,3})(?=[^\s*])([^*]{1,1000})(?<=\S)\1(?!\*)/g, "$2")
    .replace(
      /(?<![\p{L}\p{N}_])(_{1,3})(?=[^\s_])([^_]{1,1000})(?<=\S)\1(?![\p{L}\p{N}_])/gu,
      "$2",
    );

/** What may stand next to a word at the edge of a quote. A mark that is not listed can change it. */
const MAY_PRECEDE_WORD = /(?:^|[\s"'¿¡。、「」『』《》〈〉【】・،؛؟۔।॥([{|<>;:,.?*_#/`…–—•·-])$/u;
const MAY_FOLLOW_WORD = /^(?:$|[\s"'。、「」『』《》〈〉【】・،؛؟۔।॥[()\]}|<>;:,.?!*_/`…–—•·-])/u;
/** Places where a cut changes a word or a number although each neighbour is fine alone. */
const BAD_CUTS: ReadonlyArray<readonly [left: RegExp, right: RegExp]> = [
  // "able" in "unable", "blocking" in "non-blocking", "can" in "can't"
  [/[\p{L}\p{N}\p{M}]$/u, /^[-']?[\p{L}\p{N}\p{M}]/u],
  [/[\p{L}\p{N}\p{M}][-']$/u, /^[\p{L}\p{N}\p{M}]/u],
  // "5" in "-5", ".5", "≤ 5", "2^5" or "5–10"
  [/(?:[-–.,/*_:]|[+±~≈<>≤≥=≠≮≯^×÷/*] |\p{Nd} ?[-–—] ?)$/u, /^\p{Nd}/u],
  // "10" in "10,000", "10^5", "10–20", "10 %", "10 000" or "10万"
  [
    /\p{Nd}$/u,
    /^(?:[.,:/_]\p{Nd}| ?[%‰°^×÷]| ?[-–—*/]{1,2} ?\p{Nd}| \p{Nd}{3}(?!\p{Nd})| ?[十百千万萬亿億兆만억조])/u,
  ],
  [/\p{Nd} $/u, /^\p{Nd}{3}(?!\p{Nd})/u],
];

const isBadCut = (text: string, at: number): boolean => {
  const left = text.slice(Math.max(0, at - 6), at).replaceAll(LINE_HYPHEN, "");
  const right = text.slice(at, at + 6).replaceAll(LINE_HYPHEN, "");
  const [before, after] = [Array.from(left).at(-1) ?? "", Array.from(right)[0] ?? ""];
  const isInUnspacedText = `${before}${after}`.search(UNSPACED) !== -1 && !/\p{Nd}/u.test(before);
  if (isInUnspacedText) return false;
  return (
    (/[\p{L}\p{N}]/u.test(after) &&
      !/[\p{L}\p{N}\p{M}]/u.test(before) &&
      !MAY_PRECEDE_WORD.test(left)) ||
    (/[\p{L}\p{N}\p{M}]/u.test(before) &&
      !/[\p{L}\p{N}\p{M}]/u.test(after) &&
      !MAY_FOLLOW_WORD.test(right)) ||
    BAD_CUTS.some(([one, other]) => one.test(left) && other.test(right))
  );
};

/** Where the quote that starts at `start` ends in the text, or -1 when the text says otherwise. */
const matchEnd = (text: string, quote: string, start: number): number => {
  let at = start;
  for (let index = 0; index < quote.length; index += 1) {
    if (text[at] === LINE_HYPHEN && quote[index] !== LINE_HYPHEN) {
      at += 1;
      if (quote[index] === "-") {
        // The quote can keep the line break as a space.
        if (quote[index + 1] === " ") index += 1;
        continue;
      }
    }
    if (text[at] !== quote[index]) return -1;
    at += 1;
  }
  return at;
};

const hasQuote = (text: string, quote: string): boolean => {
  // Without a line hyphen there is one way to match, which `indexOf` finds much faster.
  const seed = text.includes(LINE_HYPHEN) ? quote[0]! : quote;
  for (let at = text.indexOf(seed); at !== -1; at = text.indexOf(seed, at + 1)) {
    const end = matchEnd(text, quote, at);
    if (end !== -1 && !isBadCut(text, at) && !isBadCut(text, end)) return true;
  }
  return false;
};

const isLongEnough = (quote: string): boolean => {
  const unspaced = quote.match(UNSPACED)?.length ?? 0;
  return quote.length + unspaced * (UNSPACED_CHAR_WEIGHT - 1) >= LEARN_QUOTE_MIN_CHARS;
};

const readings = (text: string) => [normalizeText(text), normalizeText(stripMarkdown(text))];

/**
 * Whether a text really has a quote, word for word. It forgives only what a PDF's layout, a typeset
 * quote mark, or Markdown changes, never a word or a number. Reads the text once for all quotes.
 */
export const learnQuoteFinder = (text: string): ((quote: string) => boolean) => {
  const texts = new Set(readings(markLineHyphens(text)));
  return (quote) => {
    for (const wanted of new Set([...readings(quote), ...readings(markLineHyphens(quote))])) {
      if (!isLongEnough(wanted)) continue;
      for (const candidate of texts) if (hasQuote(candidate, wanted)) return true;
    }
    return false;
  };
};

const sharedLength = (a: string, b: string): number => {
  if (a.includes(b) || b.includes(a)) return Math.min(a.length, b.length);
  for (let size = Math.min(a.length, b.length) - 1; size > 0; size -= 1) {
    if (a.endsWith(b.slice(0, size)) || b.endsWith(a.slice(0, size))) return size;
  }
  return 0;
};

/** Whether two quotes of one text are the same place, quoted a little longer or shorter. */
export const isSameLearnQuote = (one: string, other: string): boolean => {
  const [a = "", b = ""] = [one, other].map((quote) => normalizeText(stripMarkdown(quote)));
  // A sentence can hold two statements, so a part of it alone is another place.
  return sharedLength(a, b) >= 0.6 * Math.max(a.length, b.length);
};
