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

function* wordsOf(text: string) {
  for (const { index, isWordLike, segment } of segmenter.segment(text)) {
    if (isWordLike === true) yield { index, word: fold(segment) };
  }
}

/** "deliver" also finds "delivery", but counts half. */
const matchOf = (word: string, term: string) =>
  word === term ? 1 : term.length >= MIN_PREFIX_CHARS && word.startsWith(term) ? 0.5 : 0;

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
  const terms = [...new Set(Array.from(wordsOf(query), ({ word }) => word))];
  if (terms.length === 0) return [];
  const phrase = fold(query.trim());
  const read = items.map((item) => {
    const counts = terms.map(() => 0);
    let first: number | undefined;
    let length = 0;
    for (const { index, word } of wordsOf(item.text)) {
      length += 1;
      for (const [term, name] of terms.entries()) {
        const match = matchOf(word, name);
        if (match === 0) continue;
        counts[term]! += match;
        first ??= index;
      }
    }
    for (const { word } of wordsOf(item.title)) {
      for (const [term, name] of terms.entries()) {
        counts[term]! += matchOf(word, name) * TITLE_WEIGHT;
      }
    }
    return { item, counts, first, length };
  });
  const averageLength = read.reduce((sum, { length }) => sum + length, 0) / (read.length || 1) || 1;
  const rarity = terms.map((_, term) => {
    const having = read.filter(({ counts }) => counts[term]! > 0).length;
    return Math.log(1 + (read.length - having + 0.5) / (having + 0.5));
  });
  return read
    .flatMap(({ counts, first, item, length }) => {
      const words = counts.reduce(
        (sum, count, term) =>
          sum +
          (rarity[term]! * count * 2.2) / (count + 1.2 * (0.25 + (0.75 * length) / averageLength)),
        0,
      );
      if (words === 0) return [];
      const phraseAt = terms.length > 1 ? fold(item.text).indexOf(phrase) : -1;
      return [
        {
          score: words + (phraseAt === -1 ? 0 : PHRASE_BONUS),
          value: item.value,
          snippet: snippetAround(
            item.text,
            phraseAt === -1 ? (first ?? 0) : phraseAt,
            snippetChars,
          ),
        },
      ];
    })
    .toSorted((left, right) => right.score - left.score)
    .slice(0, limit)
    .map(({ snippet, value }) => ({ value, snippet }));
}
