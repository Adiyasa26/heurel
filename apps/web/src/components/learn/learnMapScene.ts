import type { LearnConnectedMapArrangement } from "./learnConnectedCourses.logic";
import { LEARN_MAP_UNIT } from "./learnMapIslands.logic";
import type { LearnGraphLink } from "./learnMapLessonPaint";
import type { LearnTerrainIsland, LearnTerrainLine } from "./learnMapTerrain";
import {
  learnMapNodeKey,
  type LearnSkillTreeGeometry,
  type LearnSkillTreePoint,
} from "./learnSkillTree.logic";

/** The learner's own course in `LearnTerrainIsland.id` and every per-course key of the map. */
export const LEARN_OWN_ISLAND = "";

export interface LearnMapLand {
  /** Changes exactly when the picture of the land has to be painted again. */
  readonly key: string;
  readonly islands: ReadonlyArray<LearnTerrainIsland>;
  readonly lines: ReadonlyArray<LearnTerrainLine>;
  /** The same lines with the lessons they join, to bring out the ones at a lesson. */
  readonly links: ReadonlyArray<LearnGraphLink>;
  /** Island color per course, by source id. */
  readonly tints: ReadonlyMap<string, number>;
}

interface LandLesson extends LearnSkillTreePoint {
  readonly key: string;
  readonly size: number;
  readonly chapter: string;
  readonly raised: boolean;
}
interface LandLink {
  readonly from: string;
  readonly to: string;
  readonly points: ReadonlyArray<LearnSkillTreePoint>;
  readonly typed: boolean;
}

const COURSE_LINE_BEND = 0.17;
const inUnits = (point: LearnSkillTreePoint) =>
  [point.x / LEARN_MAP_UNIT, point.y / LEARN_MAP_UNIT] as const;

function buildIsland(
  id: string,
  tint: number,
  lessons: ReadonlyArray<LandLesson>,
  links: ReadonlyArray<LandLink>,
) {
  const index = new Map(lessons.map((lesson, at) => [lesson.key, at]));
  const joined = new Set<string>();
  const landLinks: (readonly [number, number])[] = [];
  const lines: LearnGraphLink[] = [];
  for (const { from, to, points, typed } of links) {
    const a = index.get(from);
    const b = index.get(to);
    const [start, control, end] = points;
    if (a === undefined || b === undefined || !start || !control || !end) continue;
    const chapter = lessons[b]!.chapter;
    const crosses = lessons[a]!.chapter !== chapter;
    // One link holds a chapter to its island; the others would fill the bays between chapters.
    const shapes = !typed && (!crosses || !joined.has(chapter));
    if (crosses && !typed) joined.add(chapter);
    if (shapes) landLinks.push([a, b]);
    lines.push({
      fromKey: from,
      toKey: to,
      line: {
        from: inUnits(start),
        to: inUnits(end),
        control: inUnits(control),
        kind: typed ? "typed" : "step",
        faint: !shapes && !typed,
      },
    });
  }
  const island: LearnTerrainIsland = {
    id,
    closed: false,
    tint,
    lessons: lessons.map((lesson) => [
      (lesson.x + lesson.size / 2) / LEARN_MAP_UNIT,
      (lesson.y + lesson.size / 2) / LEARN_MAP_UNIT,
      lesson.raised,
    ]),
    links: landLinks,
  };
  return { island, lines };
}

/**
 * The land under the map from the places of its lessons. Pointing at a lesson or choosing one
 * never changes it, so a painted square stays good until a place or a result changes.
 */
export function buildLearnMapLand(
  own: Pick<LearnSkillTreeGeometry, "nodes" | "edges">,
  connected: Pick<LearnConnectedMapArrangement, "boxes" | "layers" | "crossEdges"> | null,
  raisedOwn: (slug: string) => boolean,
): LearnMapLand {
  const tints = new Map([[LEARN_OWN_ISLAND, 0]]);
  const islands: LearnTerrainIsland[] = [];
  const links: LearnGraphLink[] = [];
  const add = (built: ReturnType<typeof buildIsland>) => {
    islands.push(built.island);
    links.push(...built.lines);
  };
  if (own.nodes.length > 0) {
    add(
      buildIsland(
        LEARN_OWN_ISLAND,
        0,
        own.nodes.map(({ node, x, y, size }) => ({
          key: node.slug,
          x,
          y,
          size,
          chapter: node.cluster ?? "",
          raised: raisedOwn(node.slug),
        })),
        own.edges.map(({ from, to, points, relationship }) => ({
          from,
          to,
          points,
          typed: relationship !== undefined,
        })),
      ),
    );
  }
  const layers = new Map(connected?.layers.map((layer) => [layer.sourceId, layer]));
  connected?.boxes.forEach((box, index) => {
    const { sourceId } = box;
    tints.set(sourceId, index + 1);
    const layer = layers.get(sourceId);
    if (!layer) {
      const [x, y] = inUnits({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      islands.push({
        id: sourceId,
        closed: true,
        tint: index + 1,
        lessons: [[x, y, false]],
        links: [],
      });
      return;
    }
    add(
      buildIsland(
        sourceId,
        index + 1,
        layer.nodes.map(({ slug, x, y, size, cluster, result }) => ({
          key: learnMapNodeKey(sourceId, slug),
          x,
          y,
          size,
          chapter: cluster?.id ?? "",
          raised: result === "alone" || result === "helped",
        })),
        layer.edges.map(({ fromKey, toKey, points, relationship }) => ({
          from: fromKey,
          to: toKey,
          points,
          typed: relationship !== undefined,
        })),
      ),
    );
  });
  for (const { fromKey, toKey, points } of connected?.crossEdges ?? []) {
    const from = inUnits(points[0]!);
    const to = inUnits(points.at(-1)!);
    links.push({
      fromKey,
      toKey,
      line: {
        from,
        to,
        control: [
          (from[0] + to[0]) / 2 + (to[1] - from[1]) * COURSE_LINE_BEND,
          (from[1] + to[1]) / 2 - (to[0] - from[0]) * COURSE_LINE_BEND,
        ],
        kind: "course",
        faint: false,
      },
    });
  }
  const lines = links.map((link) => link.line);
  return { key: JSON.stringify([islands, lines]), islands, lines, links, tints };
}
