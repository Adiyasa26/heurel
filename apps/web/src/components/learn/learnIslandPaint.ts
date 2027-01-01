import type { LearnLand } from "@heurel/contracts/learn";

import {
  COAST_LEVELS,
  mixColor,
  paperGrain,
  smoothPath,
  surveyIsland,
  type LearnTerrainIsland,
  traceLevel,
  withAlpha,
} from "./learnMapTerrain";

/**
 * One course as one finished picture, for the map of all courses and for lists. Pure drawing for
 * any 2D context, so that a worker can do it.
 */
export interface LearnIslandSketch {
  /** `plain` has no lessons to show: nobody has read the course yet. */
  readonly kind: "course" | "draft" | "plain";
  readonly color: number;
  /** For each lesson x, then y, in hundredths of a map unit. */
  readonly places: ReadonlyArray<number>;
  readonly main: ReadonlyArray<number>;
  readonly links: ReadonlyArray<number>;
  readonly chapterOf: ReadonlyArray<number>;
  readonly done: ReadonlyArray<number>;
  readonly next?: number | undefined;
  /** Of a draft, how many lessons the tutor has written. */
  readonly written: number;
}

export interface LearnIslandInks {
  readonly dark: boolean;
  readonly paper: string;
  readonly ink: string;
  readonly muted: string;
  readonly primary: string;
}

/** Where a picture is around the island's place, in map pixels at 100% zoom. */
export interface LearnIslandFrame {
  readonly width: number;
  readonly height: number;
  /** Map pixels for one map unit, and the picture's middle in map units. */
  readonly unit: number;
  readonly x: number;
  readonly y: number;
}

type LandCourse = LearnLand["courses"][number];
type LandDraft = LearnLand["drafts"][number];

const PLAIN = { places: [], main: [], links: [], chapterOf: [], done: [], written: 0 };

/** Only what is drawn: the sketch names its picture, and a new review date needs no new one. */
const drawnOf = ({
  chapterOf,
  links,
  main,
  places,
  written,
}: NonNullable<LandDraft["island"]>) => ({ chapterOf, links, main, places, written });

export const learnCourseSketch = ({ color, island }: LandCourse): LearnIslandSketch =>
  island === undefined || island.places.length === 0
    ? plainLearnSketch(color)
    : { kind: "course", color, done: island.done, next: island.next, ...drawnOf(island) };

export const learnDraftSketch = ({
  color,
  island,
}: Pick<LandDraft, "color" | "island">): LearnIslandSketch =>
  island === undefined || island.places.length === 0
    ? { ...plainLearnSketch(color), kind: "draft" }
    : { kind: "draft", color, done: [], ...drawnOf(island) };

/** A simple round island. Its turn is all that tells two of them apart. */
export function plainLearnSketch(turn: number): LearnIslandSketch {
  const places = [0.2, 1.3, 2.7, 3.8, 5].flatMap((angle, index) => {
    const reach = [118, 96, 124, 100, 112][index]!;
    return [Math.cos(angle + turn) * reach, Math.sin(angle + turn) * reach];
  });
  return { ...PLAIN, kind: "plain", color: turn, places: [0, 0, ...places] };
}

const pointsOf = ({ places }: LearnIslandSketch) =>
  Array.from(
    { length: places.length >> 1 },
    (_, index) => [places[index * 2]! / 100, places[index * 2 + 1]! / 100] as const,
  );

/** From a lesson's middle to the end of the shore. */
const SHORE = 1.17;
/** Share of the size that the land fills; the rest is for shadows. */
const FILL = 0.88;
const PAD = 0.06;

/** From the lessons alone, so that names can be placed before the picture is there. */
export function frameLearnIsland(sketch: LearnIslandSketch, size: number): LearnIslandFrame {
  const points = pointsOf(sketch);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const left = Math.min(...xs) - SHORE;
  const right = Math.max(...xs) + SHORE;
  const top = Math.min(...ys) - SHORE;
  const bottom = Math.max(...ys) + SHORE;
  const unit = (size * FILL) / Math.max(right - left, bottom - top);
  return {
    width: Math.ceil((right - left) * unit + size * PAD * 2),
    height: Math.ceil((bottom - top) * unit + size * PAD * 2),
    unit,
    x: (left + right) / 2,
    y: (top + bottom) / 2,
  };
}

const HILL_LEVELS = [0.09, 0.19, 0.36, 0.6, 0.84, 1.06, 1.4] as const;
const LANDS = {
  dark: ["#ca8737", "#5889b1", "#b87599", "#68986a"],
  light: ["#dea049", "#6da2c7", "#bf83a0", "#81b778"],
} as const;
const MARKS = {
  dark: ["#f4c261", "#8cbde7", "#d4a2c1", "#a0ce92"],
  light: ["#a4620e", "#396d99", "#98537a", "#447740"],
} as const;

/** The course's color where it stands alone, such as a dot on the overview. */
export const learnIslandMark = (color: number, dark: boolean): string =>
  MARKS[dark ? "dark" : "light"][color % 4]!;

const softMin = (a: number, b: number, reach: number) =>
  Math.min(a, b) - Math.max(0, reach - Math.abs(a - b)) ** 2 / (4 * reach);

/** One link holds a chapter to its island; the others would fill the bays between chapters. */
function shapingLinks({ chapterOf, links }: LearnIslandSketch) {
  const joined = new Set<number>();
  const shaping: (readonly [number, number])[] = [];
  for (let index = 0; index < links.length; index += 2) {
    const from = links[index]!;
    const to = links[index + 1]!;
    const chapter = chapterOf[to]!;
    if (chapterOf[from] !== chapter) {
      if (joined.has(chapter)) continue;
      joined.add(chapter);
    }
    shaping.push([from, to]);
  }
  return shaping;
}

/** Land around `raised` lessons, with a margin of bare paper around all others. */
function traceHills(
  { add, coast }: ReturnType<typeof surveyIsland>,
  points: ReadonlyArray<readonly [number, number]>,
  raised: ReadonlySet<number>,
) {
  const hills = new Float32Array(coast.values.length);
  const bare = new Float32Array(hills.length);
  points.forEach((point, index) => {
    if (raised.has(index)) add(hills, point, 2.4, (d) => Math.exp(-d / 0.61));
    else add(bare, point, 2, (d) => Math.exp(-d / 0.3));
  });
  for (let index = 0; index < hills.length; index += 1) {
    const peak = softMin(hills[index]! - bare[index]! * 0.79, (0.44 - bare[index]!) * 4, 0.64);
    hills[index] = -softMin(peak, (0.92 - coast.values[index]!) * 2.15, 0.52);
  }
  return HILL_LEVELS.map((level) =>
    smoothPath(traceLevel({ ...coast, values: hills }, -level, 0.7), 2),
  );
}

/** What the tutor has written rises out of the dotted outline. */
function traceWritten(
  { add, coast }: ReturnType<typeof surveyIsland>,
  points: ReadonlyArray<readonly [number, number]>,
  written: number,
) {
  const values = new Float32Array(coast.values.length);
  for (const point of points.slice(0, written)) add(values, point, 1.6, (d) => Math.exp(-d / 0.73));
  for (let index = 0; index < values.length; index += 1) values[index] = -values[index]!;
  return [0.14, 0.39, 0.64].map((level) =>
    smoothPath(traceLevel({ ...coast, values }, -level, 1), 2),
  );
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** `density` is how many canvas pixels one map pixel has. */
export function paintLearnIsland(
  ctx: Context,
  sketch: LearnIslandSketch,
  inks: LearnIslandInks,
  size: number,
  density: number,
) {
  const frame = frameLearnIsland(sketch, size);
  const { dark } = inks;
  const points = pointsOf(sketch);
  const isDraft = sketch.kind === "draft";
  const island: LearnTerrainIsland = {
    id: "",
    closed: false,
    tint: 0,
    lessons: points.map(([x, y]) => [x, y, false]),
    links: shapingLinks(sketch),
  };
  const survey = surveyIsland(island);
  const coast = COAST_LEVELS.map((level) => smoothPath(traceLevel(survey.coast, level, 2), 2));
  const unit = frame.unit * density;
  /** One map pixel of a small island is less than one of a large one. */
  const pixel = density * Math.min(1.14, size / 230);
  const done = new Set(isDraft ? [] : sketch.done);
  const isWhole = done.size > 0 && done.size === points.length;
  const ink = dark ? "#ead5b0" : "#785733";
  const hue = LANDS[dark ? "dark" : "light"][sketch.color % 4]!;
  const base = mixColor(inks.paper, dark ? "#816c55" : "#f3e0bf", 0.5);
  const sand = mixColor(inks.paper, dark ? "#534437" : "#cbb089", 0.5);

  ctx.setTransform(
    unit,
    0,
    0,
    unit,
    (frame.width * density) / 2 - frame.x * unit,
    (frame.height * density) / 2 - frame.y * unit,
  );
  const sheet = (path: Path2D, color: string, height: number, edge: string) => {
    ctx.save();
    ctx.shadowColor = dark ? "#0f0906a6" : "#48281163";
    ctx.shadowOffsetX = height * pixel * 0.7;
    ctx.shadowOffsetY = height * pixel * 2.05;
    ctx.shadowBlur = height * pixel * 1.9;
    ctx.fillStyle = color;
    ctx.fill(path, "evenodd");
    ctx.restore();
    ctx.strokeStyle = edge;
    ctx.lineWidth = (0.94 * pixel) / unit;
    ctx.stroke(path);
  };

  if (isDraft) {
    ctx.save();
    ctx.lineCap = "round";
    coast.forEach((path, index) => {
      ctx.fillStyle = withAlpha(ink, 0.031);
      ctx.fill(path, "evenodd");
      ctx.strokeStyle = withAlpha(ink, index === 0 ? 0.84 : 0.18);
      ctx.lineWidth = ((index === 0 ? 2.35 : 1) * pixel) / unit;
      ctx.setLineDash(index === 0 ? [(0.38 * pixel) / unit, (5.75 * pixel) / unit] : []);
      ctx.stroke(path);
    });
    ctx.restore();
  } else {
    const shore = isWhole ? hue : base;
    sheet(coast[0]!, mixColor(sand, shore, 0.28), 2.6, withAlpha(ink, done.size ? 0.24 : 0.65));
    sheet(coast[1]!, mixColor(sand, shore, 0.5), 1.27, withAlpha(ink, 0.23));
    sheet(coast[2]!, isWhole ? mixColor(base, hue, 0.59) : base, 1.14, withAlpha(ink, 0.25));
    if (done.size > 0) {
      traceHills(survey, points, done).forEach((path, index) => {
        const amount = (isWhole ? 0.49 : 0.23) + (isWhole ? 0.044 : 0.075) * index;
        sheet(
          path,
          mixColor(base, hue, amount),
          index === 0 ? 0.32 : 0.76,
          withAlpha(index < 2 ? hue : ink, index === 0 ? 0.12 : 0.21),
        );
      });
    }
  }
  const shown = isDraft ? Math.min(sketch.written, points.length) : points.length;
  ctx.save();
  ctx.clip(coast[0]!);
  if (isDraft && shown > 0) {
    traceWritten(survey, points, shown).forEach((path, index) => {
      sheet(
        path,
        mixColor(sand, dark ? "#745f46" : "#f9edcd", 0.28 + index * 0.31),
        index === 0 ? 2.5 : 1.3,
        withAlpha(ink, 0.47),
      );
    });
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = dark ? 0.8 : 1;
  ctx.fillStyle = ctx.createPattern(paperGrain(dark), "repeat")!;
  ctx.fillRect(0, 0, frame.width * density, frame.height * density);
  ctx.restore();
  if (sketch.kind === "plain") return;

  const at = (index: number) => {
    const [x, y] = points[index]!;
    return [
      (x - frame.x) * unit + (frame.width * density) / 2,
      (y - frame.y) * unit + (frame.height * density) / 2,
    ] as const;
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineCap = "round";
  ctx.strokeStyle = withAlpha(inks.ink, dark ? 0.36 : 0.42);
  ctx.lineWidth = 1.15 * pixel;
  ctx.beginPath();
  for (let index = 0; index < sketch.links.length; index += 2) {
    const from = sketch.links[index]!;
    const to = sketch.links[index + 1]!;
    if (from >= shown || to >= shown) continue;
    const [ax, ay] = at(from);
    const [bx, by] = at(to);
    const bend = index % 4 === 0 ? 0.07 : -0.07;
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo(
      (ax + bx) / 2 - (by - ay) * bend,
      (ay + by) / 2 + (bx - ax) * bend,
      bx,
      by,
    );
  }
  ctx.stroke();

  const main = new Set(sketch.main);
  const mark = learnIslandMark(sketch.color, dark);
  const pale = dark ? "#493c32" : "#fff4db";
  const rim = mixColor(dark ? "#c8b79f" : "#806243", inks.ink, 0.44);
  const land = mixColor(
    dark ? "#403933" : "#ece1cc",
    dark ? "#000000" : "#ffffff",
    dark ? 0.4 : 0.66,
  );
  const circle = (x: number, y: number, radius: number) => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
  };
  for (let index = 0; index < shown; index += 1) {
    const [x, y] = at(index);
    const isDone = done.has(index);
    const isNext = sketch.kind === "course" && done.size > 0 && sketch.next === index && !isDone;
    const radius = Math.min(
      (main.has(index) ? 7.1 : 4.9) * pixel * (isNext ? 1.3 : 1),
      // Lessons of a long course stay apart.
      unit * (main.has(index) ? 0.38 : 0.3),
    );
    if (isNext) {
      const glow = ctx.createRadialGradient(x, y, radius, x, y, radius + 15 * pixel);
      glow.addColorStop(0, withAlpha(inks.primary, 0.36));
      glow.addColorStop(1, withAlpha(inks.primary, 0));
      ctx.fillStyle = glow;
      circle(x, y, radius + 15 * pixel);
      ctx.fill();
    }
    circle(x, y + Math.min(3 * pixel, radius * 0.16), radius + 0.5 * pixel);
    ctx.fillStyle = dark ? "rgba(0,0,0,.34)" : "rgba(70,45,15,.22)";
    ctx.fill();
    circle(x, y, radius + 1.1 * pixel);
    ctx.fillStyle = land;
    ctx.fill();
    const face = ctx.createLinearGradient(x, y - radius, x, y + radius);
    const tone = isDone ? mark : pale;
    face.addColorStop(0, mixColor(tone, "#fff6e4", dark ? 0.2 : 0.22));
    face.addColorStop(1, mixColor(tone, "#1a120c", dark ? 0.1 : 0.06));
    circle(x, y, radius);
    ctx.fillStyle = face;
    ctx.fill();
    if (isDone) {
      const tick = (radius * 1.43) / 24;
      ctx.beginPath();
      ctx.moveTo(x - 8 * tick, y);
      ctx.lineTo(x - 3 * tick, y + 5 * tick);
      ctx.lineTo(x + 8 * tick, y - 6 * tick);
      ctx.strokeStyle = dark ? "#251b13" : "#ffffff";
      ctx.lineWidth = Math.max(1.2 * pixel, radius * 0.25);
      ctx.stroke();
    } else {
      circle(x, y, radius - 0.45 * pixel);
      ctx.strokeStyle = rim;
      ctx.lineWidth = 1.3 * pixel;
      ctx.stroke();
    }
    if (isNext) {
      circle(x, y, radius + 2.7 * pixel);
      ctx.strokeStyle = inks.primary;
      ctx.lineWidth = 2.5 * pixel;
      ctx.stroke();
    }
  }
}
