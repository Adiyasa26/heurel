// oxlint-disable effecttsgo/node-builtin-import -- a Vitest config run by Node, outside the Effect runtime.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { playwright } from "vite-plus/test/browser-playwright";
import "vite-plus/test/config";
import type { BrowserCommandContext } from "vite-plus/test/node";

// Opt-in renderer benchmark; the web app's own config never includes this folder.
const VIEWPORT = { width: 1280, height: 800 };
// Headless Chromium defaults to SwiftShader, which rasterizes Canvas 2D on the main thread as no
// desktop Chrome or Electron with a GPU does; ask for the GPU unless LEARN_MAP_BENCH_GPU=0.
const LAUNCH_ARGS = [
  "--js-flags=--expose-gc",
  "--enable-precise-memory-info",
  ...(process.env.LEARN_MAP_BENCH_GPU !== "0"
    ? [
        "--enable-gpu",
        "--ignore-gpu-blocklist",
        "--enable-gpu-rasterization",
        "--use-angle=default",
      ]
    : []),
];
let cdp: Awaited<ReturnType<BrowserCommandContext["context"]["newCDPSession"]>> | undefined;

async function toPage(context: BrowserCommandContext, x: number, y: number) {
  const frame = await context.frame();
  const box = await (await frame.frameElement()).boundingBox();
  const innerWidth = await frame.evaluate(() => window.innerWidth);
  if (!box) throw new Error("benchmark iframe has no box");
  const scale = box.width / innerWidth;
  return { x: box.x + x * scale, y: box.y + y * scale, frame };
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  optimizeDeps: {
    include: [
      "react",
      "react-dom/client",
      "@xyflow/react",
      "d3-force",
      "d3-shape",
      "vite-plus/test/browser",
    ],
  },
  test: {
    include: ["*.browser-bench.tsx"],
    testTimeout: 60 * 60_000,
    hookTimeout: 120_000,
    api: { port: 24_317, strictPort: false },
    browser: {
      enabled: true,
      headless: true,
      viewport: VIEWPORT,
      provider: playwright({ launchOptions: { args: LAUNCH_ARGS } }),
      instances: [{ browser: "chromium" }],
      screenshotFailures: false,
      commands: {
        benchSettings: () => ({
          sizes: (process.env.LEARN_MAP_BENCH_SIZES ?? "20,100,300,1000")
            .split(",")
            .map(Number)
            .filter((size) => size > 0),
          rounds: Number(process.env.LEARN_MAP_BENCH_ROUNDS ?? 3),
          throttles: (process.env.LEARN_MAP_BENCH_CPU ?? "1,4")
            .split(",")
            .map(Number)
            .filter((rate) => rate >= 1),
        }),
        benchThrottle: async (context, rate: number) => {
          cdp ??= await context.context.newCDPSession(context.page);
          await cdp.send("Emulation.setCPUThrottlingRate", { rate });
        },
        // Inputs go back to back, each acknowledged by the renderer before the next, so a busy
        // main thread slows the gesture the way it slows a real pointer stream.
        benchDrag: async (context, from: [number, number], to: [number, number], steps: number) => {
          const start = await toPage(context, from[0], from[1]);
          const end = await toPage(context, to[0], to[1]);
          await context.page.mouse.move(start.x, start.y);
          await context.page.mouse.down();
          await context.page.mouse.move(end.x, end.y, { steps });
          await context.page.mouse.up();
        },
        benchWheel: async (
          context,
          at: [number, number],
          delta: [number, number],
          count: number,
          zoom: boolean,
        ) => {
          const point = await toPage(context, at[0], at[1]);
          await context.page.mouse.move(point.x, point.y);
          if (zoom) await context.page.keyboard.down("Control");
          for (let i = 0; i < count; i++) {
            await context.page.mouse.wheel(delta[0], delta[1]);
          }
          if (zoom) await context.page.keyboard.up("Control");
        },
        benchClick: async (context, at: [number, number]) => {
          const point = await toPage(context, at[0], at[1]);
          await context.page.mouse.click(point.x, point.y);
        },
        benchParkPointer: async (context) => {
          await context.page.mouse.move(-1, -1);
        },
        benchScreenshot: async (context, name: string) => {
          const dir = process.env.LEARN_MAP_BENCH_SHOTS;
          if (!dir) return;
          await NodeFSP.mkdir(dir, { recursive: true });
          await context.iframe
            .locator("body")
            .screenshot({ path: NodePath.join(dir, `${name}.png`) });
        },
        benchWrite: async (_context, json: string, table: string) => {
          const out = process.env.LEARN_MAP_BENCH_OUT;
          if (!out) return null;
          const file = NodePath.resolve(out);
          await NodeFSP.mkdir(NodePath.dirname(file), { recursive: true });
          await NodeFSP.writeFile(file, json);
          await NodeFSP.writeFile(file.replace(/(\.json)?$/, ".md"), `${table}\n`);
          return file;
        },
      },
    },
  },
});
