import {
  layoutLearnPath,
  type LearnPathCaption,
  type LearnPathLayout,
} from "@heurel/client-runtime/state/learn-path";
import type { LearnTreeSnapshot } from "@heurel/contracts/learn";

import { learnNodeDirectPrerequisites } from "@heurel/shared/learnTree";
import { seedHash } from "./learnLibrary.logic";

/**
 * Sizes of the texts on Path, in pixels at 100% text. The page's CSS uses the same numbers, and
 * the places of all lessons rest on them.
 */
export const LEARN_PATH_TEXT = {
  kicker: 18,
  action: 24,
  gap: 3,
  titleLines: 3,
  /** The lesson to go on with. */
  now: { max: 318, font: 35, line: 39, weight: 400, button: 46, lift: 44 },
  nowLong: { max: 318, font: 24, line: 27, weight: 400, button: 46, lift: 44 },
  lesson: { max: 205, font: 16, line: 21, weight: 600, button: 0, lift: 21 },
  heading: { font: 37, line: 42, weight: 400, lines: 3 },
  /** From here on a title is set smaller when its lesson is up next. */
  longTitle: 25,
} as const;

interface Fonts {
  readonly sans: string;
  readonly serif: string;
  /** Pixels per rem, divided by 16. */
  readonly scale: number;
}

let pen: OffscreenCanvasRenderingContext2D | undefined;

/** How a browser breaks `text` with `overflow-wrap: anywhere` and at most `limit` lines. */
function wrapText(text: string, font: string, maxWidth: number, limit: number) {
  pen ??= new OffscreenCanvas(1, 1).getContext("2d")!;
  pen.font = font;
  // Letter spacing and balanced lines make the real text a little narrower, never wider.
  const widthOf = (part: string) => pen!.measureText(part).width;
  let lines = 1,
    line = 0,
    widest = 0;
  const space = widthOf(" ");
  for (const word of text.trim().split(/\s+/)) {
    const width = widthOf(word);
    if (line > 0 && line + space + width > maxWidth) {
      lines += 1;
      line = 0;
    }
    line += (line > 0 ? space : 0) + width;
    if (line > maxWidth) {
      lines += Math.ceil(line / maxWidth) - 1;
      widest = maxWidth;
      line %= maxWidth;
    }
    widest = Math.max(widest, line);
  }
  return { width: Math.ceil(Math.min(widest, maxWidth)), lines: Math.min(lines, limit) };
}

/** The larger of what the lesson needs as the one up next and in any other state. */
function captionOf(title: string, { sans, serif, scale }: Fonts) {
  const { action, gap, kicker, lesson, longTitle, now, nowLong, titleLines } = LEARN_PATH_TEXT;
  const styles = [
    { ...(title.length > longTitle ? nowLong : now), family: serif },
    { ...lesson, family: sans },
  ];
  return (room: number): LearnPathCaption => {
    let width = 0,
      above = 0,
      below = 0;
    for (const { button, family, font, lift, line, max, weight } of styles) {
      const limit = Math.min(room, max * scale);
      const text = wrapText(title, `${weight} ${font * scale}px ${family}`, limit, titleLines);
      const height = (kicker + gap + text.lines * line + gap + (button || action)) * scale;
      // The lines above and below the title can be as wide as the text may become.
      width = Math.max(width, text.width, Math.min(limit, 205 * scale));
      above = Math.max(above, lift * scale);
      below = Math.max(below, height - lift * scale);
    }
    return { width, above, below };
  };
}

const kept = new Map<string, LearnPathLayout>();

export function clearLearnPathMeasurements() {
  kept.clear();
}

/** Where the lessons of a course stand on a page this wide. The same answer whatever is done. */
export function measureLearnPath(
  tree: LearnTreeSnapshot,
  width: number,
  fonts: Fonts,
  suggestion = false,
): LearnPathLayout {
  const clusters = tree.clusters ?? [];
  const bySlug = new Map(tree.nodes.map((node) => [node.slug, node]));
  const lessons = tree.nodes.map(({ cluster, slug, title }) => ({
    slug,
    title,
    chapter: cluster ?? null,
    prerequisites: learnNodeDirectPrerequisites(bySlug.get(slug)!, bySlug),
  }));
  const patch = suggestion ? tree.pendingSuggestions?.[0] : undefined;
  if (patch?.op.op === "split") {
    const index = lessons.findIndex((lesson) => lesson.slug === patch.nodeSlug);
    if (index >= 0)
      lessons.splice(index + 1, 0, {
        slug: "",
        title: patch.op.childTitle,
        chapter: lessons[index]?.chapter ?? null,
        prerequisites: [patch.nodeSlug],
      });
  }
  const key = JSON.stringify([tree.courseId, width, fonts, clusters, lessons]);
  const known = kept.get(key);
  if (known) return known;
  const { font, line, lines, weight } = LEARN_PATH_TEXT.heading;
  const { scale, serif } = fonts;
  const layout = layoutLearnPath({
    width,
    turn: seedHash(tree.courseId) % 5,
    lessons: lessons.map(({ title, ...lesson }) => ({
      ...lesson,
      caption: lesson.slug
        ? captionOf(title, fonts)
        : (room) => ({ width: Math.min(room, 280 * scale), above: 36 * scale, below: 100 * scale }),
    })),
    chapters: clusters.map(({ id, title }) => ({
      id,
      heading: (maxWidth) => {
        const text = wrapText(title, `${weight} ${font * scale}px ${serif}`, maxWidth, lines);
        return {
          width: Math.min(maxWidth, Math.max(text.width, 110 * scale)),
          height: (LEARN_PATH_TEXT.kicker + text.lines * line) * scale,
        };
      },
    })),
  });
  if (kept.size >= 12) kept.delete(kept.keys().next().value!);
  kept.set(key, layout);
  return layout;
}
