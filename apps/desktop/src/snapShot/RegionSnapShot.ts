// oxlint-disable effecttsgo/global-timers -- Child-process deadlines run outside Effect fibers.
// oxlint-disable effecttsgo/node-builtin-import -- This desktop-only helper owns a Node child process.
import * as NodeChildProcess from "node:child_process";

import * as Electron from "electron";

import type { ActiveWindow } from "./ActiveWindow.ts";

const CAPTURE_TIMEOUT_MS = 15_000;
/** Hard upper bound for waiting on DwmFlush in the capture worker so RDP/stalls never hang capture. */
export const DWM_FLUSH_MAX_WAIT_MS = 50;
export const DEFAULT_DWM_FLUSH_COUNT = 2;

export type RegionSnapShotRequest =
  | { readonly region: Electron.Rectangle }
  | {
      readonly type: "dwm-flush";
      readonly count?: number;
      readonly maxWaitMs?: number;
    };
export type RegionSnapShotResult =
  | {
      readonly type: "result";
      readonly width: number;
      readonly height: number;
      readonly png: string;
    }
  | { readonly type: "flushed" }
  | { readonly type: "error"; readonly message: string };

export type RegionSnapShotSource = {
  readonly appIcon?: Electron.NativeImage;
  readonly name: string;
};

export type RegionSnapShotChild = {
  readonly send: (request: RegionSnapShotRequest) => void;
  readonly onMessage: (listener: (message: unknown) => void) => void;
  readonly onExit: (listener: () => void) => void;
  readonly kill: () => void;
};

function forkRegionSnapShotChild(workerPath: string): RegionSnapShotChild {
  const child = NodeChildProcess.fork(workerPath, [], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    execArgv: [],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  });
  return {
    send: (request) => child.send(request),
    onMessage: (listener) => child.on("message", listener),
    onExit: (listener) => {
      child.once("exit", listener);
      child.once("error", listener);
    },
    kill: () => child.kill(),
  };
}

export type RegionSnapShotFlushOptions = {
  readonly count?: number;
  readonly maxWaitMs?: number;
};

export type RegionSnapShotProcess = {
  readonly alive: boolean;
  readonly capture: (
    region: Electron.Rectangle,
  ) => Promise<{ width: number; height: number; png: Buffer }>;
  readonly flushDwm?: (options?: RegionSnapShotFlushOptions) => Promise<void>;
  readonly close: () => void;
};

export function startRegionSnapShotProcess(
  workerPath: string,
  fork: (workerPath: string) => RegionSnapShotChild = forkRegionSnapShotChild,
): RegionSnapShotProcess {
  let child: RegionSnapShotChild;
  try {
    child = fork(workerPath);
  } catch {
    return {
      alive: false,
      capture: () => Promise.reject(new Error("Windows window capture is unavailable.")),
      flushDwm: () => Promise.resolve(),
      close: () => undefined,
    };
  }
  const ready = Promise.withResolvers<void>();
  const result = Promise.withResolvers<{ width: number; height: number; png: Buffer }>();
  let pendingFlush: PromiseWithResolvers<void> | undefined;
  let settled = false;
  const resolvePendingFlush = () => {
    const current = pendingFlush;
    pendingFlush = undefined;
    current?.resolve();
  };
  const finish = (error?: Error, value?: { width: number; height: number; png: Buffer }) => {
    if (settled) return;
    settled = true;
    ready.resolve();
    resolvePendingFlush();
    if (value) result.resolve(value);
    else result.reject(error ?? new Error("Windows window capture failed."));
    child.kill();
  };
  child.onMessage((message) => {
    if (message === "ready") {
      ready.resolve();
      return;
    }
    const response = message as RegionSnapShotResult;
    if (response.type === "flushed") {
      resolvePendingFlush();
      return;
    }
    if (response.type === "error") finish(new Error(response.message));
    else if (response.type === "result") {
      finish(undefined, {
        width: response.width,
        height: response.height,
        png: Buffer.from(response.png, "base64"),
      });
    }
  });
  child.onExit(() => finish(new Error("Windows window capture helper exited.")));
  void result.promise.catch(() => undefined);

  return {
    get alive() {
      return !settled;
    },
    capture: async (region) => {
      if (settled) throw new Error("Windows window capture helper already used.");
      const timeout = setTimeout(
        () => finish(new Error("Windows window capture timed out. Try again.")),
        CAPTURE_TIMEOUT_MS,
      );
      timeout.unref();
      try {
        await ready.promise;
        if (settled) return await result.promise;
        child.send({ region });
        return await result.promise;
      } finally {
        clearTimeout(timeout);
      }
    },
    flushDwm: async (options) => {
      if (settled) return;
      const maxWaitMs = Math.max(
        1,
        Math.min(options?.maxWaitMs ?? DWM_FLUSH_MAX_WAIT_MS, DWM_FLUSH_MAX_WAIT_MS),
      );
      const count = options?.count ?? DEFAULT_DWM_FLUSH_COUNT;
      let timedOut = false;
      const deadline = Promise.withResolvers<void>();
      const timeout = setTimeout(() => {
        timedOut = true;
        deadline.resolve();
      }, maxWaitMs);
      timeout.unref();
      let flush: PromiseWithResolvers<void> | undefined;
      try {
        await Promise.race([ready.promise, deadline.promise]);
        if (timedOut || settled) return;
        flush = Promise.withResolvers<void>();
        pendingFlush = flush;
        child.send({ type: "dwm-flush", count, maxWaitMs });
        await Promise.race([flush.promise, deadline.promise]);
      } catch {
        // Degrade cleanly if the child process exits or cannot accept IPC.
      } finally {
        clearTimeout(timeout);
        if (flush !== undefined && pendingFlush === flush) pendingFlush = undefined;
      }
    },
    close: () => finish(new Error("Windows window capture cancelled.")),
  };
}

export type RegionSnapShotPool = {
  readonly warm: () => void;
  readonly cool: () => void;
  readonly capture: (
    region: Electron.Rectangle,
  ) => Promise<{ width: number; height: number; png: Buffer }>;
  /** Flushes DWM inside the warm child process, bounded to `<= 50 ms` and degrading cleanly. */
  readonly flushDwm: (options?: RegionSnapShotFlushOptions) => Promise<void>;
  readonly close: () => void;
};

export function makeRegionSnapShotPool(
  workerPath: string,
  start: (workerPath: string) => RegionSnapShotProcess = startRegionSnapShotProcess,
): RegionSnapShotPool {
  let standby: RegionSnapShotProcess | undefined;
  let inFlight: RegionSnapShotProcess | undefined;
  let closed = false;
  let keepWarm = true;
  const warm = () => {
    if (closed) return;
    keepWarm = true;
    if (standby?.alive) return;
    standby = start(workerPath);
  };
  const cool = () => {
    keepWarm = false;
    standby?.close();
    standby = undefined;
  };
  return {
    warm,
    cool,
    capture: async (region) => {
      if (closed) throw new Error("Windows window capture is unavailable.");
      if (inFlight?.alive) {
        throw new Error("Windows window capture is still in progress. Try again.");
      }
      const current = standby?.alive ? standby : start(workerPath);
      standby = undefined;
      inFlight = current;
      try {
        return await current.capture(region);
      } finally {
        if (inFlight === current) inFlight = undefined;
        if (keepWarm) warm();
      }
    },
    flushDwm: async (options) => {
      if (closed) return;
      const worker = standby?.alive ? standby : start(workerPath);
      if (worker.alive && standby === undefined) standby = worker;
      await worker.flushDwm?.(options).catch(() => undefined);
    },
    close: () => {
      closed = true;
      cool();
      inFlight?.close();
    },
  };
}

export async function captureRegionWindowSnapshot(
  pool: Pick<RegionSnapShotPool, "capture">,
  active: ActiveWindow,
  maxSize: Electron.Size,
): Promise<{ readonly source: RegionSnapShotSource; readonly png: Buffer }> {
  const shot = await pool.capture(active.bounds);
  const scale = Math.min(maxSize.width / shot.width, maxSize.height / shot.height, 1);
  const png =
    scale < 1
      ? Electron.nativeImage
          .createFromBuffer(shot.png)
          .resize({
            width: Math.max(1, Math.round(shot.width * scale)),
            height: Math.max(1, Math.round(shot.height * scale)),
            quality: "best",
          })
          .toPNG()
      : shot.png;
  return {
    source: {
      name: active.title.trim() || active.owner.name.trim() || "Window",
    },
    png,
  };
}
