import type { LearnNodeRole } from "@heurel/contracts/learn";

import {
  learnNodeDirectPrerequisites,
  resolveLearnNodeRole,
  type LearnRouteNode,
} from "./learnTree.ts";

export interface LearnMapPoint {
  readonly x: number;
  readonly y: number;
}

const CHAPTER_GAP = 1.62;
const CHAPTER_RING = 0.8;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export interface LearnIslandLesson {
  readonly id: string;
  readonly chapter: string;
  /** Larger than its neighbours, so it keeps a little more room. */
  readonly main: boolean;
}

interface Placed {
  x: number;
  y: number;
  readonly chapter: number;
  readonly main: boolean;
  readonly fixed: boolean;
}

/** Whether enough lessons have a place already for the others to join them. */
export function keepsLearnIsland(
  lessons: ReadonlyArray<LearnIslandLesson>,
  previous: ReadonlyMap<string, LearnMapPoint>,
): boolean {
  const known = lessons.filter((lesson) => previous.has(lesson.id)).length;
  return known > 0 && known * 2 >= lessons.length;
}

/**
 * Centers for one course's lessons, in map units: chapters sit around the middle, their lessons
 * close together. The result depends on the lesson list alone, never on the window or on results.
 * Lessons in `previous` stay exactly where they were and only new ones look for a place.
 */
export function layoutLearnIsland(
  lessons: ReadonlyArray<LearnIslandLesson>,
  links: ReadonlyArray<readonly [from: string, to: string]>,
  previous?: ReadonlyMap<string, LearnMapPoint>,
): ReadonlyMap<string, LearnMapPoint> {
  const known = previous ? lessons.filter((lesson) => previous.has(lesson.id)).length : 0;
  const warm = previous !== undefined && keepsLearnIsland(lessons, previous);

  const chapterSizes = new Map<string, number>();
  for (const { chapter } of lessons) {
    chapterSizes.set(chapter, (chapterSizes.get(chapter) ?? 0) + 1);
  }
  const chapterIndex = new Map([...chapterSizes.keys()].map((id, index) => [id, index]));
  const weights = [...chapterSizes.values()].map(Math.sqrt);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
  const ring =
    chapterSizes.size < 2
      ? 0
      : 0.58 * Math.sqrt(lessons.length) * (chapterSizes.size === 2 ? 0.6 : CHAPTER_RING);
  let turn = -2;
  const centers = weights.map((weight) => {
    const width = (weight / totalWeight) * Math.PI * 2;
    const angle = turn + width / 2;
    turn += width;
    return { x: Math.cos(angle) * ring, y: Math.sin(angle) * ring };
  });
  if (warm) {
    const sums = centers.map(() => ({ x: 0, y: 0, count: 0 }));
    let right = -Infinity;
    let middle = 0;
    for (const lesson of lessons) {
      const point = previous!.get(lesson.id);
      if (!point) continue;
      const sum = sums[chapterIndex.get(lesson.chapter)!]!;
      sum.x += point.x;
      sum.y += point.y;
      sum.count += 1;
      right = Math.max(right, point.x);
      middle += point.y / known;
    }
    sums.forEach((sum, index) => {
      if (sum.count > 0) centers[index] = { x: sum.x / sum.count, y: sum.y / sum.count };
      else {
        // A chapter that did not exist before starts beside the island and grows to the right.
        right += CHAPTER_GAP + 0.52 * Math.sqrt([...chapterSizes.values()][index]!);
        centers[index] = { x: right, y: middle };
      }
    });
  }

  const ordinal = new Map<string, number>();
  const placed: Placed[] = lessons.map((lesson) => {
    const chapter = chapterIndex.get(lesson.chapter)!;
    const index = ordinal.get(lesson.chapter) ?? 0;
    ordinal.set(lesson.chapter, index + 1);
    const before = warm ? previous!.get(lesson.id) : undefined;
    const angle = index * GOLDEN_ANGLE + chapter;
    const radius = 0.52 * Math.sqrt(index);
    return {
      x: before?.x ?? centers[chapter]!.x + Math.cos(angle) * radius,
      y: before?.y ?? centers[chapter]!.y + Math.sin(angle) * radius,
      chapter,
      main: lesson.main,
      fixed: before !== undefined,
    };
  });

  const byId = new Map(lessons.map((lesson, index) => [lesson.id, placed[index]!]));
  const springs = links.flatMap(([from, to]) => {
    const a = byId.get(from);
    const b = byId.get(to);
    return a && b && a !== b ? [{ a, b, pull: a.chapter === b.chapter ? 0.05 : 0.006 }] : [];
  });
  const shift = (a: Placed, b: Placed, dx: number, dy: number) => {
    // A lesson that keeps its place leaves the whole move to the other one.
    const share = a.fixed === b.fixed ? 0.5 : a.fixed ? 0 : 1;
    if (!a.fixed) {
      a.x -= dx * share;
      a.y -= dy * share;
    }
    if (!b.fixed) {
      b.x += dx * (1 - share);
      b.y += dy * (1 - share);
    }
  };
  const rounds = known === lessons.length && warm ? 0 : 260;
  for (let round = 0; round < rounds; round += 1) {
    const cool = 1 - (round / rounds) * 0.9;
    for (const { a, b, pull } of springs) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = Math.hypot(dx, dy) || 0.01;
      const move = -(((distance - 1.02) / distance) * pull * cool * 2);
      shift(a, b, dx * move, dy * move);
    }
    for (let i = 0; i < placed.length; i += 1) {
      const a = placed[i]!;
      for (let j = i + 1; j < placed.length; j += 1) {
        const b = placed[j]!;
        if (a.fixed && b.fixed) continue;
        const room =
          a.chapter === b.chapter ? 1 + (a.main ? 0.1 : 0) + (b.main ? 0.1 : 0) : CHAPTER_GAP;
        let dx = b.x - a.x;
        const dy = b.y - a.y;
        if (Math.abs(dx) >= room || Math.abs(dy) >= room) continue;
        if (dx === 0 && dy === 0) dx = 0.01;
        const distance = Math.hypot(dx, dy);
        if (distance >= room) continue;
        const move = (room - distance) / distance;
        shift(a, b, dx * move, dy * move);
      }
    }
    for (const point of placed) {
      if (point.fixed) continue;
      const center = centers[point.chapter]!;
      point.x += (center.x - point.x) * 0.05 * cool;
      point.y += (center.y - point.y) * 0.05 * cool;
    }
  }
  return new Map(lessons.map((lesson, index) => [lesson.id, placed[index]!]));
}

/** Courses of the same size would look alike, so every island is turned its own way, once. */
export function turnLearnIsland(
  points: ReadonlyMap<string, LearnMapPoint>,
  turn: number,
): ReadonlyMap<string, LearnMapPoint> {
  const across = Math.cos(turn * GOLDEN_ANGLE);
  const down = Math.sin(turn * GOLDEN_ANGLE);
  const side = turn % 2 === 0 ? 1 : -1;
  return new Map(
    [...points].map(([id, { x, y }]) => [
      id,
      { x: side * (x * across - y * down), y: x * down + y * across },
    ]),
  );
}

type LearnIslandNode = LearnRouteNode & {
  readonly cluster?: string | undefined;
  readonly landmark?: boolean | undefined;
  readonly role?: LearnNodeRole | undefined;
};

/** What an island is made of. Home and the course's own map use this, so both draw one shape. */
export function learnIslandOf(nodes: ReadonlyArray<LearnIslandNode>): {
  readonly lessons: ReadonlyArray<LearnIslandLesson>;
  readonly links: ReadonlyArray<readonly [from: string, to: string]>;
} {
  const bySlug = new Map(nodes.map((node) => [node.slug, node]));
  const chapters = new Set<string>();
  return {
    lessons: nodes.map((node) => {
      const chapter = node.cluster ?? "";
      const opensChapter = node.cluster !== undefined && !chapters.has(chapter);
      chapters.add(chapter);
      return {
        id: node.slug,
        chapter,
        main: opensChapter || node.landmark === true || resolveLearnNodeRole(node) === "capstone",
      };
    }),
    links: nodes.flatMap((node) =>
      learnNodeDirectPrerequisites(node, bySlug)
        .filter((from) => from !== node.slug && bySlug.has(from))
        .map((from) => [from, node.slug] as const),
    ),
  };
}

/** One island's room on the map of all courses, in map pixels at 100% zoom. */
export const LEARN_LAND_SLOT = { width: 350, height: 384 } as const;
export const LEARN_LAND_COLORS = 4;
/** The sea is wider than it is high, as most windows are. */
const LAND_WIDE = 1.45;

export interface LearnLandPlace extends LearnMapPoint {
  readonly color: number;
}

const random = (seed: number) => {
  let state = (seed * 2654435761) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

/**
 * A free place for one more island: near the middle, never over another, and not in rows. The same
 * `taken` always gives the same place.
 */
export function nextLearnLandPlace(taken: ReadonlyArray<LearnLandPlace>): LearnLandPlace {
  if (taken.length === 0) return { x: 0, y: 0, color: 0 };
  const next = random(taken.length + 1);
  const gap = next() * 44;
  const reach = Math.max(...taken.map((one) => Math.hypot(one.x / LAND_WIDE, one.y))) + 760;
  let best: (LearnMapPoint & { readonly cost: number }) | undefined;
  for (let round = 0; round < 4_000 || best === undefined; round += 1) {
    const angle = next() * Math.PI * 2;
    const distance = Math.sqrt(next()) * (reach + Math.max(0, round - 4_000));
    const x = Math.cos(angle) * distance * LAND_WIDE;
    const y = Math.sin(angle) * distance;
    // An uneven coast, so that the whole never becomes a circle.
    let cost =
      distance *
      (1 +
        0.05 * Math.sin(2 * angle + 1.6) +
        0.07 * Math.sin(3 * angle + 2.4) +
        0.05 * Math.sin(5 * angle));
    if (best !== undefined && cost >= best.cost) continue;
    let isFree = true;
    for (const one of taken) {
      const dx = Math.abs(x - one.x);
      const dy = Math.abs(y - one.y);
      const width = LEARN_LAND_SLOT.width + gap * 0.6;
      const height = LEARN_LAND_SLOT.height + gap;
      if ((dx / width) ** 4 + (dy / height) ** 4 < 1) {
        isFree = false;
        break;
      }
      // Beside or straight below another looks like a table.
      if (dx < 620 && dy < 70) cost += (70 - dy) * 2.4;
      if (dy < 720 && dx < 60) cost += (60 - dx) * 2;
    }
    if (isFree && (best === undefined || cost < best.cost)) best = { x, y, cost };
  }
  const place = { x: Math.round(best.x), y: Math.round(best.y) };
  const crowd = Array.from({ length: LEARN_LAND_COLORS }, (_, color) =>
    taken.reduce(
      (sum, one) =>
        one.color === color
          ? sum + 1 / (1 + Math.hypot(one.x - place.x, one.y - place.y) ** 2)
          : sum,
      0,
    ),
  );
  return { ...place, color: crowd.indexOf(Math.min(...crowd)) };
}

/** Changes when lessons come, go or move, so that a number never names the wrong lesson. */
export function learnLessonListKey(slugs: ReadonlyArray<string>): number {
  let hash = 5381;
  for (const slug of slugs) {
    for (let index = 0; index < slug.length; index += 1) {
      hash = (Math.imul(hash, 33) ^ slug.charCodeAt(index)) | 0;
    }
    hash = (Math.imul(hash, 33) ^ 10) | 0;
  }
  return hash >>> 0;
}
