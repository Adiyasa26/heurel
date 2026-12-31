import type { LearnConnectedCourse } from "@heurel/contracts/learn";

import artwork from "../../assets/heurel/heurel.svg?raw";
import { textDirection } from "~/textDirection";
import type { SkillTokenNodeData } from "./LearnSkillTreeNode";
import { layoutLearnConnectedCourses } from "./learnConnectedCourses.logic";
import { LEARN_MAP_UNIT, type LearnIslandArrangement } from "./learnMapIslands.logic";
import {
  learnIslandColors,
  learnLandColor,
  learnLessonDot,
  learnLessonState,
  learnLessonTone,
  paintLearnLesson,
  placeLearnIslandNames,
  shortenLearnText,
} from "./learnMapLessonPaint";
import { buildLearnMapLand, LEARN_OWN_ISLAND } from "./learnMapScene";
import { traceLearnIslandCoast } from "./learnMapTerrain";
import { openLearnTerrain } from "./learnMapTerrainLayer";
import { learnMapNodeKey, type LearnSkillTreeGeometry } from "./learnSkillTree.logic";

export const LEARN_SHARE_SHAPES = {
  story: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
  wide: { width: 1600, height: 900 },
} as const satisfies Partial<Record<LearnIslandArrangement, { width: number; height: number }>>;
export type LearnShareShape = keyof typeof LEARN_SHARE_SHAPES;

export interface LearnShareMap {
  readonly title: string;
  readonly geometry: LearnSkillTreeGeometry;
  readonly courses: ReadonlyArray<LearnConnectedCourse>;
  readonly openSourceIds: ReadonlySet<string>;
  /** The map's lessons, for their kinds, chapters and results. */
  readonly lessons: ReadonlyArray<SkillTokenNodeData>;
}

export interface LearnShareLook {
  readonly shape: LearnShareShape;
  readonly dark: boolean;
  readonly names: boolean;
  readonly progress: boolean;
}

/** The picture has its own colors, so it looks the same whatever theme the learner uses. */
const COLORS = {
  dark: {
    paper: "#211c19",
    ink: "#f9f0e2",
    muted: "#c9b9a9",
    primary: "#ff9d70",
    danger: "#f08c8c",
    warning: "#f2bc5c",
  },
  light: {
    paper: "#f3ecdb",
    ink: "#292318",
    muted: "#655845",
    primary: "#c24e28",
    danger: "#bd4449",
    warning: "#b4750c",
  },
} as const;
/** Lessons are drawn as on a map at this zoom, which keeps them round and clear. */
const LESSON_GROWTH = 1.5;
const LAND_MARGIN = 1.3;

/**
 * Paints the map as a picture to share. Without `progress` nothing in it depends on a result:
 * the land is flat and every lesson looks the same.
 */
export async function paintLearnSharePicture(
  map: LearnShareMap,
  look: LearnShareLook,
  font: string,
): Promise<OffscreenCanvas> {
  const { width, height } = LEARN_SHARE_SHAPES[look.shape];
  const { names, progress } = look;
  const palette = learnIslandColors({ ...COLORS[look.dark ? "dark" : "light"], font });
  const lessons = new Map(map.lessons.map((data) => [data.id, data]));
  const passed = (key: string): "alone" | "helped" | "none" => {
    const data = progress ? lessons.get(key) : undefined;
    const state = data && learnLessonState(data);
    return state === "alone" || state === "helped" ? state : "none";
  };
  const arranged = layoutLearnConnectedCourses(map.geometry, map.courses, map.openSourceIds, {
    arrangement: look.shape,
  });
  const arrangement = {
    ...arranged,
    layers: arranged.layers.map((layer) => ({
      ...layer,
      nodes: layer.nodes.map((node) => ({
        ...node,
        result: passed(learnMapNodeKey(layer.sourceId, node.slug)),
      })),
    })),
  };
  const land = buildLearnMapLand(map.geometry, arrangement, (slug) => passed(slug) !== "none");

  // Lengths in the picture follow its size, so all three shapes look alike.
  const u = Math.sqrt(width * height) / 100;
  const story = look.shape === "story";
  const inset = {
    top: (names ? 8 : 5) * u,
    side: 4 * u,
    bottom: (story || names ? 13 : 10) * u,
  };
  const points = land.islands.flatMap((island) => island.lessons);
  const left = Math.min(...points.map(([x]) => x)) - LAND_MARGIN;
  const right = Math.max(...points.map(([x]) => x)) + LAND_MARGIN;
  const top = Math.min(...points.map(([, y]) => y)) - LAND_MARGIN;
  const bottom = Math.max(...points.map(([, y]) => y)) + LAND_MARGIN;
  const unit = Math.min(
    (width - inset.side * 2) / (right - left),
    (height - inset.top - inset.bottom) / (bottom - top),
    // A course of a few lessons does not blow them up to fill the picture.
    30 * u,
  );
  const x = Math.round(((left + right) / 2) * unit - width / 2);
  const y = Math.round(((top + bottom) / 2) * unit - (inset.top + height - inset.bottom) / 2);
  const pixel = Math.min(u / 5.2, unit / 15);
  const placedNames = names
    ? placeLearnIslandNames(
        land.islands.map((island) => ({
          id: island.id,
          title:
            island.id === LEARN_OWN_ISLAND
              ? map.title
              : (map.courses.find(({ sourceId }) => sourceId === island.id)?.title ?? ""),
          detail: null,
          own: island.id === LEARN_OWN_ISLAND,
          coast: traceLearnIslandCoast(island),
        })),
        unit,
        font,
        { pixel, sizes: [14.5, 13], lift: 15, limits: [x, x + width] },
      )
    : [];

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const terrain = openLearnTerrain({ ...land, colors: palette.terrain });
  try {
    const bitmap = await terrain.paint({
      x,
      y,
      width,
      height,
      unit,
      pixel,
      gaps: placedNames.map(({ box }) => box),
      picture: true,
    });
    if (!bitmap) throw new Error("The map's land was not painted.");
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
  } finally {
    terrain.close();
  }

  const paintLesson = (key: string, corner: { x: number; y: number; size: number }) => {
    const data = lessons.get(key);
    if (!data) return;
    const { land: color, kind } = learnLessonDot(
      data,
      palette,
      learnLandColor(palette, land.tints.get(data.courseSourceId ?? LEARN_OWN_ISLAND) ?? 0),
      0,
      0,
      0,
    );
    paintLearnLesson(
      ctx,
      {
        x: ((corner.x + corner.size / 2) / LEARN_MAP_UNIT) * unit - x,
        y: ((corner.y + corner.size / 2) / LEARN_MAP_UNIT) * unit - y,
        radius: pixel * LESSON_GROWTH * (kind === "capstone" ? 5.5 : 4.5),
        // An early final project has a color of its own on the map, which would give it away.
        tone: learnLessonTone({ ...data, passedEarly: false }, palette),
        land: color,
        kind,
        state: passed(key),
        picture: true,
      },
      palette,
      pixel,
      false,
    );
  };
  for (const entry of map.geometry.nodes) paintLesson(entry.node.slug, entry);
  for (const layer of arrangement.layers)
    for (const node of layer.nodes) paintLesson(learnMapNodeKey(layer.sourceId, node.slug), node);

  ctx.fillStyle = palette.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const name of placedNames) {
    const own = name.id === LEARN_OWN_ISLAND;
    const title = own
      ? map.title
      : (map.courses.find(({ sourceId }) => sourceId === name.id)?.title ?? "");
    ctx.font = `${own ? 650 : 560} ${(own ? 14.5 : 13) * pixel}px ${font}`;
    ctx.direction = textDirection(title) ?? "ltr";
    ctx.fillText(shortenLearnText(title, ctx.font, name.width + 1), name.x - x, name.y - y);
  }
  paintLogo(ctx, width, height - (story ? 9 : 6.4) * u, u, look.dark, palette.ink, font);
  return canvas;
}

function paintLogo(
  ctx: OffscreenCanvasRenderingContext2D,
  width: number,
  top: number,
  u: number,
  dark: boolean,
  ink: string,
  font: string,
) {
  const size = 3.4 * u;
  ctx.font = `600 ${2.3 * u}px ${font}`;
  const left = width / 2 - (size + 1.1 * u + ctx.measureText("Heurel").width) / 2;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(left, top, size, size, 0.6 * u);
  ctx.fillStyle = dark ? "#ffffff" : ink;
  ctx.fill();
  ctx.clip();
  ctx.translate(left, top);
  ctx.scale(size / 304, size / 304);
  ctx.translate(-401.1315, -1296.5075);
  ctx.transform(1.00795, 0, 0, 1.00795, -273.085712, -133.099024);
  ctx.fillStyle = dark ? "#111111" : "#ffffff";
  const mark = new Path2D(/heurel-logo-mark[^>]*? d="([^"]+)"/.exec(artwork)?.[1]);
  // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- fills a drawing, not an array
  ctx.fill(mark);
  ctx.restore();
  ctx.fillStyle = ink;
  ctx.direction = "ltr";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("Heurel", left + size + 1.1 * u, top + size * 0.53);
}
