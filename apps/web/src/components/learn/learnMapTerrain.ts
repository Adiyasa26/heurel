/**
 * The paper landscape under the knowledge map: an endless country of height lines from which every
 * course rises as an island. Pure drawing for any 2D context, so the live map can run it in a
 * worker and the share picture can ask for one large piece.
 */

/** Points are in map units (see `LEARN_MAP_UNIT`), so a piece can be painted at any zoom. */
export interface LearnTerrainIsland {
  readonly id: string;
  /** Lessons hidden: a small flat island around its single point. */
  readonly closed: boolean;
  /** The same course color as on the home map. */
  readonly tint: number;
  /** A raised lesson lifts the land around it. */
  readonly lessons: ReadonlyArray<readonly [x: number, y: number, raised: boolean]>;
  /** Index pairs whose lessons are linked: the land follows the line between them. */
  readonly links: ReadonlyArray<readonly [from: number, to: number]>;
}

export interface LearnTerrainLine {
  readonly from: readonly [x: number, y: number];
  readonly to: readonly [x: number, y: number];
  readonly control: readonly [x: number, y: number];
  readonly kind: "step" | "typed" | "course";
  readonly faint: boolean;
}

export interface LearnTerrainColors {
  readonly dark: boolean;
  readonly paper: string;
  readonly ground: string;
  readonly ink: string;
  readonly link: string;
  readonly contour: string;
}

export interface LearnTerrainScene {
  readonly islands: ReadonlyArray<LearnTerrainIsland>;
  readonly lines: ReadonlyArray<LearnTerrainLine>;
  readonly colors: LearnTerrainColors;
}

export type LearnTerrainBox = readonly [left: number, top: number, right: number, bottom: number];

export interface LearnTerrainPiece {
  /** Top left corner in pixels, counted from the map's origin. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Pixels for one map unit, and for one screen pixel. */
  readonly unit: number;
  readonly pixel: number;
  /** Boxes in pixels that height lines and links keep clear of, for the island names. */
  readonly gaps: ReadonlyArray<LearnTerrainBox>;
  /** A finished picture: every height line, and heavier strokes. */
  readonly picture?: boolean | undefined;
}

type Rgb = readonly [number, number, number];
const channels = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16),
];
/** Colors are `#rrggbb`. */
export function mixColor(from: string, to: string, amount: number): string {
  const a = channels(from);
  const b = channels(to);
  return `#${a
    .map((value, index) =>
      Math.round(value + (b[index]! - value) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}
export function withAlpha(color: string, alpha: number): string {
  return (
    color +
    Math.round(Math.max(0, Math.min(1, alpha)) * 255)
      .toString(16)
      .padStart(2, "0")
  );
}
export const boxesTouch = (a: LearnTerrainBox, b: LearnTerrainBox) =>
  a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

export interface HeightGrid {
  readonly values: Float32Array;
  readonly columns: number;
  readonly rows: number;
  readonly x: number;
  readonly y: number;
  readonly step: number;
}

type Loop = ReadonlyArray<readonly [x: number, y: number]>;

/** The closed lines where a grid of heights crosses `level`, as marching squares find them. */
export function traceLevel(grid: HeightGrid, level: number, minArea: number): Loop[] {
  const { values, columns, rows, step } = grid;
  const width = columns + 1;
  // Every crossing sits on one cell side and joins exactly two others.
  const first = new Map<number, number>();
  const second = new Map<number, number>();
  const join = (a: number, b: number) => {
    if (first.has(a)) second.set(a, b);
    else first.set(a, b);
    if (first.has(b)) second.set(b, a);
    else first.set(b, a);
  };
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0, cell = row * width; column < columns; column += 1, cell += 1) {
      const a = values[cell]! < level;
      const b = values[cell + 1]! < level;
      const c = values[cell + width + 1]! < level;
      const d = values[cell + width]! < level;
      if (a === b && b === c && c === d) continue;
      let open = -1;
      const cross = (side: number) => {
        if (open < 0) open = side;
        else {
          join(open, side);
          open = -1;
        }
      };
      if (a !== b) cross(cell * 2);
      if (b !== c) cross(cell * 2 + 3);
      if (c !== d) cross((cell + width) * 2);
      if (d !== a) cross(cell * 2 + 1);
    }
  }
  const place = (side: number): readonly [number, number] => {
    const cell = side >> 1;
    const column = cell % width;
    const row = (cell - column) / width;
    const down = side & 1;
    const start = values[cell]!;
    const t = (level - start) / (values[down ? cell + width : cell + 1]! - start);
    return [grid.x + (column + (down ? 0 : t)) * step, grid.y + (row + (down ? t : 0)) * step];
  };
  const seen = new Set<number>();
  const loops: Loop[] = [];
  for (const start of first.keys()) {
    if (seen.has(start)) continue;
    const loop: (readonly [number, number])[] = [];
    let side: number | undefined = start;
    while (side !== undefined && !seen.has(side)) {
      seen.add(side);
      loop.push(place(side));
      const next: number | undefined = first.get(side);
      side = next !== undefined && !seen.has(next) ? next : second.get(side);
    }
    let area = 0;
    loop.forEach(([x, y], index) => {
      const [nx, ny] = loop[(index + 1) % loop.length]!;
      area += x * ny - nx * y;
    });
    if (Math.abs(area) >= minArea) loops.push(loop);
  }
  return loops;
}

export function smoothPath(loops: ReadonlyArray<Loop>, every: number): Path2D {
  const path = new Path2D();
  for (const loop of loops) {
    const points = every > 1 ? loop.filter((_, index) => index % every === 0) : loop;
    const count = points.length;
    const middle = (index: number) => {
      const a = points[index % count]!;
      const b = points[(index + 1) % count]!;
      return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as const;
    };
    path.moveTo(...middle(0));
    for (let index = 1; index <= count; index += 1) {
      path.quadraticCurveTo(...points[index % count]!, ...middle(index));
    }
    path.closePath();
  }
  return path;
}

const CLOSED_SHAPE = [
  [0, 0],
  [1.05, 0.25],
  [-1, -0.2],
  [0.35, -0.75],
  [-0.4, 0.7],
] as const;
const FILLED_MIDDLE = [
  [0, 0],
  [0.7, 0],
  [-0.7, 0],
  [0, 0.7],
  [0, -0.7],
] as const;

/** The points an island's land grows from. */
function landPoints(island: LearnTerrainIsland): (readonly [number, number])[] {
  const { lessons } = island;
  if (island.closed) {
    const [x, y] = lessons[0]!;
    return CLOSED_SHAPE.map(([dx, dy]) => [x + dx, y + dy]);
  }
  const points = lessons.map(([x, y]) => [x, y] as const);
  if (lessons.length < 9) return points;
  // Chapters stand in a ring; without this a larger course would have a lake in its middle.
  const x = lessons.reduce((sum, lesson) => sum + lesson[0], 0) / lessons.length;
  const y = lessons.reduce((sum, lesson) => sum + lesson[1], 0) / lessons.length;
  return [...points, ...FILLED_MIDDLE.map(([dx, dy]) => [x + dx, y + dy] as const)];
}

export const COAST_LEVELS = [1.27, 1.02, 0.8] as const;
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

export function learnLessonInks(dark: boolean, ink: string) {
  return {
    land: dark ? "#403933" : "#ece1cc",
    pale: dark ? "#493c32" : "#fff4db",
    rim: mixColor(dark ? "#c8b79f" : "#806243", ink, 0.44),
  };
}

const softMin = (a: number, b: number, reach: number) =>
  Math.min(a, b) - Math.max(0, reach - Math.abs(a - b)) ** 2 / (4 * reach);

export function learnIslandPaper(paper: string, dark: boolean, color: number, whole: boolean) {
  const hue = LANDS[dark ? "dark" : "light"][color % 4]!;
  const base = mixColor(paper, dark ? "#816c55" : "#f3e0bf", 0.5);
  const sand = mixColor(paper, dark ? "#534437" : "#cbb089", 0.5);
  const shore = whole ? hue : base;
  return {
    hue,
    sand,
    coast: [
      mixColor(sand, shore, 0.28),
      mixColor(sand, shore, 0.5),
      whole ? mixColor(base, hue, 0.59) : base,
    ],
    hill: (index: number) =>
      mixColor(base, hue, whole ? 0.49 + 0.044 * index : 0.23 + 0.075 * index),
  };
}

type AddHeights = (
  values: Float32Array,
  point: readonly [x: number, y: number],
  reach: number,
  weight: (squared: number) => number,
) => void;

/** How far every spot is from the lessons and links of an island, and a way to raise land on it. */
export function surveyIsland(island: LearnTerrainIsland): {
  readonly coast: HeightGrid;
  readonly add: AddHeights;
} {
  const points = landPoints(island);
  for (const [from, to] of island.links) {
    const a = island.lessons[from]!;
    const b = island.lessons[to]!;
    for (const t of [0.33, 0.67]) points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  const step = island.lessons.length > 40 ? 0.13 : 0.1;
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const x = Math.min(...xs) - 1.8;
  const y = Math.min(...ys) - 1.8;
  const columns = Math.ceil((Math.max(...xs) + 1.8 - x) / step);
  const rows = Math.ceil((Math.max(...ys) + 1.8 - y) / step);
  const width = columns + 1;
  const coast = new Float32Array(width * (rows + 1));
  const add: AddHeights = (values, [px, py], reach, weight) => {
    const left = Math.max(0, Math.ceil((px - reach - x) / step));
    const right = Math.min(columns, Math.floor((px + reach - x) / step));
    const top = Math.max(0, Math.ceil((py - reach - y) / step));
    const bottom = Math.min(rows, Math.floor((py + reach - y) / step));
    for (let row = top; row <= bottom; row += 1) {
      for (let column = left; column <= right; column += 1) {
        const dx = x + column * step - px;
        const dy = y + row * step - py;
        const squared = dx * dx + dy * dy;
        if (squared < reach * reach) values[row * width + column]! += weight(squared);
      }
    }
  };
  for (const point of points) add(coast, point, 2.2, (d) => Math.exp(-5.5 * Math.sqrt(d)));
  for (let index = 0; index < coast.length; index += 1) {
    const sum = coast[index]!;
    coast[index] = sum ? -Math.log(sum) / 5.5 + 0.16 : 9;
  }
  return { coast: { values: coast, columns, rows, x, y, step }, add };
}

/** Land around `raised` lessons, with a margin of bare paper around all others. */
export function traceHills(
  { add, coast }: ReturnType<typeof surveyIsland>,
  points: ReadonlyArray<readonly [number, number, boolean?]>,
  raised: ReadonlySet<number>,
) {
  const hills = new Float32Array(coast.values.length);
  const bare = new Float32Array(hills.length);
  points.forEach(([x, y], index) => {
    const point = [x, y] as const;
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

export interface LearnIslandCoast {
  readonly rim: Loop;
  /** Bounds of the coast in map units. */
  readonly box: LearnTerrainBox;
}

const boxOf = (rim: Loop): LearnTerrainBox => {
  const xs = rim.map((point) => point[0]);
  const ys = rim.map((point) => point[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

const coasts = new Map<string, LearnIslandCoast>();

/** Only the outline, for placing names and finding the way back to an island. */
export function traceLearnIslandCoast(island: LearnTerrainIsland): LearnIslandCoast {
  const key = JSON.stringify([island.closed, island.lessons.map(([x, y]) => [x, y]), island.links]);
  const known = coasts.get(key);
  if (known) return known;
  const rim = traceLevel(surveyIsland(island).coast, COAST_LEVELS[0], 2).flat();
  const coast = { rim, box: boxOf(rim) };
  coasts.set(key, coast);
  if (coasts.size > 32) coasts.delete(coasts.keys().next().value!);
  return coast;
}

const GROUND_LEVELS = Array.from({ length: 15 }, (_, index) => 1.27 + 0.3 * (index + 1));
const CELLS = 64;
/** Heights are smoothed over neighbours, so a square needs this much of the next one to meet it. */
const MARGIN = 20;
const FAR = 22;

function lattice(x: number, y: number) {
  let hash = Math.imul(
    (Math.imul(x, 374_761_393) + Math.imul(y, 668_265_263)) ^ 0x5bd1e995,
    1_274_126_177,
  );
  hash = Math.imul(hash ^ (hash >>> 13), 1_103_515_245);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4_294_967_296;
}

function noise(px: number, py: number) {
  const x = 0.83 * px + 0.56 * py;
  const y = 0.83 * py - 0.56 * px;
  const column = Math.floor(x);
  const row = Math.floor(y);
  const u = x - column;
  const v = y - row;
  const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const slope = (a: number, b: number) => {
    const angle = lattice(column + a, row + b) * Math.PI * 2;
    return Math.cos(angle) * (u - a) + Math.sin(angle) * (v - b);
  };
  const across = ease(u);
  const top = slope(0, 0) + (slope(1, 0) - slope(0, 0)) * across;
  const bottom = slope(0, 1) + (slope(1, 1) - slope(0, 1)) * across;
  return (top + (bottom - top) * ease(v)) * 1.65;
}

interface PreparedIsland extends LearnIslandCoast {
  readonly island: LearnTerrainIsland;
  readonly coast: ReadonlyArray<Path2D>;
  readonly hills: ReadonlyArray<Path2D>;
}

export interface PreparedTerrain {
  readonly scene: LearnTerrainScene;
  readonly islands: ReadonlyArray<PreparedIsland>;
  readonly ground: (column: number, row: number) => ReadonlyArray<Path2D | null>;
  readonly squareSize: number;
}

/** Everything about a scene that stays the same at every zoom. Ground squares are made on demand. */
export function prepareLearnTerrain(scene: LearnTerrainScene): PreparedTerrain {
  const islands = scene.islands.map((island): PreparedIsland => {
    const survey = surveyIsland(island);
    const { coast } = survey;
    const raised = new Set(island.lessons.flatMap(([, , done], index) => (done ? [index] : [])));
    const levels = COAST_LEVELS.map((level) => traceLevel(coast, level, 2));
    const rim = levels[0]!.flat();
    return {
      island,
      rim,
      box: boxOf(rim),
      coast: levels.map((loops) => smoothPath(loops, 2)),
      hills: raised.size ? traceHills(survey, island.lessons, raised) : [],
    };
  });

  const total = scene.islands.reduce((sum, island) => sum + island.lessons.length, 0);
  const step = total > 120 ? 0.36 : 0.24;
  const wave = total > 120 ? 0.8 : 1;
  const xs: number[] = [];
  const ys: number[] = [];
  for (const island of scene.islands) {
    for (const [x, y] of landPoints(island)) {
      xs.push(x);
      ys.push(y);
    }
    for (const [from, to] of island.links) {
      const a = island.lessons[from]!;
      const b = island.lessons[to]!;
      xs.push((a[0] + b[0]) / 2);
      ys.push((a[1] + b[1]) / 2);
    }
  }
  const bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const;
  const squares = new Map<string, ReadonlyArray<Path2D | null>>();

  const ground = (squareColumn: number, squareRow: number) => {
    const key = `${squareColumn},${squareRow}`;
    const known = squares.get(key);
    if (known) return known;
    const size = CELLS + 2 * MARGIN;
    const width = size + 1;
    const x0 = (squareColumn * CELLS - MARGIN) * step;
    const y0 = (squareRow * CELLS - MARGIN) * step;
    const end = size * step;
    const distances = new Float32Array(width * width);
    const far =
      Math.hypot(
        Math.max(0, bounds[0] - x0 - end, x0 - bounds[2]),
        Math.max(0, bounds[1] - y0 - end, y0 - bounds[3]),
      ) > FAR;
    if (far) distances.fill(FAR);
    else {
      for (let row = 0; row < width; row += 1) {
        for (let column = 0; column < width; column += 1) {
          const x = x0 + column * step;
          const y = y0 + row * step;
          let nearest = FAR * FAR;
          for (let index = 0; index < xs.length; index += 1) {
            const dx = xs[index]! - x;
            const dy = ys[index]! - y;
            const squared = dx * dx + dy * dy;
            if (squared < nearest) nearest = squared;
          }
          distances[row * width + column] = Math.sqrt(nearest);
        }
      }
    }
    let smooth = distances;
    if (!far) {
      smooth = distances.slice();
      let next = distances.slice();
      for (let round = 0; round < 14; round += 1) {
        for (let row = 1; row < size; row += 1) {
          for (let column = 1; column < size; column += 1) {
            const cell = row * width + column;
            next[cell] =
              (smooth[cell]! * 2 +
                smooth[cell - 1]! +
                smooth[cell + 1]! +
                smooth[cell - width]! +
                smooth[cell + width]!) /
              6;
          }
        }
        [smooth, next] = [next, smooth];
      }
    }
    const values = new Float32Array(width * width);
    let lowest = Infinity;
    for (let row = 0; row < width; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const cell = row * width + column;
        if (row === 0 || column === 0 || row === size || column === size) {
          // Closes every line at the edge of the square, outside the part that is shown.
          values[cell] = 99;
          continue;
        }
        const x = x0 + column * step;
        const y = y0 + row * step;
        const near = distances[cell]!;
        const blend = Math.max(0, Math.min(1, (near - 1) / 1.4));
        const away = near * (1 - blend) + smooth[cell]! * blend - 1.27;
        const out = Math.max(0, away);
        const value =
          1.27 +
          (away < 0 ? away : 2.5 * (1 - Math.exp(-out / 2.5))) +
          Math.min(1, out / 2.6) *
            (1.25 * noise(x * 0.2 * wave + 7, y * 0.2 * wave + 3) +
              0.42 * noise(x * 0.47 * wave, y * 0.47 * wave + 11));
        values[cell] = value;
        if (value < lowest) lowest = value;
      }
    }
    const grid = { values, columns: size, rows: size, x: x0, y: y0, step };
    const paths = GROUND_LEVELS.map((level) =>
      level < lowest ? null : smoothPath(traceLevel(grid, level, 1.2), 1),
    );
    squares.set(key, paths);
    if (squares.size > 200) squares.delete(squares.keys().next().value!);
    return paths;
  };
  return { scene, islands, ground, squareSize: CELLS * step };
}

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const grains = new Map<boolean, OffscreenCanvas>();
export function paperGrain(dark: boolean) {
  const known = grains.get(dark);
  if (known) return known;
  const canvas = new OffscreenCanvas(128, 128);
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(128, 128);
  let state = 7;
  for (let index = 0; index < image.data.length; index += 4) {
    state = (Math.imul(state ^ (state >>> 15), 2_246_822_519) + 0x9e3779b9) | 0;
    const value = (state >>> 24) / 255;
    image.data.fill(value > 0.5 ? 255 : 0, index, index + 3);
    image.data[index + 3] = Math.abs(value - 0.5) * (dark ? 17 : 22);
  }
  ctx.putImageData(image, 0, 0);
  grains.set(dark, canvas);
  return canvas;
}

export function paintLearnTerrain(
  ctx: Context,
  terrain: PreparedTerrain,
  piece: LearnTerrainPiece,
) {
  const { scene, islands } = terrain;
  const { colors } = scene;
  const { dark } = colors;
  const { x: ox, y: oy, width, height, unit, pixel, gaps, picture = false } = piece;
  const view: LearnTerrainBox = [ox, oy, ox + width, oy + height];
  const weight = pixel * (picture ? 1.3 : 1);
  const density = unit / pixel;
  const home = () => ctx.setTransform(1, 0, 0, 1, -ox, -oy);
  const mapUnits = (dx = 0, dy = 0) => ctx.setTransform(unit, 0, 0, unit, -ox + dx, -oy + dy);
  const shownGaps = gaps.filter((box) => boxesTouch(box, view));
  const clipGaps = () => {
    if (shownGaps.length === 0) return;
    const path = new Path2D();
    path.rect(ox - 9, oy - 9, width + 18, height + 18);
    for (const [left, top, right, bottom] of shownGaps)
      path.rect(left, top, right - left, bottom - top);
    ctx.clip(path, "evenodd");
  };

  ctx.lineCap = "round";
  home();
  ctx.fillStyle = colors.paper;
  ctx.fillRect(ox, oy, width, height);

  const square = terrain.squareSize * unit;
  for (let row = Math.floor(oy / square); row * square < oy + height; row += 1) {
    for (let column = Math.floor(ox / square); column * square < ox + width; column += 1) {
      const paths = terrain.ground(column, row);
      const left = Math.round(column * square);
      const top = Math.round(row * square);
      ctx.save();
      home();
      ctx.beginPath();
      ctx.rect(
        left,
        top,
        Math.round((column + 1) * square) - left,
        Math.round((row + 1) * square) - top,
      );
      ctx.clip();
      for (let level = paths.length - 1; level >= 0; level -= 1) {
        const path = paths[level];
        if (!path) continue;
        if (density >= 20 || picture) {
          mapUnits(0.9 * weight, 1.2 * weight);
          ctx.fillStyle = dark ? "rgba(0,0,0,.1)" : "rgba(80,50,15,.045)";
          ctx.fill(path, "evenodd");
        }
        mapUnits();
        ctx.fillStyle = mixColor(
          colors.paper,
          colors.ground,
          (paths.length - level) / paths.length,
        );
        ctx.fill(path, "evenodd");
      }
      home();
      clipGaps();
      mapUnits();
      paths.forEach((path, level) => {
        const main = level % 4 === 3;
        // Fewer lines from far away, where they would run together.
        if (!path || (!main && (density < 15 || (density < 27 && level % 2 === 1)))) return;
        const alpha = dark ? (main ? 0.2 : 0.115) : main ? 0.3 : 0.17;
        ctx.strokeStyle = withAlpha(colors.contour, alpha * (density < 12 ? 0.7 : 1));
        ctx.lineWidth = ((main ? 1 : 0.75) * weight) / unit;
        ctx.stroke(path);
      });
      ctx.restore();
    }
  }

  const sheet = (path: Path2D, color: string, lift: number) => {
    const layer = (dx: number, dy: number, fill: string) => {
      mapUnits(dx * lift * weight, dy * lift * weight);
      ctx.fillStyle = fill;
      ctx.fill(path, "evenodd");
    };
    if (lift > 0) {
      layer(2.2, 3, dark ? "rgba(0,0,0,.13)" : "rgba(80,50,15,.07)");
      layer(1, 1.4, dark ? "rgba(0,0,0,.2)" : "rgba(80,50,15,.1)");
      layer(-0.7, -0.8, dark ? "rgba(255,232,196,.2)" : "rgba(255,255,255,.85)");
    }
    layer(0, 0, color);
  };
  const fine = density >= 24 || picture;
  const shownIslands = islands.filter(({ box }) =>
    boxesTouch([box[0] * unit, box[1] * unit, box[2] * unit, box[3] * unit], view),
  );
  for (const { island, coast, hills } of shownIslands) {
    const layers = learnIslandPaper(
      colors.paper,
      dark,
      island.tint,
      island.lessons.every(([, , done]) => done),
    );
    coast.forEach((path, index) => sheet(path, layers.coast[index]!, index === 0 ? 1.25 : 0.7));
    hills.forEach((path, index) => {
      const detailed = fine || index % 2 === 0;
      sheet(path, layers.hill(index), detailed ? 0.8 : 0);
      if (!detailed) return;
      ctx.strokeStyle = withAlpha(
        index < 2 ? layers.hue : colors.contour,
        index === 0 ? 0.12 : 0.21,
      );
      ctx.lineWidth = (0.7 * weight) / unit;
      ctx.stroke(path);
    });
  }

  home();
  ctx.fillStyle = ctx.createPattern(paperGrain(dark), "repeat")!;
  ctx.fillRect(ox, oy, width, height);

  const reach = unit * 2;
  const shownLines = scene.lines.filter(({ from, to }) =>
    boxesTouch(
      [
        Math.min(from[0], to[0]) * unit - reach,
        Math.min(from[1], to[1]) * unit - reach,
        Math.max(from[0], to[0]) * unit + reach,
        Math.max(from[1], to[1]) * unit + reach,
      ],
      view,
    ),
  );
  const paintLines = (kind: LearnTerrainLine["kind"], alpha: number) => {
    for (const line of shownLines) {
      if (line.kind !== kind) continue;
      ctx.strokeStyle = withAlpha(
        kind === "course" ? colors.link : colors.ink,
        alpha * (line.faint ? 0.35 : 1),
      );
      traceTerrainLine(ctx, line, unit);
      ctx.stroke();
    }
  };
  ctx.lineWidth = weight;
  paintLines("step", dark ? 0.36 : 0.42);
  ctx.setLineDash([1.2 * weight, 4 * weight]);
  paintLines("typed", dark ? 0.42 : 0.5);
  if (shownLines.some((line) => line.kind === "course")) {
    ctx.setLineDash([4 * weight, 5 * weight]);
    ctx.lineWidth = 1.2 * weight;
    ctx.save();
    clipGaps();
    // Clear on the water, quiet where a link crosses an island and its lessons.
    const water = new Path2D();
    const shores = new Path2D();
    const scaled = new DOMMatrix([unit, 0, 0, unit, 0, 0]);
    water.rect(ox - 9, oy - 9, width + 18, height + 18);
    for (const { coast } of shownIslands) {
      water.addPath(coast[0]!, scaled);
      shores.addPath(coast[0]!, scaled);
    }
    ctx.save();
    ctx.clip(water, "evenodd");
    paintLines("course", dark ? 0.6 : 0.62);
    ctx.restore();
    ctx.clip(shores, "evenodd");
    paintLines("course", dark ? 0.2 : 0.24);
    ctx.restore();
  }
  ctx.setLineDash([]);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

export function traceTerrainLine(
  ctx: Context,
  { from, to, control }: Pick<LearnTerrainLine, "from" | "to" | "control">,
  scale: number,
) {
  ctx.beginPath();
  ctx.moveTo(from[0] * scale, from[1] * scale);
  ctx.quadraticCurveTo(control[0] * scale, control[1] * scale, to[0] * scale, to[1] * scale);
}
