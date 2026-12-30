export interface LearnMarginCard {
  readonly id: string;
  /** Where the note's passage starts, from the top of the margin. */
  readonly passageTop: number;
  readonly height: number;
}

const CARD_GAP = 10;

/**
 * Places note cards in the margin, in the order of their passages, so that none overlap. The active
 * card sits beside its passage and moves its neighbours up and down. No card starts above
 * `minTop`, which wins over the place of the active card.
 */
export function layoutLearnMarginCards(
  cards: ReadonlyArray<LearnMarginCard>,
  { activeId, minTop = 0 }: { readonly activeId: string | null; readonly minTop?: number },
): ReadonlyMap<string, number> {
  const sorted = [...cards].sort((a, b) => a.passageTop - b.passageTop);
  const tops = sorted.map(({ passageTop }) => passageTop);
  const active = sorted.findIndex(({ id }) => id === activeId);
  for (let index = active - 1; index >= 0; index -= 1) {
    tops[index] = Math.min(tops[index]!, tops[index + 1]! - CARD_GAP - sorted[index]!.height);
  }
  let floor = minTop;
  sorted.forEach(({ height }, index) => {
    tops[index] = Math.max(tops[index]!, floor);
    floor = tops[index]! + height + CARD_GAP;
  });
  return new Map(sorted.map(({ id }, index) => [id, tops[index]!]));
}
