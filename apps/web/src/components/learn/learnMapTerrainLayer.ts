import type { Viewport } from "./LearnMapSurface";
import {
  paintLearnTerrain,
  prepareLearnTerrain,
  type LearnTerrainBox,
  type LearnTerrainPiece,
  type LearnTerrainScene,
  type PreparedTerrain,
} from "./learnMapTerrain";
import type { LearnTerrainReply, LearnTerrainRequest } from "./learnMapTerrain.worker";

type Pending = {
  readonly sceneId: number;
  readonly piece: LearnTerrainPiece;
  readonly done: (bitmap: ImageBitmap | null) => void;
};
const open = new Map<number, LearnTerrainScene>();
const pending = new Map<number, Pending>();
let worker: Worker | null = null;
let blocked = false;
let nextId = 0;
const local = new Map<number, PreparedTerrain>();

// oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker takes no origin
const send = (request: LearnTerrainRequest) => worker?.postMessage(request);

/** Workers can be blocked by a page's policy; the map then paints its squares itself. */
function paintHere({ sceneId, piece, done }: Pending) {
  setTimeout(() => {
    const scene = open.get(sceneId);
    if (!scene) return done(null);
    let terrain = local.get(sceneId);
    if (!terrain) {
      terrain = prepareLearnTerrain(scene);
      local.set(sceneId, terrain);
    }
    const canvas = new OffscreenCanvas(piece.width, piece.height);
    paintLearnTerrain(canvas.getContext("2d", { alpha: false })!, terrain, piece);
    done(canvas.transferToImageBitmap());
  });
}

function startWorker() {
  if (worker || blocked) return;
  const fall = () => {
    blocked = true;
    worker?.terminate();
    worker = null;
    const jobs = [...pending.values()];
    pending.clear();
    jobs.forEach(paintHere);
  };
  try {
    worker = new Worker(new URL("./learnMapTerrain.worker.ts", import.meta.url), {
      type: "module",
      name: "learn-map-terrain",
    });
  } catch {
    fall();
    return;
  }
  worker.addEventListener("error", fall);
  worker.addEventListener("message", ({ data }: MessageEvent<LearnTerrainReply>) => {
    const job = pending.get(data.jobId);
    pending.delete(data.jobId);
    if (job) job.done(data.bitmap);
    else data.bitmap?.close();
  });
}

export interface LearnTerrainPainter {
  paint(piece: LearnTerrainPiece): Promise<ImageBitmap | null>;
  close(): void;
}

export function openLearnTerrain(scene: LearnTerrainScene): LearnTerrainPainter {
  const sceneId = (nextId += 1);
  open.set(sceneId, scene);
  startWorker();
  send({ type: "open", sceneId, scene });
  return {
    paint: (piece) =>
      new Promise((done) => {
        const job = { sceneId, piece, done };
        if (!open.has(sceneId)) return done(null);
        if (!worker) return paintHere(job);
        const jobId = (nextId += 1);
        pending.set(jobId, job);
        send({ type: "paint", sceneId, jobId, piece });
      }),
    close() {
      if (!open.delete(sceneId)) return;
      local.delete(sceneId);
      send({ type: "close", sceneId });
      for (const [jobId, job] of pending) {
        if (job.sceneId !== sceneId) continue;
        pending.delete(jobId);
        job.done(null);
      }
      if (open.size === 0) {
        worker?.terminate();
        worker = null;
      }
    },
  };
}

const TILE = 512;
const MAX_TILES = 70;
const MAX_IN_FLIGHT = 4;

interface Layer {
  readonly painter: LearnTerrainPainter;
  readonly sceneKey: string;
  readonly zoom: number;
  readonly ratio: number;
  readonly gaps: ReadonlyArray<LearnTerrainBox>;
  readonly tiles: Map<string, ImageBitmap>;
  readonly asked: Set<string>;
}

/**
 * Keeps painted squares of the landscape around the view. While the learner zooms, the last
 * squares are stretched; sharp ones replace them once the zoom rests. Idle costs nothing.
 */
export function createLearnTerrainLayer(onTile: () => void, unitAt100: number) {
  let layer: Layer | null = null;
  let under: Layer | null = null;
  let scene: { readonly key: string; readonly painter: LearnTerrainPainter } | null = null;
  const painters = new Map<string, LearnTerrainPainter>();

  const drop = (old: Layer | null) => {
    old?.tiles.forEach((bitmap) => bitmap.close());
    old?.tiles.clear();
  };
  const releasePainters = () => {
    for (const [key, painter] of painters) {
      if (key === scene?.key || key === layer?.sceneKey) continue;
      painter.close();
      painters.delete(key);
    }
  };

  return {
    setScene(key: string, next: LearnTerrainScene) {
      if (scene?.key === key) return;
      let painter = painters.get(key);
      if (!painter) {
        painter = openLearnTerrain(next);
        painters.set(key, painter);
      }
      scene = { key, painter };
    },
    draw(
      ctx: CanvasRenderingContext2D,
      view: Viewport,
      size: { readonly width: number; readonly height: number },
      ratio: number,
      resting: boolean,
      gapsAt: (zoom: number) => ReadonlyArray<LearnTerrainBox>,
    ) {
      if (!scene) return;
      const change = layer ? view.zoom / layer.zoom : 0;
      if (
        !layer ||
        layer.sceneKey !== scene.key ||
        layer.ratio !== ratio ||
        change < 0.6 ||
        change > 1.7 ||
        (change !== 1 && resting)
      ) {
        // A layer that was replaced before it had squares to show is not worth keeping.
        if (layer && (!under || layer.tiles.size > 3)) {
          drop(under);
          under = layer;
        } else drop(layer);
        layer = {
          painter: scene.painter,
          sceneKey: scene.key,
          zoom: view.zoom,
          ratio,
          gaps: gapsAt(view.zoom).map(
            ([left, top, right, bottom]) =>
              [left * ratio, top * ratio, right * ratio, bottom * ratio] as const,
          ),
          tiles: new Map(),
          asked: new Set(),
        };
        releasePainters();
      }
      const width = size.width * ratio;
      const height = size.height * ratio;
      const placed = (of: Layer) => {
        const scale = (view.zoom * ratio) / (of.zoom * of.ratio);
        const snap = scale === 1 ? Math.round : (value: number) => value;
        return { scale, x: snap(view.x * ratio), y: snap(view.y * ratio) };
      };
      const around = (of: Layer, ring: number) => {
        const { scale, x, y } = placed(of);
        const side = TILE * scale;
        const keys: { key: string; column: number; row: number; away: number }[] = [];
        for (
          let row = Math.floor(-y / side) - ring;
          row * side + y < height + ring * side;
          row += 1
        )
          for (
            let column = Math.floor(-x / side) - ring;
            column * side + x < width + ring * side;
            column += 1
          )
            keys.push({
              key: `${column},${row}`,
              column,
              row,
              away: Math.hypot(
                (column + 0.5) * side + x - width / 2,
                (row + 0.5) * side + y - height / 2,
              ),
            });
        return keys;
      };
      const show = (of: Layer) => {
        const { scale, x, y } = placed(of);
        for (const { key, column, row } of around(of, 0)) {
          const tile = of.tiles.get(key);
          if (!tile) continue;
          const left = Math.round(column * TILE * scale + x);
          const top = Math.round(row * TILE * scale + y);
          ctx.drawImage(
            tile,
            left,
            top,
            Math.round((column + 1) * TILE * scale + x) - left,
            Math.round((row + 1) * TILE * scale + y) - top,
          );
        }
      };

      const current = layer;
      const missing = (ring: number) =>
        around(current, ring)
          .filter(({ key }) => !current.tiles.has(key))
          .toSorted((a, b) => a.away - b.away);
      const here = missing(0);
      if (here.length === 0 && under) {
        drop(under);
        under = null;
      }
      const wanted = here.length > 0 ? here : change === 1 || resting ? missing(1) : [];
      for (const { key, column, row } of wanted) {
        if (current.asked.size >= MAX_IN_FLIGHT) break;
        if (current.asked.has(key)) continue;
        current.asked.add(key);
        void current.painter
          .paint({
            x: column * TILE,
            y: row * TILE,
            width: TILE,
            height: TILE,
            unit: unitAt100 * current.zoom * ratio,
            pixel: ratio,
            gaps: current.gaps,
          })
          .then((bitmap) => {
            current.asked.delete(key);
            if (!bitmap) return;
            if (layer !== current) {
              bitmap.close();
              return;
            }
            current.tiles.set(key, bitmap);
            onTile();
          });
      }
      if (current.tiles.size > MAX_TILES) {
        const keep = new Set(around(current, 2).map(({ key }) => key));
        for (const [key, bitmap] of current.tiles) {
          if (keep.has(key)) continue;
          bitmap.close();
          current.tiles.delete(key);
        }
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (under) show(under);
      show(current);
    },
    /** Frees every square; drawing again starts over. */
    release() {
      drop(under);
      drop(layer);
      layer = under = scene = null;
      painters.forEach((painter) => painter.close());
      painters.clear();
    },
  };
}
