// oxlint-disable effecttsgo/global-date -- Child worker bounds DwmFlush outside an Effect runtime.
// Isolate native screenshot crashes, stalls, and DwmFlush calls in a Node-mode child.
import {
  DEFAULT_DWM_FLUSH_COUNT,
  DWM_FLUSH_MAX_WAIT_MS,
  type RegionSnapShotRequest,
  type RegionSnapShotResult,
} from "./RegionSnapShot.ts";

process.once("disconnect", () => process.exit(0));

// oxlint-disable-next-line heurel/no-global-process-runtime -- Standalone child worker runs outside an Effect runtime.
const IS_WINDOWS = process.platform === "win32";

let dwmApiPromise: Promise<(() => void) | null> | undefined;

function loadDwmFlush(): Promise<(() => void) | null> {
  if (!IS_WINDOWS) return Promise.resolve(null);
  dwmApiPromise ??= import("ffi-rs")
    .then(({ DataType, load, open }) => {
      const dwmapi = "heurel-region-dwmapi";
      open({ library: dwmapi, path: "dwmapi.dll" });
      return () => {
        load({
          library: dwmapi,
          funcName: "DwmFlush",
          retType: DataType.I32,
          paramsType: [],
          paramsValue: [],
        });
      };
    })
    .catch(() => null);
  return dwmApiPromise;
}

async function runDwmFlush(count: number, maxWaitMs: number): Promise<void> {
  if (!IS_WINDOWS || count <= 0) return;
  const boundMs = Math.max(1, Math.min(maxWaitMs, DWM_FLUSH_MAX_WAIT_MS));
  const deadline = Date.now() + boundMs;
  const flush = await loadDwmFlush();
  if (flush === null) return;
  for (let i = 0; i < count; i += 1) {
    if (Date.now() >= deadline) break;
    try {
      flush();
    } catch {
      return;
    }
  }
}

async function start() {
  const imported = await import("@crowecawcaw/xa11y");
  const xa11y = (imported as unknown as { readonly default?: typeof imported }).default ?? imported;
  let handledCapture = false;
  process.on("message", (request: RegionSnapShotRequest) => {
    if ("type" in request) {
      if (request.type === "dwm-flush") {
        void runDwmFlush(
          request.count ?? DEFAULT_DWM_FLUSH_COUNT,
          request.maxWaitMs ?? DWM_FLUSH_MAX_WAIT_MS,
        ).finally(() => {
          process.send?.({ type: "flushed" } satisfies RegionSnapShotResult);
        });
      }
      return;
    }
    if (handledCapture) return;
    handledCapture = true;
    void xa11y
      .screenshot({ region: request.region })
      .then((shot) => {
        const result: RegionSnapShotResult = {
          type: "result",
          width: shot.width,
          height: shot.height,
          png: shot.toPng().toString("base64"),
        };
        process.send?.(result);
      })
      .catch((error: unknown) => {
        process.send?.({
          type: "error",
          message: error instanceof Error ? error.message : "Windows window capture failed.",
        } satisfies RegionSnapShotResult);
      });
  });
  process.send?.("ready");
}

void start().catch((error: unknown) =>
  process.send?.({
    type: "error",
    message: error instanceof Error ? error.message : "Windows window capture failed.",
  } satisfies RegionSnapShotResult),
);
