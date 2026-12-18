# Learn map renderer benchmark

Measures the Learn skill map drawn two ways in headless Chromium: by `@xyflow/react` (the former renderer) and by a Canvas 2D prototype that uses `d3-shape` for edges. The app now uses a separate Canvas 2D implementation with accessible HTML controls. These prototype measurements do not measure the app. It is opt-in: the web app's test config never includes this folder, so CI does not run it.

## Run

From `apps/web`:

```sh
LEARN_MAP_BENCH_OUT=<path>/learn-map.json \
  vp test run --config benchmarks/learn-map-renderer/vitest.config.ts \
  --browser.connectTimeout=240000 --maxWorkers=1
```

| Variable                 | Default           | Meaning                                                                                     |
| ------------------------ | ----------------- | ------------------------------------------------------------------------------------------- |
| `LEARN_MAP_BENCH_SIZES`  | `20,100,300,1000` | Node counts.                                                                                |
| `LEARN_MAP_BENCH_ROUNDS` | `3`               | Rounds per size. Renderers alternate order each round.                                      |
| `LEARN_MAP_BENCH_CPU`    | `1,4`             | CPU throttle rates (Chrome DevTools Protocol).                                              |
| `LEARN_MAP_BENCH_OUT`    | unset             | Raw JSON results file, plus a `.md` table of medians beside it. Without it both are logged. |
| `LEARN_MAP_BENCH_SHOTS`  | unset             | Folder for screenshots of each renderer at fit and after a selection, to check they match.  |
| `LEARN_MAP_BENCH_GPU`    | `1`               | `0` keeps headless Chromium on SwiftShader software raster.                                 |

The table holds per-cell medians across rounds. Keep result files outside the repo. A full default run takes about 13 minutes; close other heavy work first, since a busy machine moves every number.

## What it measures

Both renderers get the same graph: a layered prerequisite DAG from a seeded generator, placed by a seeded `d3-force` run, with `d3-shape` `linkVertical` paths. Both draw a status-colored token per node, a label under it, and every edge. Both start at the same fit view.

Per run, each renderer is mounted fresh in a 1200×720 host and driven with real Playwright input. Inputs go back to back, each acknowledged by the renderer before the next, so a slow main thread stretches the gesture as it would a real pointer stream:

- **mount**: from `render()` to the first frame after every node and edge is in place.
- **drag**: a 90-step pan drag from an empty spot.
- **wheel**: 60 wheel events (pan on scroll, as production).
- **zoom**: 60 Ctrl+wheel events, in then out.
- **select**: 8 clicks on visible tokens, timed from `pointerup` to the frame after the selection shows, plus Event Timing durations over its 16 ms floor.

Frames are `requestAnimationFrame` intervals. Blocking time comes from `longtask` entries: Long Animation Frame entries never report inside Vitest's iframe, though the raw JSON keeps them. The canvas also reports each draw's main-thread time. DOM element count is recorded after mount. The raw JSON also has JS heap growth after a forced GC, but it is only indicative: garbage from the previous mount can survive that GC, so the canvas often reads negative.

## Limits

- The React Flow nodes here are lighter than production `SkillTokenNode` (no tooltip, badge, icons or cluster groups), so treat this as a simplified baseline.
- The canvas skips what lies off screen; React Flow renders every element, as the old renderer did (`onlyRenderVisibleElements` is off).
- The canvas prototype has no keyboard navigation, focus, accessibility tree, text selection, context menu or hover; production would need a parallel DOM layer for those.
- Headless Chromium defaults to SwiftShader, which rasterizes Canvas 2D on the main thread. That costs the canvas what no desktop Chrome or Electron with a GPU pays, so the benchmark asks for the GPU and records the WebGL renderer it got in the JSON (`gpu`). If that names SwiftShader, canvas numbers are pessimistic.
- Frames are capped at 60 Hz, so frame times compare the renderers on one machine; they are not device numbers. CPU throttling slows the main thread only, not GPU raster or compositing.
