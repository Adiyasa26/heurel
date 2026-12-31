import { resolveLearnNodeKind } from "@heurel/shared/learnTree";

import { textDirection, type TextDirection } from "~/textDirection";
import type { SkillTokenNodeData } from "./LearnSkillTreeNode";
import {
  boxesTouch,
  mixColor,
  traceTerrainLine,
  withAlpha,
  type LearnIslandCoast,
  type LearnTerrainBox,
  type LearnTerrainColors,
  type LearnTerrainLine,
} from "./learnMapTerrain";
import {
  learnMapResultMark,
  learnSkillTreeLod,
  type LearnMapResultMark,
} from "./learnSkillTree.logic";

const TONES = {
  dark: {
    blue: "#8EB4DC",
    amber: "#F2BC5C",
    teal: "#66CBB8",
    violet: "#C9A2D0",
    rose: "#F08C8C",
    emerald: "#9CC98F",
    cyan: "#7CC4D6",
    orange: "#F0A06A",
  },
  light: {
    blue: "#3F6C9C",
    amber: "#B4750C",
    teal: "#1B8172",
    violet: "#85588E",
    rose: "#BD4449",
    emerald: "#4C7F45",
    cyan: "#2A7F95",
    orange: "#B8622B",
  },
} as const;

export interface LearnIslandPalette {
  readonly dark: boolean;
  readonly paper: string;
  readonly ink: string;
  readonly muted: string;
  readonly primary: string;
  readonly danger: string;
  readonly warning: string;
  readonly font: string;
  readonly tones: Readonly<Record<keyof typeof TONES.dark, string>>;
  readonly terrain: LearnTerrainColors;
}

export function learnIslandColors(theme: {
  readonly paper: string;
  readonly ink: string;
  readonly muted: string;
  readonly primary: string;
  readonly danger: string;
  readonly warning: string;
  readonly font: string;
}): LearnIslandPalette {
  const { paper, primary } = theme;
  const light = [1, 3, 5].map((at) => parseInt(paper.slice(at, at + 2), 16) / 255);
  const dark = 0.21 * light[0]! + 0.72 * light[1]! + 0.07 * light[2]! < 0.5;
  // Half paper, so the land belongs to whichever theme the learner chose.
  const lands = dark
    ? ["#87683B", "#3D6681", "#755477", "#53744D"]
    : ["#EFD8A7", "#BFD6EB", "#DDCCE7", "#C9DEC9"];
  const hills = dark
    ? [primary, "#86B2E0", "#CDA0D6", "#74CDB4"].map((color) => mixColor(color, "#F3D9AE", 0.35))
    : [primary, "#3A6A9E", "#85538F", "#1C8070"];
  return {
    ...theme,
    dark,
    tones: dark ? TONES.dark : TONES.light,
    terrain: {
      dark,
      paper,
      ground: mixColor(paper, dark ? "#9E7B5A" : "#B28854", 0.2),
      ink: theme.ink,
      link: primary,
      contour: dark ? "#E3C79E" : "#7A5B32",
      lands: lands.map((land) => mixColor(paper, land, 0.5)),
      hills,
    },
  };
}

/** Theme colors can be written in any CSS form; the map mixes them, so it needs plain numbers. */
export function readLearnIslandPalette(element: HTMLElement): LearnIslandPalette {
  const css = getComputedStyle(element);
  const ctx = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
  const read = (name: string, fallback: string) => {
    ctx.fillStyle = fallback;
    const value = css.getPropertyValue(`--${name}`).trim();
    if (value) ctx.fillStyle = value;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return `#${[r!, g!, b!].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
  };
  return learnIslandColors({
    paper: read("background", "#ffffff"),
    ink: read("foreground", "#222222"),
    muted: read("muted-foreground", "#71717a"),
    primary: read("primary", "#c24e28"),
    danger: read("destructive", "#dc2626"),
    warning: read("warning", "#d97706"),
    font: css.fontFamily,
  });
}

export function learnLandColor({ terrain }: LearnIslandPalette, tint: number): string {
  const { lands } = terrain;
  return lands[tint === 0 ? 0 : 1 + ((tint - 1) % (lands.length - 1))]!;
}

/** From here lessons show their kind; further out they are plain dots. */
const SHAPES_ZOOM = 0.35;
const UP_NEXT_ZOOM = 0.115;
const CHAPTER_NAMES_ZOOM = 0.3;
const LESSON_NAMES_ZOOM = 0.59;
const OVERVIEW_ZOOM = 0.19;
const FULL_SIZE_ZOOM = 1.12;

/** Lessons shrink slower than the land between them, so a whole course still reads as dots. */
export function learnLessonScale(zoom: number): number {
  return zoom < OVERVIEW_ZOOM
    ? 0.24 * (zoom / OVERVIEW_ZOOM) ** 0.72
    : Math.min(zoom, FULL_SIZE_ZOOM) ** 0.86;
}
export const LEARN_LESSON_MIN_RADIUS = 5;

/** Radius on screen at 100% size, before `learnLessonScale` shrinks it. */
export function learnLessonFullRadius(
  data: Pick<SkillTokenNodeData, "entry" | "nodeScale" | "upNext">,
): number {
  return (data.entry.size / 2) * data.nodeScale * (data.upNext ? 1.35 : 1);
}

export function learnLessonRadius(
  data: Pick<SkillTokenNodeData, "entry" | "nodeScale" | "upNext">,
  zoom: number,
): number {
  return Math.max(LEARN_LESSON_MIN_RADIUS, learnLessonFullRadius(data) * learnLessonScale(zoom));
}

const GLYPHS = {
  article:
    "M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",
  quiz: "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3M12 17h.01",
  "hands-on":
    "M12 3q1 4 4 6.5t3 5.5a1 1 0 0 1-14 0 5 5 0 0 1 1-3 1 1 0 0 0 5 0c0-2-1.5-3-1.5-5q0-2 2.5-4",
  capstone:
    "M10 14.66v1.626a2 2 0 0 1-.976 1.696A5 5 0 0 0 7 21.978M14 14.66v1.626a2 2 0 0 0 .976 1.696A5 5 0 0 1 17 21.978M18 9h1.5a1 1 0 0 0 0-5H18M4 22h16M6 9a6 6 0 0 0 12 0V3a1 1 0 0 0-1-1H7a1 1 0 0 0-1 1zM6 9H4.5a1 1 0 0 1 0-5H6",
  tick: "M4 12l5 5 11-11",
  unknown: "M5 12H19",
  skipped: "M4 5l7 7-7 7m9-14 7 7-7 7",
  locked: "M7 10V8a5 5 0 0 1 10 0v2M5 10h14v11H5Z",
  due: "M12 5v7l5 3",
  changed: "M5 10a7.2 7.2 0 0 1 13-3l2 3m0-6v6h-6M19 14a7.2 7.2 0 0 1-13 3l-2-3m0 6v-6h6",
} as const;
const glyphPaths = new Map<string, Path2D>();
function glyph(name: keyof typeof GLYPHS) {
  let path = glyphPaths.get(name);
  if (!path) {
    path = new Path2D(GLYPHS[name]);
    glyphPaths.set(name, path);
  }
  return path;
}

export type LearnLessonAlert = "repair" | "mistakes" | "due" | "changed";
export type LearnLessonState = LearnMapResultMark | "locked" | "planned" | "skipped";

export interface LearnLessonDot {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly tone: string;
  readonly land: string;
  readonly kind: "article" | "quiz" | "hands-on" | "capstone";
  readonly state: LearnLessonState;
  readonly alert?: LearnLessonAlert | undefined;
  readonly mistakes?: number | undefined;
  readonly next?: boolean | undefined;
  readonly selected?: boolean | undefined;
  /** For the share picture: nothing but the shape, a tick and a half. */
  readonly picture?: boolean | undefined;
  /** The page draws the lesson's own icon over the face. */
  readonly bare?: boolean | undefined;
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const MARK_COLORS = {
  tick: ["#FFF3DC", "#392919"],
  repair: ["#FFAA75", "#B74113"],
  mistakes: ["#FF888A", "#B12A39"],
  due: ["#FBD16F", "#895300"],
  changed: ["#A8E1FD", "#205D91"],
} as const;

function drawGlyph(
  ctx: Context,
  name: keyof typeof GLYPHS,
  x: number,
  y: number,
  size: number,
  color: string,
  width: number,
) {
  const scale = size / 24;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(scale, scale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.lineWidth = width / scale;
  ctx.strokeStyle = color;
  ctx.stroke(glyph(name));
  ctx.restore();
}

/** Every mark has its own shape, so it reads without its color and from far away. */
function paintMark(
  ctx: Context,
  mark: LearnLessonAlert | "tick",
  x: number,
  y: number,
  size: number,
  land: string,
  palette: LearnIslandPalette,
  pixel: number,
  mistakes = 0,
) {
  const { dark } = palette;
  const small = size < 5 * pixel;
  const onMark = dark ? "#271910" : "#ffffff";
  ctx.save();
  ctx.translate(x, y);
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (mark === "repair") {
    ctx.moveTo(0, -1.16 * size);
    ctx.lineTo(1.18 * size, 0.92 * size);
    ctx.lineTo(-1.18 * size, 0.92 * size);
    ctx.closePath();
  } else if (mark === "changed") {
    ctx.rotate(Math.PI / 4);
    ctx.roundRect(-0.85 * size, -0.85 * size, 1.7 * size, 1.7 * size, 0.28 * size);
    ctx.rotate(-Math.PI / 4);
  } else if (mark === "mistakes") ctx.roundRect(-size, -size, 2 * size, 2 * size, 0.38 * size);
  else ctx.arc(0, 0, size, 0, Math.PI * 2);
  ctx.lineWidth = (small ? 2 : 2.8) * pixel;
  ctx.strokeStyle = land;
  ctx.stroke();
  ctx.fillStyle = MARK_COLORS[mark][dark ? 0 : 1];
  ctx.fill();
  if (mark === "repair") {
    ctx.fillStyle = onMark;
    ctx.fillRect(-0.11 * size, -0.46 * size, 0.22 * size, 0.75 * size);
    ctx.fillRect(-0.11 * size, 0.46 * size, 0.22 * size, 0.22 * size);
  } else if (mark === "mistakes") {
    if (!small) {
      const count = String(Math.min(99, mistakes));
      ctx.font = `700 ${size * (count.length > 1 ? 1.2 : 1.5)}px ${palette.font}`;
      ctx.fillStyle = onMark;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(count, 0, 0.08 * size);
    }
  } else if (mark !== "changed" || !small) {
    drawGlyph(
      ctx,
      mark,
      0,
      0,
      size * (mark === "changed" ? 1.55 : 1.6),
      onMark,
      Math.max(pixel, size * 0.21),
    );
  }
  ctx.restore();
}

/** One lesson. `pixel` is the size of one screen pixel in the context's units. */
export function paintLearnLesson(
  ctx: Context,
  dot: LearnLessonDot,
  palette: LearnIslandPalette,
  pixel: number,
  shapes: boolean,
) {
  const { x, y, radius, land, kind, state, alert, tone, picture = false } = dot;
  const { dark, primary, ink, paper } = palette;
  const next = dot.next === true;
  const passed = state === "alone";
  const helped = state === "helped";
  const closed =
    state === "unknown" || state === "skipped" || state === "locked" || state === "planned";
  const solid = passed || (!helped && (picture || (next && !closed)));
  const outline = (size: number, shift = 0) => {
    ctx.beginPath();
    if (!shapes) ctx.arc(x, y + shift, size, 0, Math.PI * 2);
    else if (kind === "article") {
      const half = size * 0.97;
      ctx.roundRect(x - half, y + shift - half, half * 2, half * 2, size * 0.37);
    } else {
      for (let side = 0; side < 6; side += 1) {
        const angle = (Math.PI / 3) * side - Math.PI / 2;
        ctx.lineTo(x + Math.cos(angle) * size * 1.1, y + shift + Math.sin(angle) * size * 1.1);
      }
      ctx.closePath();
    }
  };
  const face = (color: string) => {
    const shade = ctx.createLinearGradient(x, y - radius, x, y + radius);
    shade.addColorStop(0, mixColor(color, "#fff6e4", dark ? 0.2 : 0.22));
    shade.addColorStop(1, mixColor(color, "#1a120c", dark ? 0.1 : 0.06));
    return shade;
  };

  ctx.save();
  ctx.lineCap = "butt";
  ctx.lineJoin = "round";
  if (next) {
    const glow = ctx.createRadialGradient(x, y, radius, x, y, radius + 15 * pixel);
    glow.addColorStop(0, withAlpha(primary, 0.36));
    glow.addColorStop(1, withAlpha(primary, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, radius + 15 * pixel, 0, Math.PI * 2);
    ctx.fill();
  }
  if (radius > 3.4 * pixel) {
    outline(radius + 0.5 * pixel, Math.min(3 * pixel, radius * 0.16));
    ctx.fillStyle = dark ? "rgba(0,0,0,.34)" : "rgba(70,45,15,.22)";
    ctx.fill();
  }
  outline(radius + 1.1 * pixel);
  ctx.fillStyle = mixColor(land, dark ? "#000000" : "#ffffff", dark ? 0.4 : 0.66);
  ctx.fill();

  const pale = mixColor(land, tone, shapes ? (dark ? 0.3 : 0.26) : dark ? 0.56 : 0.55);
  outline(radius);
  // A half needs a clear upper half from far away, where the lower one is only a few pixels.
  ctx.fillStyle = solid
    ? face(tone)
    : closed || (helped && !shapes)
      ? paper
      : shapes
        ? pale
        : face(pale);
  ctx.fill();
  if (helped) {
    ctx.save();
    outline(radius);
    ctx.clip();
    ctx.fillStyle = face(tone);
    ctx.fillRect(x - radius * 1.3, y, radius * 2.6, radius * 1.3);
    ctx.restore();
  }
  if (!solid) {
    outline(radius - 0.45 * pixel);
    ctx.strokeStyle = state === "unknown" ? ink : mixColor(tone, ink, 0.12);
    ctx.lineWidth = 1.3 * pixel;
    if (state === "planned") {
      ctx.setLineDash(shapes ? [4 * pixel, 3 * pixel] : [2.5 * pixel, 2.2 * pixel]);
    }
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (state === "locked" && !shapes) {
    ctx.save();
    outline(radius - 0.5 * pixel);
    ctx.clip();
    ctx.strokeStyle = mixColor(tone, ink, 0.28);
    ctx.lineWidth = 1.55 * pixel;
    for (let shift = -2 * radius; shift < 2 * radius; shift += 3.6 * pixel) {
      ctx.beginPath();
      ctx.moveTo(x + shift - radius, y + radius);
      ctx.lineTo(x + shift + radius, y - radius);
      ctx.stroke();
    }
    ctx.restore();
  }
  if (kind === "capstone") {
    outline(radius + 3 * pixel);
    ctx.strokeStyle = withAlpha(tone, 0.88);
    ctx.lineWidth = 1.2 * pixel;
    ctx.stroke();
  }

  const onTone = dark ? "#251B13" : "#ffffff";
  if (state === "unknown" || state === "skipped" || (state === "locked" && shapes)) {
    const size = radius * (shapes ? 1.25 : 1.65);
    drawGlyph(ctx, state, x, y, size, ink, Math.max(1.4 * pixel, radius * 0.105));
  } else if (shapes && !dot.bare && radius >= 7 * pixel) {
    const size = radius * (kind === "quiz" ? 1.52 : 1.03);
    const color = solid ? onTone : helped ? ink : mixColor(tone, ink, 0.4);
    drawGlyph(ctx, kind, x, y, size, color, Math.max(1.4 * pixel, size * 0.08));
  }
  if (next) {
    outline(radius + (shapes ? 3.6 : 2.7) * pixel);
    ctx.strokeStyle = primary;
    ctx.lineWidth = 2.5 * pixel;
    ctx.stroke();
  }
  if (dot.selected) {
    outline(radius + (next ? (shapes ? 8.5 : 6.8) : shapes ? 5 : 3.4) * pixel);
    ctx.strokeStyle = land;
    ctx.lineWidth = 4.2 * pixel;
    ctx.stroke();
    ctx.strokeStyle = ink;
    ctx.lineWidth = 2.1 * pixel;
    ctx.stroke();
  }
  if (passed) {
    if (shapes) {
      const size = Math.min(9 * pixel, Math.max(6 * pixel, radius * 0.42));
      paintMark(ctx, "tick", x + radius * 0.9, y - radius * 0.88, size, land, palette, pixel);
    } else {
      const width = Math.max(1.35 * pixel, radius * 0.21);
      drawGlyph(ctx, "tick", x, y, 1.43 * radius, onTone, width);
    }
  }
  if (alert) {
    const size = shapes
      ? Math.max(5.5 * pixel, Math.min(8 * pixel, radius * 0.43))
      : Math.min(4 * pixel, Math.max(3 * pixel, radius * 0.46));
    const away = shapes ? Math.max(radius * 0.91, size * 1.45) : radius * 0.96;
    paintMark(ctx, alert, x + away, y + away, size, land, palette, pixel, dot.mistakes);
  }
  ctx.restore();
}

/** Everything that asks for attention, the most urgent first: the map has room for one. */
export function learnLessonAlerts(
  data: Pick<SkillTokenNodeData, "entry" | "due" | "courseSourceId">,
): ReadonlyArray<LearnLessonAlert> {
  const { node } = data.entry;
  if (data.courseSourceId) return [];
  const alerts: LearnLessonAlert[] = [];
  if (node.readiness === "needs-repair") alerts.push("repair");
  if (node.mistakeCount) alerts.push("mistakes");
  if (data.due) alerts.push("due");
  if (node.checkChangedSincePass) alerts.push("changed");
  return alerts;
}

export function learnLessonState(
  data: Pick<SkillTokenNodeData, "entry" | "skipped" | "resultMark">,
): LearnLessonState {
  const { node, done } = data.entry;
  if (node.readiness === "planned") return "planned";
  if (data.skipped) return "skipped";
  const mark = learnMapResultMark(node, done, data.resultMark);
  if (mark !== "none") return mark;
  // A lesson the learner tested out of is finished without a result of its own.
  return done ? "alone" : node.status === "locked" ? "locked" : "none";
}

export function learnLessonDot(
  data: SkillTokenNodeData,
  palette: LearnIslandPalette,
  land: string,
  x: number,
  y: number,
  radius: number,
): LearnLessonDot {
  const { entry } = data;
  return {
    x,
    y,
    radius,
    land,
    tone: learnLessonTone(data, palette),
    kind: entry.role === "capstone" ? "capstone" : resolveLearnNodeKind(entry.node),
    state: learnLessonState(data),
    alert: learnLessonAlerts(data)[0],
    mistakes: entry.node.mistakeCount,
    next: data.upNext,
    selected: data.selected,
  };
}

export function learnLessonTone(
  data: Pick<SkillTokenNodeData, "cluster" | "entry" | "passedEarly">,
  palette: LearnIslandPalette,
) {
  const kind = resolveLearnNodeKind(data.entry.node);
  return palette.tones[
    data.passedEarly
      ? "amber"
      : (data.cluster?.color ??
        (data.entry.role === "capstone"
          ? "emerald"
          : kind === "quiz"
            ? "violet"
            : kind === "hands-on"
              ? "amber"
              : "blue"))
  ];
}

export interface LearnIslandName {
  readonly id: string;
  readonly title: string;
  readonly detail: string | null;
  readonly own: boolean;
  readonly coast: LearnIslandCoast;
}

export interface PlacedIslandName {
  readonly id: string;
  /** Middle of the title in screen pixels at the zoom it was placed for, from the map's origin. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly box: LearnTerrainBox;
}

const LEARN_ISLAND_NAME_MAX_WIDTH = 300;
const pen = () => new OffscreenCanvas(1, 1).getContext("2d")!;
let sharedPen: OffscreenCanvasRenderingContext2D | null = null;
function measureLearnText(text: string, font: string): number {
  sharedPen ??= pen();
  sharedPen.font = font;
  return sharedPen.measureText(text).width;
}

/**
 * A name sits above the middle of its island and moves aside for a neighbour. One that would
 * still cover a neighbour goes below its island, and is left out when no place is free.
 */
export function placeLearnIslandNames(
  islands: ReadonlyArray<LearnIslandName>,
  unit: number,
  font: string,
  options: {
    readonly pixel?: number;
    readonly sizes?: readonly [own: number, other: number];
    readonly lift?: number;
    readonly limits?: readonly [left: number, right: number];
    /** Room beside the title for its menu. */
    readonly beside?: number;
  } = {},
): PlacedIslandName[] {
  const { pixel = 1, sizes = [16, 13.5], lift = 12, limits, beside = 0 } = options;
  const placed: PlacedIslandName[] = [];
  const rims = islands.map(({ coast }) => coast.rim.map(([x, y]) => [x * unit, y * unit] as const));
  islands.forEach((island, index) => {
    const size = sizes[island.own ? 0 : 1] * pixel;
    const title = measureLearnText(island.title, `${island.own ? 650 : 560} ${size}px ${font}`);
    const detail = island.detail
      ? measureLearnText(island.detail, `400 ${12 * pixel}px ${font}`)
      : 0;
    const width = Math.min(
      LEARN_ISLAND_NAME_MAX_WIDTH * pixel,
      Math.max(title + (island.own ? 0 : beside * 2), detail),
    );
    const rim = rims[index]!;
    const [left, top, right, bottom] = island.coast.box.map((value) => value * unit) as [
      number,
      number,
      number,
      number,
    ];
    const middle = (left + right) / 2;
    const under = island.detail ? 16 * pixel : 0;
    const keep = (x: number) =>
      limits
        ? Math.max(
            limits[0] + width / 2 + 8 * pixel,
            Math.min(limits[1] - width / 2 - 8 * pixel, x),
          )
        : x;
    const attempt = (above: boolean) => {
      let edge = above ? bottom : top;
      for (const [x, y] of rim) {
        if (Math.abs(x - middle) >= width / 2 + 6 * pixel) continue;
        edge = above ? Math.min(edge, y) : Math.max(edge, y);
      }
      const y = above
        ? edge - lift * pixel - under - size * 0.35
        : edge + lift * pixel + size * 0.6;
      const near = rims.flatMap((other, at) =>
        at === index
          ? []
          : other
              .filter((point) => point[1] > y - size * 1.2 && point[1] < y + size + under)
              .map((point) => point[0]),
      );
      const crowded = (x: number) =>
        near.filter((other) => Math.abs(other - x) < width / 2 + 12 * pixel).length;
      let best = { x: keep(middle), count: crowded(keep(middle)) };
      for (let move = 1; move <= 14 && best.count > 0; move += 1) {
        for (const side of [1, -1]) {
          const x = keep(middle + side * move * width * 0.05);
          const count = crowded(x);
          if (count < best.count) best = { x, count };
        }
      }
      const name: PlacedIslandName = {
        id: island.id,
        x: best.x,
        y,
        width,
        box: [
          best.x - width / 2 - 7 * pixel,
          y - size * 0.75,
          best.x + width / 2 + 7 * pixel,
          y + size * 0.6 + under,
        ],
      };
      return { name, crowded: best.count > 0 };
    };
    const free = (name: PlacedIslandName) =>
      !placed.some((other) => boxesTouch(other.box, name.box));
    const above = attempt(true);
    const places = above.crowded || !free(above.name) ? [above, attempt(false)] : [above];
    const open = places.filter(({ name }) => free(name));
    const chosen = open.find(({ crowded }) => !crowded) ?? open[0];
    if (chosen) placed.push(chosen.name);
  });
  return placed;
}

export interface PlacedLessonLabel {
  readonly id: string;
  readonly lines: ReadonlyArray<string>;
  /** Of the whole name: a line of it can read the other way on its own. */
  readonly direction: TextDirection | undefined;
  readonly detail: string | null;
  readonly strong: boolean;
  readonly size: number;
  readonly weight: number;
  /** From the lesson's center to the middle of the label's top edge, in screen pixels. */
  readonly dx: number;
  readonly dy: number;
  readonly width: number;
  readonly height: number;
  readonly leader: boolean;
  readonly fadeFrom: number;
}

export function shortenLearnText(text: string, font: string, max: number): string {
  if (measureLearnText(text, font) <= max) return text;
  const letters = [...text];
  while (letters.length > 1 && measureLearnText(`${letters.join("")}…`, font) > max) letters.pop();
  return `${letters.join("").trimEnd()}…`;
}

function wrapTitle(title: string, font: string, max: number): string[] {
  if (measureLearnText(title, font) <= max) return [title];
  const lines: string[] = [""];
  const parts = title.includes(" ") ? title.split(" ") : [...title];
  const gap = title.includes(" ") ? " " : "";
  for (const part of parts) {
    const line = lines.at(-1)!;
    const next = line ? line + gap + part : part;
    if (!line || measureLearnText(next, font) <= max) lines[lines.length - 1] = next;
    else lines.push(part);
  }
  if (lines.length > 2) lines.splice(1, lines.length, lines.slice(1).join(gap));
  return lines.map((line) => shortenLearnText(line, font, max));
}

/** Boxes that are taken, found by the squares they lie in. */
function takenPlaces() {
  const CELL = 96;
  const cells = new Map<string, { readonly box: LearnTerrainBox; readonly cost: number }[]>();
  const each = (box: LearnTerrainBox, visit: (key: string) => void) => {
    for (let column = Math.floor(box[0] / CELL); column * CELL < box[2]; column += 1)
      for (let row = Math.floor(box[1] / CELL); row * CELL < box[3]; row += 1)
        visit(`${column},${row}`);
  };
  return {
    add(box: LearnTerrainBox, cost: number) {
      const place = { box, cost };
      each(box, (key) => {
        const cell = cells.get(key);
        if (cell) cell.push(place);
        else cells.set(key, [place]);
      });
    },
    cost(box: LearnTerrainBox) {
      const hit = new Set<{ readonly cost: number }>();
      each(box, (key) => {
        for (const place of cells.get(key) ?? []) if (boxesTouch(box, place.box)) hit.add(place);
      });
      let cost = 0;
      for (const place of hit) cost += place.cost;
      return cost;
    },
  };
}

interface WantedLabel {
  readonly data: SkillTokenNodeData;
  readonly text: string;
  readonly detail: string | null;
  readonly size: number;
  readonly weight: number;
  /** Shown even where it covers something. */
  readonly forced: boolean;
  readonly fadeFrom: number;
}

function wantedLabels(
  nodes: ReadonlyArray<SkillTokenNodeData>,
  zoom: number,
  probe: string | null,
): WantedLabel[] {
  const wanted: WantedLabel[] = [];
  const focus = probe === null ? undefined : nodes.find((data) => data.id === probe);
  const chosen = nodes.find((data) => data.selected);
  if (chosen) {
    wanted.push({
      data: chosen,
      text: chosen.entry.node.title,
      detail: chosen.tag ?? null,
      size: 13.5,
      weight: 680,
      forced: true,
      fadeFrom: 0,
    });
  }
  if (focus) {
    const single = focus.labels === "focus";
    for (const data of [focus, ...nodes.filter((other) => other.neighbor && !single)]) {
      if (data === chosen || (data === focus && wanted.some((label) => label.data === focus)))
        continue;
      const main = data === focus;
      wanted.push({
        data,
        text: data.entry.node.title,
        detail: data.courseSourceId !== focus.courseSourceId ? (data.courseTitle ?? null) : null,
        size: main ? 15 : 12,
        weight: main ? 650 : 450,
        forced: main,
        fadeFrom: 0,
      });
    }
    return wanted;
  }

  const chapters = new Set<string>();
  const cue = learnSkillTreeLod(zoom) === "cue";
  const rest: WantedLabel[] = [];
  for (const data of nodes) {
    const { entry, cluster, labels } = data;
    const chapter = `${data.courseSourceId ?? ""}:${cluster?.id ?? ""}`;
    const opens = cluster !== undefined && !chapters.has(chapter);
    if (opens) chapters.add(chapter);
    if (data === chosen || labels === "focus") continue;
    const all = labels === "all";
    const base = {
      data,
      text: entry.node.title,
      detail: data.tag ?? (cue ? (data.analogy ?? null) : null),
      forced: false,
      fadeFrom: 0,
    };
    if (data.tag !== undefined && zoom >= UP_NEXT_ZOOM)
      wanted.push({ ...base, size: 12.5, weight: 600 });
    else if (zoom >= LESSON_NAMES_ZOOM || all) {
      const main = opens || entry.role === "capstone" || entry.node.landmark === true;
      rest.push({
        ...base,
        size: 12.5,
        weight: main ? 600 : 450,
        fadeFrom: main || all ? 0 : LESSON_NAMES_ZOOM,
      });
    } else if (opens && zoom >= CHAPTER_NAMES_ZOOM)
      rest.push({
        ...base,
        text: cluster.title,
        detail: null,
        size: 13,
        weight: 600,
        fadeFrom: CHAPTER_NAMES_ZOOM,
      });
  }
  // The larger names choose first.
  return [...wanted, ...rest.toSorted((a, b) => b.weight - a.weight)];
}

/** Names look for a free place around their lessons; the ones that find none stay away. */
export function placeLearnLessonLabels(
  nodes: ReadonlyArray<SkillTokenNodeData>,
  zoom: number,
  names: ReadonlyArray<LearnTerrainBox>,
  font: string,
  probe: string | null,
  view?: LearnTerrainBox,
): PlacedLessonLabel[] {
  const taken = takenPlaces();
  const centers = new Map<string, { x: number; y: number; r: number }>();
  for (const data of nodes) {
    const { x: left, y: top, size } = data.entry;
    const x = (left + size / 2) * zoom;
    const y = (top + size / 2) * zoom;
    const r = learnLessonRadius(data, zoom);
    centers.set(data.id, { x, y, r });
    const quiet = probe !== null && data.id !== probe && !data.neighbor;
    const mark = learnLessonAlerts(data).length > 0 ? 9 : 3;
    taken.add([x - r - 3, y - r - 3, x + r + 5, y + r + mark], quiet ? 0.25 : 1);
  }
  for (const box of names) taken.add(box, 4);

  const placed: PlacedLessonLabel[] = [];
  for (const wanted of wantedLabels(nodes, zoom, probe)) {
    const { data, text, detail, size, weight, forced, fadeFrom } = wanted;
    const { x, y, r } = centers.get(data.id)!;
    const lines = wrapTitle(text, `${weight} ${size}px ${font}`, probe === null ? 170 : 220);
    const width = Math.max(
      ...lines.map((line) => measureLearnText(line, `${weight} ${size}px ${font}`)),
      detail ? Math.min(200, measureLearnText(detail, `400 ${size * 0.86}px ${font}`)) : 0,
    );
    const height = size * (1.2 * lines.length + (detail ? 1.1 : 0));
    const away =
      r +
      (data.selected
        ? 14
        : learnLessonAlerts(data).length > 0
          ? 12
          : data.upNext || data.id === probe
            ? 10
            : 7);
    const boxAt = ([left, top]: readonly [number, number]): LearnTerrainBox => [
      left,
      top,
      left + width,
      top + height,
    ];
    const costAt = (spot: readonly [number, number]) => {
      const box = boxAt(spot);
      const outside =
        view && (box[0] < view[0] || box[1] < view[1] || box[2] > view[2] || box[3] > view[3]);
      return taken.cost(box) + (outside ? 6 : 0);
    };
    const ring = (extra: number) =>
      [
        [x - width / 2, y + away + extra],
        [x - width / 2, y - away - height - extra],
        [x + away + extra, y - height / 2],
        [x - away - width - extra, y - height / 2],
      ] as const;
    const spots = [
      ...ring(0),
      [x + away * 0.8, y + away * 0.6],
      [x - away * 0.8 - width, y + away * 0.6],
      [x + away * 0.8, y - away * 0.6 - height],
      [x - away * 0.8 - width, y - away * 0.6 - height],
      ...ring(22),
      ...ring(44),
    ] as const;
    let best: { spot: readonly [number, number]; index: number; cost: number } = {
      spot: spots[0],
      index: 0,
      cost: Infinity,
    };
    spots.forEach((spot, index) => {
      const base = index < 8 ? index * 0.01 : index < 12 ? 0.55 : 1.3;
      if (base >= best.cost) return;
      const cost = base + costAt(spot);
      if (cost < best.cost) best = { spot, index, cost };
    });
    if (best.cost >= 1 && data.labels === "all" && probe === null) {
      // Every name was asked for, so this one may go further away and point back.
      search: for (let row = 0; row < 36; row += 1)
        for (const side of [1, -1])
          for (const column of [0, -1, 1, -2, 2]) {
            const shift = away + row * (height + 4);
            const spot = [
              x - width / 2 + column * (width + 6),
              side > 0 ? y + shift : y - shift - height,
            ] as const;
            if (costAt(spot) > 0) continue;
            best = { spot, index: 9, cost: 0 };
            break search;
          }
    } else if (!forced && best.cost >= 1) continue;
    const [left, top] = best.spot;
    taken.add([left - 5, top - 2, left + width + 5, top + height + 2], 4);
    placed.push({
      id: data.id,
      lines,
      direction: textDirection(text),
      detail,
      strong: data.tag !== undefined && detail === data.tag,
      size,
      weight,
      dx: left + width / 2 - x,
      dy: top - y,
      width,
      height,
      leader: best.index > 7,
      fadeFrom,
    });
  }
  return placed;
}

export interface LearnGraphLink {
  readonly fromKey: string;
  readonly toKey: string;
  readonly line: LearnTerrainLine;
}

export interface ShownLessonLabel extends PlacedLessonLabel {
  /** Middle of the top edge on screen, after a name is kept inside the map. */
  readonly x: number;
  readonly y: number;
}

const WORDS_KEPT = 800;
const words = new Map<string, OffscreenCanvas>();

/** Forgets the drawn names, for when the app's font arrives after the first of them. */
export const forgetLearnWords = () => words.clear();

/** Drawing letters with a halo is the slowest part of a frame, so each line is drawn once. */
function drawnWord(
  text: string,
  font: string,
  color: string,
  halo: string,
  ratio: number,
  direction: TextDirection,
) {
  const key = [text, font, color, halo, ratio, direction].join("\n");
  const kept = words.get(key);
  if (kept) return kept;
  let word = new OffscreenCanvas(1, 1);
  let ctx = word.getContext("2d");
  if (!ctx) return null;
  ctx.font = font;
  const box = ctx.measureText(text);
  const tall = box.fontBoundingBoxAscent + box.fontBoundingBoxDescent;
  word = new OffscreenCanvas(Math.ceil((box.width + 8) * ratio), Math.ceil((tall + 8) * ratio));
  ctx = word.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(ratio, 0, 0, ratio, word.width / 2, word.height / 2);
  ctx.font = font;
  ctx.direction = direction;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 4;
  ctx.strokeStyle = halo;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  if (words.size >= WORDS_KEPT) words.clear();
  words.set(key, word);
  return word;
}

/** Paints lessons over the finished landscape and returns the names that ended up on screen. */
export function paintLearnLessons(
  ctx: CanvasRenderingContext2D,
  scene: {
    readonly view: { readonly x: number; readonly y: number; readonly zoom: number };
    readonly size: { readonly width: number; readonly height: number };
    /** Room on the right that the details card covers. */
    readonly insetRight: number;
    readonly ratio: number;
    readonly nodes: ReadonlyArray<SkillTokenNodeData>;
    readonly links: ReadonlyArray<LearnGraphLink>;
    readonly labels: ReadonlyArray<PlacedLessonLabel>;
    readonly gaps: ReadonlyArray<LearnTerrainBox>;
    readonly probe: string | null;
    readonly unit: number;
    readonly tints: ReadonlyMap<string, number>;
    readonly palette: LearnIslandPalette;
  },
): ShownLessonLabel[] {
  const { view, size, ratio, nodes, links, labels, gaps, probe, unit, tints, palette } = scene;
  const { zoom } = view;
  const { dark, ink, primary } = palette;
  const shapes = zoom >= SHAPES_ZOOM;
  const { ground } = palette.terrain;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.lineCap = "round";
  const lesson = (data: SkillTokenNodeData, selected = data.selected) => {
    const { entry } = data;
    const x = (entry.x + entry.size / 2) * zoom + view.x;
    const y = (entry.y + entry.size / 2) * zoom + view.y;
    const radius = learnLessonRadius(data, zoom);
    const edge = radius + 16;
    if (x < -edge || y < -edge || x > size.width + edge || y > size.height + edge) return;
    const land = learnLandColor(palette, tints.get(data.courseSourceId ?? "") ?? 0);
    ctx.globalAlpha = data.dimmed && !selected && !(probe && data.neighbor) ? 0.35 : 1;
    const dot = learnLessonDot(data, palette, land, x, y, radius);
    paintLearnLesson(ctx, { ...dot, selected }, palette, 1, shapes);
  };
  const strong = (key: string) => {
    ctx.save();
    if (gaps.length > 0) {
      const path = new Path2D();
      path.rect(0, 0, size.width, size.height);
      for (const [left, top, right, bottom] of gaps)
        path.rect(left, top, right - left, bottom - top);
      ctx.clip(path, "evenodd");
    }
    ctx.translate(view.x, view.y);
    for (const { fromKey, toKey, line } of links) {
      if (fromKey !== key && toKey !== key) continue;
      const course = line.kind === "course";
      ctx.setLineDash(course ? [6, 4] : line.kind === "typed" ? [1.5, 4.5] : []);
      ctx.strokeStyle = course ? primary : ink;
      ctx.lineWidth = course ? 2.1 : 1.8;
      traceTerrainLine(ctx, line, unit * zoom);
      ctx.stroke();
    }
    ctx.restore();
    ctx.setLineDash([]);
  };
  const chosen = nodes.find((data) => data.selected);
  if (probe === null) {
    if (chosen) strong(chosen.id);
    for (const data of nodes) if (data !== chosen) lesson(data);
  } else {
    // Everything that is not linked steps back behind a veil.
    for (const data of nodes) if (data.id !== probe && !data.neighbor) lesson(data);
    ctx.globalAlpha = 1;
    ctx.fillStyle = dark ? withAlpha("#1B1613", 0.6) : withAlpha(palette.paper, 0.66);
    ctx.fillRect(0, 0, size.width, size.height);
    strong(probe);
    for (const data of nodes) if (data.neighbor && data !== chosen) lesson(data);
    const pointed = nodes.find((data) => data.id === probe);
    if (pointed && pointed !== chosen) lesson(pointed, true);
  }
  if (chosen) lesson(chosen);

  const byId = new Map(nodes.map((data) => [data.id, data]));
  const halo = withAlpha(ground, 0.85);
  const say = (
    text: string,
    x: number,
    y: number,
    font: string,
    color: string,
    direction: TextDirection = "ltr",
  ) => {
    const word = drawnWord(text, font, color, halo, ratio, direction);
    if (!word) return;
    // On whole pixels, or the letters blur.
    const left = Math.round(x * ratio - word.width / 2) / ratio;
    const top = Math.round(y * ratio - word.height / 2) / ratio;
    ctx.drawImage(word, left, top, word.width / ratio, word.height / ratio);
  };
  const shown: ShownLessonLabel[] = [];
  const right = size.width - scene.insetRight;
  for (const label of labels) {
    const data = byId.get(label.id);
    if (!data) continue;
    const { entry } = data;
    const centerX = (entry.x + entry.size / 2) * zoom + view.x;
    const centerY = (entry.y + entry.size / 2) * zoom + view.y;
    const radius = learnLessonRadius(data, zoom);
    let x = centerX + label.dx;
    let y = centerY + label.dy;
    const onMap = centerX >= 0 && centerX <= right && centerY >= 0 && centerY <= size.height;
    if (data.selected && onMap) {
      // The chosen lesson's name stays readable at the edge of the map.
      const half = label.width / 2 + 5;
      x = Math.max(half, Math.min(right - half, x));
      if (y < 4 || y + label.height > size.height - 4)
        y =
          centerY < size.height / 2
            ? Math.max(4, centerY + radius + 14)
            : centerY - radius - label.height - 14;
    } else if (
      x - label.width / 2 < 2 ||
      x + label.width / 2 > size.width - 2 ||
      y < 0 ||
      y + label.height > size.height
    )
      continue;
    const fade = label.fadeFrom
      ? Math.max(0, Math.min(1, (zoom / label.fadeFrom - 1) / 0.17 + 0.12))
      : 1;
    if (fade === 0) continue;
    shown.push({ ...label, x, y });
    ctx.globalAlpha = fade * (data.dimmed && probe === null ? 0.35 : 1);
    if (label.leader) {
      const toX = Math.max(x - label.width / 2, Math.min(x + label.width / 2, centerX));
      const toY = Math.max(y, Math.min(y + label.height, centerY));
      const length = Math.hypot(toX - centerX, toY - centerY) || 1;
      const start = (radius + 5) / length;
      ctx.beginPath();
      ctx.moveTo(centerX + (toX - centerX) * start, centerY + (toY - centerY) * start);
      ctx.lineTo(toX, toY);
      ctx.strokeStyle = withAlpha(ink, 0.6);
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    label.lines.forEach((line, index) =>
      say(
        line,
        x,
        y + label.size * (0.6 + index * 1.2),
        `${label.weight} ${label.size}px ${palette.font}`,
        ink,
        label.direction,
      ),
    );
    if (label.detail)
      say(
        label.detail,
        x,
        y + label.size * (1.2 * label.lines.length + 0.55),
        `400 ${label.size * 0.86}px ${palette.font}`,
        label.strong ? primary : palette.muted,
        textDirection(label.detail),
      );
  }
  ctx.globalAlpha = 1;
  return shown;
}
