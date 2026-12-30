/** Words, or pairs of characters in scripts with very short words or no spaces between them. */
const WORDS =
  /(?=([\p{sc=Hangul}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}]{2}))|(?<![\p{L}\p{N}])[\p{L}\p{N}]{4,}/gu;
const wordsOf = (text: string) =>
  new Set(Array.from(text.toLowerCase().matchAll(WORDS), ([word, pair]) => pair ?? word));

/** Those that share the most words with `text` first. Equal ones keep their order. */
export function sortBySharedWords<Item>(
  items: ReadonlyArray<Item>,
  textOf: (item: Item) => string,
  text: string,
): ReadonlyArray<Item> {
  const known = wordsOf(text);
  const counted = items.map((item) => {
    let shared = 0;
    for (const word of wordsOf(textOf(item))) {
      if (known.has(word)) shared += 1;
    }
    return { item, shared };
  });
  return counted.sort((a, b) => b.shared - a.shared).map(({ item }) => item);
}
