export interface LearnPathCaption {
  readonly width: number;
  /** From the lesson's middle up to the text's top edge. */
  readonly above: number;
  readonly below: number;
}

export interface LearnPathLesson {
  readonly slug: string;
  readonly chapter: string | null;
  readonly prerequisites: ReadonlyArray<string>;
  /**
   * The room its text needs at most, in every state that it can have. So nothing moves when the
   * learner goes on.
   */
  readonly caption: (maxWidth: number) => LearnPathCaption;
}

export interface LearnPathChapter {
  readonly id: string;
  readonly heading: (maxWidth: number) => { readonly width: number; readonly height: number };
}

export interface LearnPathBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface LearnPathPlace {
  readonly slug: string;
  readonly chapter: number;
  /** The middle of the lesson. */
  readonly x: number;
  readonly y: number;
  /** Where its text stands, left or right on the screen also for right-to-left titles. */
  readonly side: "left" | "right";
  readonly captionWidth: number;
  readonly caption: LearnPathBox;
}

export interface LearnPathLink {
  readonly from: string;
  readonly to: string;
  readonly isBetweenChapters: boolean;
  /** An SVG path. */
  readonly d: string;
}

export interface LearnPathLayout {
  readonly width: number;
  readonly height: number;
  readonly places: ReadonlyArray<LearnPathPlace>;
  readonly chapters: ReadonlyArray<{
    /** Null for lessons that belong to no chapter. */
    readonly id: string | null;
    readonly heading: LearnPathBox | null;
    readonly side: "left" | "right";
    readonly top: number;
    readonly bottom: number;
  }>;
  readonly links: ReadonlyArray<LearnPathLink>;
  /** What a lesson needs from further up: named at the lesson, because a line would cross chapters. */
  readonly named: ReadonlyArray<{ readonly slug: string; readonly needs: ReadonlyArray<string> }>;
}

/** The largest lesson symbol, which the one up next has. */
export const LEARN_PATH_SYMBOL = { wide: 84, narrow: 70 } as const;
const NARROW_WIDTH = 640;
const EDGE = 12;
const CAPTION_GAP = 12;
const CLEARANCE = 10;
const HEADING_TOP = 14;

/** Per chapter: where its first lessons stand, across as a part of the width and down in pixels. */
const PATTERNS: ReadonlyArray<ReadonlyArray<readonly [across: number, down: number]>> = [
  [
    [0.37, 77],
    [0.61, 242],
    [0.26, 341],
    [0.72, 432],
  ],
  [
    [0.66, 92],
    [0.32, 222],
    [0.77, 337],
    [0.43, 436],
  ],
  [
    [0.56, 81],
    [0.375, 242],
    [0.724, 366],
    [0.245, 426],
  ],
  [
    [0.33, 84],
    [0.635, 233],
    [0.345, 366],
    [0.785, 464],
  ],
  [
    [0.59, 89],
    [0.28, 249],
    [0.69, 408],
    [0.35, 492],
  ],
];
const LATER_ACROSS = [0.66, 0.3, 0.74, 0.4, 0.6, 0.25];

const isApart = (a: LearnPathBox, b: LearnPathBox) =>
  a.right + CLEARANCE <= b.left ||
  b.right + CLEARANCE <= a.left ||
  a.bottom + CLEARANCE <= b.top ||
  b.bottom + CLEARANCE <= a.top;

/**
 * A course from top to bottom, chapter by chapter, for a page of `width`. It depends only on the
 * lessons, never on progress. Texts, symbols and headings never touch each other: what has no room
 * at its usual height moves down.
 */
export function layoutLearnPath({
  chapters,
  lessons,
  turn,
  width,
}: {
  readonly width: number;
  /** In the order of the course. Lessons of one chapter need not follow each other. */
  readonly lessons: ReadonlyArray<LearnPathLesson>;
  readonly chapters: ReadonlyArray<LearnPathChapter>;
  /** Which pattern the first chapter gets, so that courses differ. */
  readonly turn: number;
}): LearnPathLayout {
  const isNarrow = width < NARROW_WIDTH;
  const radius = (isNarrow ? LEARN_PATH_SYMBOL.narrow : LEARN_PATH_SYMBOL.wide) / 2;
  const known = new Map(chapters.map((chapter) => [chapter.id, chapter]));
  const groups = new Map<string | null, LearnPathLesson[]>();
  for (const { id } of chapters) groups.set(id, []);
  for (const lesson of lessons) {
    const id = lesson.chapter !== null && known.has(lesson.chapter) ? lesson.chapter : null;
    groups.set(id, [...(groups.get(id) ?? []), lesson]);
  }

  const taken: LearnPathBox[] = [];
  const places: LearnPathPlace[] = [];
  const placeOf = new Map<string, LearnPathPlace & { readonly index: number }>();
  const shown: Array<LearnPathLayout["chapters"][number]> = [];
  let top = 68;
  for (const [id, members] of groups) {
    if (members.length === 0) continue;
    const chapter = shown.length;
    const pattern = PATTERNS[(chapter + Math.abs(turn)) % PATTERNS.length]!;
    const side = pattern[0]![0] < 0.5 ? "right" : "left";
    const margin = Math.round(width * (isNarrow ? 0.06 : 0.1));
    const size = id === null ? undefined : known.get(id)!.heading(Math.round(width * 0.44));
    const heading =
      size === undefined
        ? null
        : {
            left: side === "left" ? margin : width - margin - size.width,
            right: side === "left" ? margin + size.width : width - margin,
            top: top + HEADING_TOP,
            bottom: top + HEADING_TOP + size.height,
          };
    if (heading) taken.push(heading);
    let bottom = heading?.bottom ?? top;
    members.forEach((lesson, index) => {
      const [usual, down] = pattern[index] ?? [
        LATER_ACROSS[(chapter + index) % LATER_ACROSS.length]!,
        pattern.at(-1)![1] + (index - 3) * 130,
      ];
      const across = !isNarrow ? usual : usual < 0.5 ? usual * 0.6 : 1 - (1 - usual) * 0.6;
      const x = Math.round(width * across);
      const inner = x > width / 2 ? "left" : "right";
      // Beside the heading, the first text stands on the outer side, if it has room there.
      const outer = inner === "left" ? "right" : "left";
      const roomOn = (one: "left" | "right") =>
        (one === "left" ? x : width - x) - radius - CAPTION_GAP - EDGE;
      const captionSide = index === 0 && !isNarrow && roomOn(outer) >= 220 ? outer : inner;
      const room = roomOn(captionSide);
      const text = lesson.caption(room);
      const near = x + (captionSide === "left" ? -1 : 1) * (radius + CAPTION_GAP);
      const captionAt = (y: number): LearnPathBox => ({
        left: captionSide === "left" ? near - text.width : near,
        right: captionSide === "left" ? near : near + text.width,
        top: y - text.above,
        bottom: y + text.below,
      });
      const symbolAt = (y: number): LearnPathBox => ({
        left: x - radius,
        right: x + radius,
        top: y - radius,
        bottom: y + radius,
      });
      let y = Math.round(top + (isNarrow ? 141 + index * 130 : down));
      for (;;) {
        const boxes = [symbolAt(y), captionAt(y)];
        let push = 0;
        for (const box of boxes) {
          for (const other of taken) {
            if (!isApart(box, other)) {
              push = Math.max(push, Math.ceil(other.bottom + CLEARANCE - box.top));
            }
          }
        }
        if (push === 0) break;
        y += push;
      }
      const caption = captionAt(y);
      taken.push(symbolAt(y), caption);
      const place = {
        slug: lesson.slug,
        chapter,
        x,
        y,
        side: captionSide,
        captionWidth: room,
        caption,
      } satisfies LearnPathPlace;
      places.push(place);
      placeOf.set(lesson.slug, { ...place, index });
      bottom = Math.max(bottom, y + radius, caption.bottom);
    });
    shown.push({ id, heading, side, top, bottom });
    top = bottom + (isNarrow ? 30 : 12);
  }

  const links: LearnPathLink[] = [];
  const named: Array<LearnPathLayout["named"][number]> = [];
  for (const { prerequisites, slug } of lessons) {
    const to = placeOf.get(slug)!;
    const needs: string[] = [];
    for (const from of new Set(prerequisites)) {
      const source = placeOf.get(from);
      if (!source || from === slug) continue;
      if (Math.abs(to.chapter - source.chapter) > 1) {
        needs.push(from);
        continue;
      }
      const isBetweenChapters = to.chapter !== source.chapter;
      links.push({
        from,
        to: slug,
        isBetweenChapters,
        d: curve(source, to, isBetweenChapters, width),
      });
    }
    if (needs.length > 0) named.push({ slug, needs });
  }
  return { width, height: top, places, chapters: shown, links, named };
}

function curve(
  from: LearnPathPlace,
  to: LearnPathPlace & { readonly index: number },
  isBetweenChapters: boolean,
  width: number,
): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const n = Math.round;
  const through = (ax: number, ay: number, bx: number, by: number) =>
    `M${from.x} ${from.y}C${n(ax)} ${n(ay)} ${n(bx)} ${n(by)} ${to.x} ${to.y}`;
  if (isBetweenChapters) {
    const x = from.x > width / 2 ? width - 30 : 30;
    return through(x, from.y + 125, x, to.y - 120);
  }
  if (to.index === 1) return through(from.x + dx * 0.08, from.y + dy * 0.5, to.x, to.y - dy * 0.65);
  const outer = to.x > width / 2 ? 1 : -1;
  const reach = width < NARROW_WIDTH ? 0.26 : to.index === 2 ? 0.1 : 0.155;
  const x = Math.min(width - 18, Math.max(18, to.x + outer * width * reach));
  // A line that starts on the same side swings out below its start, not through the texts beside it.
  return width >= NARROW_WIDTH && from.x > width / 2 === (outer === 1)
    ? through(
        from.x - outer * 8,
        from.y + dy * 0.37,
        Math.min(width - 18, Math.max(18, x + outer * 43)),
        to.y - dy * 0.64,
      )
    : through(x, from.y + dy * 0.16, x, to.y - 55);
}
