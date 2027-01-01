import { expect, it } from "vite-plus/test";

import { layoutLearnPath, LEARN_PATH_SYMBOL, type LearnPathBox } from "./learnPath.ts";

const LONG =
  "Why a falling barometer and a turning wind together tell more than either of them alone";
const text = (title: string) => (maxWidth: number) => {
  const width = Math.min(maxWidth, 318, title.length * 15);
  const lines = Math.min(3, Math.ceil((title.length * 15) / width));
  return { width, above: 44, below: 20 + lines * 38 };
};
const course = (count: number, inChapter: number) => ({
  turn: count,
  chapters: Array.from({ length: Math.ceil(count / inChapter) }, (_, index) => ({
    id: `chapter-${index}`,
    heading: (maxWidth: number) => ({ width: Math.min(maxWidth, 240), height: 62 }),
  })),
  lessons: Array.from({ length: count }, (_, index) => ({
    slug: `lesson-${index}`,
    chapter: index === count - 1 ? null : `chapter-${Math.floor(index / inChapter)}`,
    prerequisites: index === 0 ? [] : [`lesson-${index - 1}`, "lesson-0", "gone"],
    caption: text(index % 3 === 0 ? LONG : index % 3 === 1 ? "Gusts" : "Isobars and wind"),
  })),
});

it.each(
  [400, 768, 1365, 1920].flatMap((width) =>
    [
      [4, 4],
      [19, 4],
      [40, 7],
      [60, 1],
      [60, 15],
    ].map(([count, inChapter]) => ({ width, count: count!, inChapter: inChapter! })),
  ),
)(
  "keeps every text, symbol and heading apart: $count lessons by $inChapter at $width px",
  ({ count, inChapter, width }) => {
    const layout = layoutLearnPath({ width, ...course(count, inChapter) });
    const radius = (width < 640 ? LEARN_PATH_SYMBOL.narrow : LEARN_PATH_SYMBOL.wide) / 2;
    const boxes: LearnPathBox[] = [
      ...layout.chapters.flatMap(({ heading }) => heading ?? []),
      ...layout.places.flatMap(({ caption, x, y }) => [
        caption,
        { left: x - radius, right: x + radius, top: y - radius, bottom: y + radius },
      ]),
    ];
    expect(layout.places).toHaveLength(count);
    const touching = boxes.flatMap((a, index) =>
      boxes
        .slice(index + 1)
        .filter(
          (b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
        ),
    );
    expect(touching).toEqual([]);
    const outside = boxes.filter(
      ({ bottom, left, right, top }) =>
        left < 0 || right > width || top < 0 || bottom > layout.height,
    );
    expect(outside).toEqual([]);
    for (const { from, to } of layout.links) {
      const [source, target] = [from, to].map(
        (slug) => layout.places.find((place) => place.slug === slug)!.chapter,
      );
      expect(Math.abs(source! - target!)).toBeLessThanOrEqual(1);
    }
  },
);
