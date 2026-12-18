import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { commands } from "vite-plus/test/browser";

import { CanvasMap } from "./CanvasMap";
import { FlowMap } from "./FlowMap";
import { type BenchGraph, buildBenchGraph, fitView, TOKEN_SIZE, type View } from "./graph";

declare module "vite-plus/test/browser" {
  interface BrowserCommands {
    benchSettings: () => Promise<{ sizes: number[]; rounds: number; throttles: number[] }>;
    benchThrottle: (rate: number) => Promise<void>;
    benchDrag: (from: [number, number], to: [number, number], steps: number) => Promise<void>;
    benchWheel: (
      at: [number, number],
      delta: [number, number],
      count: number,
      zoom: boolean,
    ) => Promise<void>;
    benchClick: (at: [number, number]) => Promise<void>;
    benchParkPointer: () => Promise<void>;
    benchScreenshot: (name: string) => Promise<void>;
    benchWrite: (json: string, table: string) => Promise<string | null>;
  }
}

type Renderer = "xyflow" | "canvas";
const WIDTH = 1200;
const HEIGHT = 720;
const SEED = 7;
const SELECT_CLICKS = 8;

interface FrameStats {
  /** Gesture length: inputs go back to back, so a slower renderer stretches it. */
  readonly ms: number;
  /** Pointer moves and wheel events the page received. */
  readonly inputs: number;
  readonly frames: number;
  readonly fps: number;
  readonly p50: number;
  readonly p95: number;
  readonly max: number;
  /** Frame intervals over 25 ms: at least one missed 60 Hz frame. */
  readonly over25: number;
  readonly loafCount: number;
  readonly loafBlockingMs: number;
  readonly loafMaxMs: number;
  /** Long tasks (over 50 ms): Long Animation Frames do not report inside Vitest's iframe. */
  readonly longTaskCount: number;
  readonly longTaskMs: number;
  /** Long task `name`s: "self" ran in the map's frame, "same-origin-ancestor" in Vitest's page. */
  readonly longTaskSources: Readonly<Record<string, number>>;
  /** Canvas only: draws during the gesture and their main-thread time. */
  readonly draws: number;
  readonly drawP50: number;
  readonly drawP95: number;
}

interface RunResult {
  readonly renderer: Renderer;
  readonly size: number;
  readonly edges: number;
  readonly cpu: number;
  readonly round: number;
  readonly mountMs: number;
  readonly domElements: number;
  /** Indicative only: garbage from the previous mount can outlive the forced GC. */
  readonly heapMb: number | null;
  readonly drag: FrameStats;
  readonly wheelPan: FrameStats;
  readonly zoom: FrameStats;
  /** Pointer-up to the start of the frame after the selection showed, per click. */
  readonly selectMs: ReadonlyArray<number>;
  /** Event Timing durations (input to next paint) of clicks over its 16 ms floor. */
  readonly selectEventTimingMs: ReadonlyArray<number>;
}

const results: RunResult[] = [];
/** Canvas draw times since the last reset; React Flow has no equivalent hook. */
let draws: number[] = [];
const onDraw = (ms: number) => {
  draws.push(ms);
};

/** Resolves inside the next frame callback with the time then, not the frame's start stamp. */
const frame = () =>
  new Promise<number>((resolve) => requestAnimationFrame(() => resolve(performance.now())));

function quantile(values: ReadonlyArray<number>, q: number) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1) + 0.5))]!;
}

function recordFrames() {
  const stamps: number[] = [];
  const loafs: PerformanceEntry[] = [];
  const longTasks: PerformanceEntry[] = [];
  const longTaskObserver = new PerformanceObserver((list) => longTasks.push(...list.getEntries()));
  longTaskObserver.observe({ type: "longtask" });
  draws = [];
  let inputs = 0;
  const countInput = () => {
    inputs++;
  };
  window.addEventListener("pointermove", countInput, { capture: true });
  window.addEventListener("wheel", countInput, { capture: true, passive: true });
  let id = 0;
  const loop = (time: number) => {
    stamps.push(time);
    id = requestAnimationFrame(loop);
  };
  id = requestAnimationFrame(loop);
  const observer = new PerformanceObserver((list) => loafs.push(...list.getEntries()));
  try {
    observer.observe({ type: "long-animation-frame" });
  } catch {
    // Chromium only; the frame intervals still stand.
  }
  return async (): Promise<FrameStats> => {
    await frame();
    cancelAnimationFrame(id);
    loafs.push(...observer.takeRecords());
    observer.disconnect();
    longTasks.push(...longTaskObserver.takeRecords());
    longTaskObserver.disconnect();
    window.removeEventListener("pointermove", countInput, { capture: true });
    window.removeEventListener("wheel", countInput, { capture: true });
    const intervals = stamps.slice(1).map((time, i) => time - stamps[i]!);
    const ms = stamps.length > 1 ? stamps.at(-1)! - stamps[0]! : 0;
    const blocking = loafs.map(
      (entry) => (entry as PerformanceEntry & { blockingDuration?: number }).blockingDuration ?? 0,
    );
    return {
      ms: round(ms),
      inputs,
      frames: intervals.length,
      fps: round(ms > 0 ? (intervals.length * 1000) / ms : 0),
      p50: round(quantile(intervals, 0.5)),
      p95: round(quantile(intervals, 0.95)),
      max: round(Math.max(0, ...intervals)),
      over25: intervals.filter((interval) => interval > 25).length,
      loafCount: loafs.length,
      loafBlockingMs: round(blocking.reduce((sum, value) => sum + value, 0)),
      loafMaxMs: round(Math.max(0, ...loafs.map((entry) => entry.duration))),
      draws: draws.length,
      drawP50: round(quantile(draws, 0.5)),
      drawP95: round(quantile(draws, 0.95)),
      longTaskCount: longTasks.length,
      longTaskMs: round(longTasks.reduce((sum, entry) => sum + entry.duration, 0)),
      longTaskSources: Object.fromEntries(
        [...new Set(longTasks.map((entry) => entry.name))].map((name) => [
          name,
          round(
            longTasks
              .filter((entry) => entry.name === name)
              .reduce((sum, entry) => sum + entry.duration, 0),
          ),
        ]),
      ),
    };
  };
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}

function heapMb() {
  const gc = (globalThis as { gc?: () => void }).gc;
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  if (!gc || !memory) return null;
  gc();
  gc();
  return memory.usedJSHeapSize / 1024 / 1024;
}

async function until(check: () => boolean, label: string, timeoutMs = 60_000) {
  const start = performance.now();
  while (!check()) {
    if (performance.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await frame();
  }
}

function toScreen(view: View, x: number, y: number): [number, number] {
  return [view.x + x * view.zoom, view.y + y * view.zoom];
}

/** A pane point with no token or label under it, so a press pans in both renderers. */
function emptyPoint(graph: BenchGraph, view: View): [number, number] {
  for (let gy = 0.5; gy < 0.95; gy += 0.05) {
    for (let gx = 0.5; gx < 0.95; gx += 0.03) {
      const px = WIDTH * gx;
      const py = HEIGHT * gy;
      const wx = (px - view.x) / view.zoom;
      const wy = (py - view.y) / view.zoom;
      const clear = graph.nodes.every(
        (node) => Math.abs(node.x - wx) > 80 || wy < node.y - 40 || wy > node.y + 60,
      );
      if (clear) return [px, py];
    }
  }
  return [WIDTH - 20, HEIGHT - 20];
}

/** Tokens fully on screen at the fit view, spread across the map. */
function clickTargets(graph: BenchGraph, view: View) {
  const margin = TOKEN_SIZE;
  const onScreen = graph.nodes.filter((node) => {
    const [x, y] = toScreen(view, node.x, node.y);
    return x > margin && x < WIDTH - margin && y > margin && y < HEIGHT - margin;
  });
  const step = Math.max(1, Math.floor(onScreen.length / SELECT_CLICKS));
  return onScreen.filter((_, index) => index % step === 0).slice(0, SELECT_CLICKS);
}

async function runOnce(renderer: Renderer, graph: BenchGraph, cpu: number, roundIndex: number) {
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:0;top:0;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;`;
  document.body.append(host);
  const view = fitView(graph, WIDTH, HEIGHT);
  const baseHeap = heapMb();
  const root = createRoot(host);

  try {
    const mountStart = performance.now();
    const map =
      renderer === "canvas" ? (
        <CanvasMap graph={graph} initialView={view} width={WIDTH} height={HEIGHT} onDraw={onDraw} />
      ) : (
        <FlowMap graph={graph} initialView={view} width={WIDTH} height={HEIGHT} />
      );
    flushSync(() => root.render(map));
    if (renderer === "canvas") {
      await until(() => host.querySelector("canvas")?.dataset.drawn !== undefined, "canvas draw");
    } else {
      await until(
        () =>
          host.querySelectorAll(".react-flow__node").length === graph.nodes.length &&
          host.querySelectorAll(".react-flow__edge").length === graph.edges.length &&
          host.querySelector<HTMLElement>(".react-flow__node")?.style.visibility !== "hidden",
        "react flow nodes and edges",
      );
    }
    const mountMs = (await frame()) - mountStart;
    const domElements = host.querySelectorAll("*").length;
    const mountedHeap = heapMb();
    await frame();
    await frame();
    const shoot = roundIndex === 0 && cpu === 1;
    if (shoot) await commands.benchScreenshot(`${graph.nodes.length}-${renderer}-fit`);

    const center: [number, number] = [WIDTH / 2, HEIGHT / 2];
    const pane = emptyPoint(graph, view);

    let stop = recordFrames();
    await commands.benchDrag(pane, [pane[0] - 360, pane[1] - 220], 90);
    const drag = await stop();

    stop = recordFrames();
    await commands.benchWheel(center, [0, 30], 60, false);
    const wheelPan = await stop();
    await new Promise((resolve) => setTimeout(resolve, 200));

    stop = recordFrames();
    await commands.benchWheel(center, [0, -40], 30, true);
    await commands.benchWheel(center, [0, 40], 30, true);
    const zoom = await stop();
    await new Promise((resolve) => setTimeout(resolve, 200));

    // Selection runs on a fresh fit view so the same tokens sit under the pointer in both.
    flushSync(() => root.render(<></>));
    await frame();
    flushSync(() => root.render(map));
    const selectedOf = () =>
      renderer === "canvas"
        ? (host.querySelector("canvas")?.dataset.selected ?? "")
        : (host.querySelector<HTMLElement>("[data-testid=bench-flow-map]")?.dataset.selected ?? "");
    if (renderer === "xyflow") {
      await until(
        () => host.querySelectorAll(".react-flow__node").length === graph.nodes.length,
        "remount",
      );
    } else {
      await until(() => host.querySelector("canvas")?.dataset.drawn !== undefined, "redraw");
    }
    await frame();
    await frame();

    let pointerUpAt = 0;
    const onPointerUp = (event: PointerEvent) => {
      pointerUpAt = event.timeStamp;
    };
    window.addEventListener("pointerup", onPointerUp, { capture: true });
    const eventTimings: number[] = [];
    const eventObserver = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === "click" || entry.name === "pointerup") eventTimings.push(entry.duration);
      }
    });
    eventObserver.observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit);
    const selectMs: number[] = [];
    const targets = clickTargets(graph, view);
    for (const target of targets) {
      await commands.benchClick(toScreen(view, target.x, target.y));
      await until(() => selectedOf() === target.id, `selection of ${target.id}`, 10_000);
      selectMs.push(round((await frame()) - pointerUpAt));
      await frame();
    }
    await frame();
    for (const entry of eventObserver.takeRecords()) {
      if (entry.name === "click" || entry.name === "pointerup") eventTimings.push(entry.duration);
    }
    eventObserver.disconnect();
    if (shoot) await commands.benchScreenshot(`${graph.nodes.length}-${renderer}-selected`);
    window.removeEventListener("pointerup", onPointerUp, { capture: true });
    expect(targets.length).toBeGreaterThan(0);

    results.push({
      renderer,
      size: graph.nodes.length,
      edges: graph.edges.length,
      cpu,
      round: roundIndex,
      mountMs: round(mountMs),
      domElements,
      heapMb: baseHeap === null || mountedHeap === null ? null : round(mountedHeap - baseHeap),
      drag,
      wheelPan,
      zoom,
      selectMs,
      selectEventTimingMs: eventTimings.map(round),
    });
  } finally {
    root.unmount();
    host.remove();
    await commands.benchParkPointer();
  }
}

/** The WebGL renderer string: says whether Chromium got a GPU or fell back to software. */
function gpuRenderer() {
  const gl = document.createElement("canvas").getContext("webgl");
  if (!gl) return "no webgl";
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
}

function median(values: ReadonlyArray<number>) {
  return round(quantile(values, 0.5));
}

function summarize() {
  const rows: string[] = [
    "| cpu | nodes | edges | renderer | mount ms | DOM els | drag ms | drag fps | drag p95 ms | drag >25ms | wheel ms | wheel fps | zoom ms | zoom fps | zoom p95 ms | zoom max ms | long tasks ms (drag+zoom) | canvas draw p95 ms (drag) | select p50 ms | select max ms |",
    "| --: | --: | --: | :-- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |",
  ];
  const keys = [...new Set(results.map((r) => `${r.cpu}|${r.size}|${r.renderer}`))];
  for (const key of keys) {
    const runs = results.filter((r) => `${r.cpu}|${r.size}|${r.renderer}` === key);
    const first = runs[0]!;
    const of = (pick: (r: RunResult) => number) => median(runs.map(pick));
    const selects = runs.flatMap((r) => r.selectMs);
    rows.push(
      `| ${first.cpu}x | ${first.size} | ${first.edges} | ${first.renderer} | ${of((r) => r.mountMs)} | ${of((r) => r.domElements)} | ${of((r) => r.drag.ms)} | ${of((r) => r.drag.fps)} | ${of((r) => r.drag.p95)} | ${of((r) => r.drag.over25)} | ${of((r) => r.wheelPan.ms)} | ${of((r) => r.wheelPan.fps)} | ${of((r) => r.zoom.ms)} | ${of((r) => r.zoom.fps)} | ${of((r) => r.zoom.p95)} | ${of((r) => r.zoom.max)} | ${of((r) => r.drag.longTaskMs + r.zoom.longTaskMs)} | ${first.renderer === "canvas" ? of((r) => r.drag.drawP95) : "n/a"} | ${median(selects)} | ${round(Math.max(...selects))} |`,
    );
  }
  return rows.join("\n");
}

const settings = await commands.benchSettings();

describe("learn map renderer: @xyflow/react vs Canvas 2D", () => {
  afterAll(async () => {
    await commands.benchThrottle(1);
    const table = summarize();
    const json = JSON.stringify(
      {
        when: new Date().toISOString(),
        userAgent: navigator.userAgent,
        devicePixelRatio: window.devicePixelRatio,
        gpu: gpuRenderer(),
        viewport: { width: WIDTH, height: HEIGHT },
        seed: SEED,
        settings,
        results,
      },
      null,
      2,
    );
    const file = await commands.benchWrite(json, table);
    console.log(`\n${table}\n`);
    if (file) console.log(`results: ${file} and its .md table`);
    else console.log(json);
  });

  for (const cpu of settings.throttles) {
    for (const size of settings.sizes) {
      test(`${size} nodes at ${cpu}x CPU`, async () => {
        const graph = buildBenchGraph(size, SEED);
        await commands.benchThrottle(cpu);
        try {
          // Warm-up mounts both once so module compilation lands outside the timed rounds.
          if (cpu === settings.throttles[0] && size === settings.sizes[0]) {
            await runOnce("xyflow", buildBenchGraph(20, SEED), cpu, -1);
            await runOnce("canvas", buildBenchGraph(20, SEED), cpu, -1);
            results.length = 0;
          }
          for (let r = 0; r < settings.rounds; r++) {
            const order: Renderer[] = r % 2 === 0 ? ["xyflow", "canvas"] : ["canvas", "xyflow"];
            for (const renderer of order) await runOnce(renderer, graph, cpu, r);
          }
        } finally {
          await commands.benchThrottle(1);
        }
      });
    }
  }
});
