/** Something that a search can find, with the words that say what it is about. */
export interface LearnSearchItem<T> {
  readonly value: T;
  readonly title: string;
  readonly text: string;
}

export interface LearnSearchHit<T> {
  readonly value: T;
  readonly snippet: string;
}

const TITLE_WEIGHT = 2;
const PHRASE_BONUS = 4;
const MIN_PREFIX_CHARS = 4;

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
const fold = (text: string) => text.normalize("NFKC").toLowerCase();

const WORD_CHAR = /[\p{L}\p{N}\p{M}_]/u;
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const HANGUL = /\p{Script=Hangul}/u;

/** Japanese writes "ETFは" and Korean "API를", so a letter of such a script ends another word. */
const continuesWord = (char: string, word: string) =>
  WORD_CHAR.test(char) && !UNSPACED.test(char) && (!HANGUL.test(char) || HANGUL.test(word));

const termsOf = (query: string) => {
  const words = Array.from(segmenter.segment(fold(query)))
    .filter(({ isWordLike }) => isWordLike === true)
    .map(({ segment }) => segment);
  return [...new Set(words)].map((word) => ({
    word,
    // Scripts without spaces show no edges of a word, so there every place counts.
    hasEdges: !UNSPACED.test(word),
    // "deliver" also finds "delivery". Korean adds its particles to words of any length.
    matchesPrefix: word.length >= MIN_PREFIX_CHARS || HANGUL.test(word),
  }));
};
type Term = ReturnType<typeof termsOf>[number];

/**
 * How often a term is in folded text, a longer word counting half, and where it is first. It looks
 * for the term instead of cutting the text into words, which would hold up the server for seconds.
 */
const countTerm = (text: string, { hasEdges, matchesPrefix, word }: Term) => {
  let count = 0;
  let first = -1;
  for (let at = text.indexOf(word); at !== -1; at = text.indexOf(word, at + word.length)) {
    if (hasEdges && continuesWord(text.charAt(at - 1), word)) continue;
    const isWhole = !hasEdges || !continuesWord(text.charAt(at + word.length), word);
    if (!isWhole && !matchesPrefix) continue;
    count += isWhole ? 1 : 0.5;
    if (first === -1) first = at;
  }
  return { count, first };
};

/** Folding can change the length of a text, so a place in the folded one is looked up again. */
const placeInOriginal = (text: string, foldedAt: number) => {
  if (fold(text).length === text.length) return foldedAt;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (fold(text.slice(0, middle)).length < foldedAt) low = middle + 1;
    else high = middle;
  }
  return low;
};

const snippetAround = (text: string, at: number, max: number) => {
  const start = text.length <= max ? 0 : Math.max(0, Math.min(at - max / 3, text.length - max));
  const from = Math.floor(start);
  const cut = text
    .slice(from, from + max)
    // Half an emoji serializes to a lone surrogate, which provider JSON parsers reject.
    .replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "")
    .trim();
  return `${from > 0 ? "…" : ""}${cut}${from + max < text.length ? "…" : ""}`;
};

/** Ranks by how rare the found words are (BM25). A title counts more, and the exact phrase too. */
export function searchLearnItems<T>(
  items: ReadonlyArray<LearnSearchItem<T>>,
  query: string,
  { limit, snippetChars }: { readonly limit: number; readonly snippetChars: number },
): ReadonlyArray<LearnSearchHit<T>> {
  const terms = termsOf(query);
  if (terms.length === 0) return [];
  const phrase = fold(query.trim());
  const having = terms.map(() => 0);
  const found = items.flatMap((item) => {
    const text = fold(item.text);
    const title = fold(item.title);
    let first = -1;
    const counts = terms.map((term, index) => {
      const inText = countTerm(text, term);
      if (inText.first !== -1 && (first === -1 || inText.first < first)) first = inText.first;
      const count = inText.count + countTerm(title, term).count * TITLE_WEIGHT;
      if (count > 0) having[index]! += 1;
      return count;
    });
    if (counts.every((count) => count === 0)) return [];
    const phraseAt = terms.length > 1 ? text.indexOf(phrase) : -1;
    return [{ item, counts, at: phraseAt === -1 ? Math.max(first, 0) : phraseAt, phraseAt }];
  });
  const averageLength =
    items.reduce((sum, { text }) => sum + text.length, 0) / (items.length || 1) || 1;
  const rarity = having.map((count) => Math.log(1 + (items.length - count + 0.5) / (count + 0.5)));
  return found
    .map(({ at, counts, item, phraseAt }) => {
      const length = 0.25 + (0.75 * item.text.length) / averageLength;
      const words = counts.reduce(
        (sum, count, term) => sum + (rarity[term]! * count * 2.2) / (count + 1.2 * length),
        0,
      );
      return { at, item, score: words + (phraseAt === -1 ? 0 : PHRASE_BONUS) };
    })
    .toSorted((left, right) => right.score - left.score)
    .slice(0, limit)
    .map(({ at, item }) => ({
      value: item.value,
      snippet: snippetAround(item.text, placeInOriginal(item.text, at), snippetChars),
    }));
}
