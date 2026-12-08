import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import {
  LEARN_CAPTURE_SHIELD_DWM_FLUSH_COUNT,
  LEARN_CAPTURE_SHIELD_DWM_FLUSH_MAX_WAIT_MS,
  makeLearnCaptureShield,
  type LearnShieldWindow,
} from "./learnCaptureShield.ts";

function makeFakeShieldWindow(
  label: string,
  events: string[],
  options?: {
    readonly initialOpacity?: number;
    readonly visible?: boolean;
    readonly onExecuteJs?: (code: string) => Promise<unknown>;
  },
) {
  let destroyed = false;
  let opacity = options?.initialOpacity ?? 1;
  const setContentProtection = vi.fn((enable: boolean) => {
    events.push(`${label}:contentProtection:${String(enable)}`);
  });
  const setOpacity = vi.fn((next: number) => {
    opacity = next;
    events.push(`${label}:opacity:${String(next)}`);
  });
  const executeJavaScript = vi.fn(
    options?.onExecuteJs ??
      ((code: string) => {
        events.push(`${label}:exec:${code.includes("requestAnimationFrame") ? "raf2" : "other"}`);
        return Promise.resolve();
      }),
  );
  const window: LearnShieldWindow = {
    isDestroyed: () => destroyed,
    ...(options?.visible === undefined ? {} : { isVisible: () => options.visible === true }),
    setContentProtection,
    getOpacity: () => opacity,
    setOpacity,
    webContents: {
      isDestroyed: () => destroyed,
      executeJavaScript,
    },
  };
  return {
    window,
    setContentProtection,
    setOpacity,
    executeJavaScript,
    get opacity() {
      return opacity;
    },
    destroy: () => {
      destroyed = true;
    },
  };
}

describe("learnCaptureShield", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("ref-counts multiple owners and restores Windows content protection only when count returns to 0", async () => {
    const events: string[] = [];
    const notch = makeFakeShieldWindow("notch", events);
    const tutor = makeFakeShieldWindow("tutor", events);
    const flushDwm = vi.fn(
      async (opts?: { readonly count?: number; readonly maxWaitMs?: number }) => {
        events.push(`dwmFlush:${String(opts?.count)}:${String(opts?.maxWaitMs)}`);
      },
    );
    const shield = makeLearnCaptureShield({
      platform: "win32",
      getWindows: () => [notch.window, tutor.window],
      flushDwm,
    });

    // Idempotent user toggle sets contentProtection without flushing DWM.
    await shield.acquire("user-hide-from-recordings");
    await shield.acquire("user-hide-from-recordings");
    assert.equal(shield.activeOwnerCount(), 1);
    assert.isTrue(shield.hasOwner("user-hide-from-recordings"));
    assert.equal(flushDwm.mock.calls.length, 0);
    assert.deepEqual(notch.setContentProtection.mock.calls, [[true]]);
    assert.deepEqual(tutor.setContentProtection.mock.calls, [[true]]);

    // Region capture adds a second owner and flushes DWM x2.
    await shield.acquire("region-capture");
    assert.equal(shield.activeOwnerCount(), 2);
    assert.equal(flushDwm.mock.calls.length, 1);
    assert.deepEqual(flushDwm.mock.calls[0]?.[0], {
      count: LEARN_CAPTURE_SHIELD_DWM_FLUSH_COUNT,
      maxWaitMs: LEARN_CAPTURE_SHIELD_DWM_FLUSH_MAX_WAIT_MS,
    });

    // Releasing region-capture keeps protection active while user-hide-from-recordings remains.
    shield.release("region-capture");
    assert.equal(shield.activeOwnerCount(), 1);
    assert.deepEqual(notch.setContentProtection.mock.calls, [[true]]);
    assert.deepEqual(tutor.setContentProtection.mock.calls, [[true]]);

    // Releasing the last owner restores contentProtection(false) cleanly and is idempotent.
    shield.release("user-hide-from-recordings");
    shield.release("user-hide-from-recordings");
    assert.equal(shield.activeOwnerCount(), 0);
    assert.deepEqual(notch.setContentProtection.mock.calls, [[true], [false]]);
    assert.deepEqual(tutor.setContentProtection.mock.calls, [[true], [false]]);
    assert.equal(vi.getTimerCount(), 0);
  });

  it("enforces Windows setContentProtection(true) before DwmFlush x2 and caps stalled flushes at <= 50 ms", async () => {
    const events: string[] = [];
    const notch = makeFakeShieldWindow("notch", events);
    const flushDwm = vi.fn((opts?: { readonly count?: number; readonly maxWaitMs?: number }) => {
      events.push(`dwmFlush:x${String(opts?.count)}:${String(opts?.maxWaitMs)}ms`);
      return new Promise<void>(() => undefined);
    });
    const shield = makeLearnCaptureShield({
      platform: "win32",
      getWindows: () => [notch.window],
      flushDwm,
      // Even if a caller asks for more than 50 ms, the shield enforces <= 50 ms.
      dwmFlushMaxWaitMs: 250,
    });

    let done = false;
    const pending = shield.acquire("region-capture").then(() => {
      done = true;
    });

    // Content protection runs strictly before DwmFlush.
    assert.deepEqual(events, ["notch:contentProtection:true", "dwmFlush:x2:50ms"]);
    await vi.advanceTimersByTimeAsync(49);
    assert.isFalse(done);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    assert.isTrue(done);
    assert.equal(vi.getTimerCount(), 0);

    shield.release("region-capture");
    assert.deepEqual(events, [
      "notch:contentProtection:true",
      "dwmFlush:x2:50ms",
      "notch:contentProtection:false",
    ]);
  });

  it("degrades cleanly on Windows when DwmFlush throws or is unavailable", async () => {
    const events: string[] = [];
    const notch = makeFakeShieldWindow("notch", events);
    const shield = makeLearnCaptureShield({
      platform: "win32",
      getWindows: () => [notch.window],
      flushDwm: () => Promise.reject(new Error("dwmapi unavailable")),
    });

    await shield.withOwner("region-capture", async () => {
      assert.isTrue(shield.hasOwner("region-capture"));
    });
    assert.equal(shield.activeOwnerCount(), 0);
    assert.deepEqual(notch.setContentProtection.mock.calls, [[true], [false]]);
    assert.equal(vi.getTimerCount(), 0);
  });

  it("hides macOS overlay windows with setOpacity(0) + two rAFs during region capture and restores exact opacity", async () => {
    const events: string[] = [];
    const notch = makeFakeShieldWindow("notch", events, { initialOpacity: 0.9 });
    const rail = makeFakeShieldWindow("rail", events, { initialOpacity: 1 });
    let rafCalls = 0;
    const shield = makeLearnCaptureShield({
      platform: "darwin",
      getWindows: () => [notch.window, rail.window],
      waitMacAnimationFrames: async (windows) => {
        rafCalls += 1;
        events.push(`mac-raf-start:${String(windows.length)}`);
        await Promise.resolve();
        await Promise.resolve();
        events.push("mac-raf-done");
      },
    });

    // User hide-from-recordings enables content protection without making the window invisible.
    await shield.acquire("user-hide-from-recordings");
    assert.equal(notch.opacity, 0.9);
    assert.equal(rail.opacity, 1);
    assert.equal(rafCalls, 0);

    // Region capture sets opacity(0) before waiting 2 rAFs.
    await shield.acquire("region-capture");
    assert.equal(notch.opacity, 0);
    assert.equal(rail.opacity, 0);
    assert.equal(rafCalls, 1);
    assert.deepEqual(events, [
      "notch:contentProtection:true",
      "rail:contentProtection:true",
      "notch:opacity:0",
      "rail:opacity:0",
      "mac-raf-start:2",
      "mac-raf-done",
    ]);

    // Releasing region-capture restores exact previous opacity while preserving content protection.
    shield.release("region-capture");
    assert.equal(notch.opacity, 0.9);
    assert.equal(rail.opacity, 1);
    assert.deepEqual(notch.setContentProtection.mock.calls, [[true]]);

    // Releasing the final owner restores contentProtection(false).
    shield.release("user-hide-from-recordings");
    assert.deepEqual(notch.setContentProtection.mock.calls, [[true], [false]]);
    assert.deepEqual(rail.setContentProtection.mock.calls, [[true], [false]]);
    assert.equal(vi.getTimerCount(), 0);
  });

  it("uses webContents requestAnimationFrame twice by default on macOS and releases in withOwner finally on error", async () => {
    const events: string[] = [];
    const notch = makeFakeShieldWindow("notch", events);
    const shield = makeLearnCaptureShield({
      platform: "darwin",
      getWindows: () => [notch.window],
    });

    let caught: unknown;
    try {
      await shield.withOwner("region-capture", async () => {
        throw new Error("boom");
      });
    } catch (error) {
      caught = error;
    }

    assert.instanceOf(caught, Error);
    assert.equal(shield.activeOwnerCount(), 0);
    assert.deepEqual(events, [
      "notch:contentProtection:true",
      "notch:opacity:0",
      "notch:exec:raf2",
      "notch:opacity:1",
      "notch:contentProtection:false",
    ]);
    assert.equal(vi.getTimerCount(), 0);
  });

  it("waits for frames on a visible macOS overlay window rather than a hidden one", async () => {
    const events: string[] = [];
    const hidden = makeFakeShieldWindow("hidden", events, { visible: false });
    const rail = makeFakeShieldWindow("rail", events, { visible: true });
    const shield = makeLearnCaptureShield({
      platform: "darwin",
      getWindows: () => [hidden.window, rail.window],
    });

    await shield.acquire("region-capture");
    assert.equal(hidden.executeJavaScript.mock.calls.length, 0);
    assert.equal(rail.executeJavaScript.mock.calls.length, 1);

    // With nothing visible, any live window still beats the blind timeout.
    shield.release("region-capture");
    const onlyHidden = makeLearnCaptureShield({
      platform: "darwin",
      getWindows: () => [hidden.window],
    });
    await onlyHidden.acquire("region-capture");
    assert.equal(hidden.executeJavaScript.mock.calls.length, 1);
    onlyHidden.release("region-capture");
    assert.equal(vi.getTimerCount(), 0);
  });

  it("syncs newly created windows while shielded and ignores destroyed windows on restore", async () => {
    const events: string[] = [];
    const notch = makeFakeShieldWindow("notch", events);
    const tutor = makeFakeShieldWindow("tutor", events);
    const windows = [notch.window];
    const shield = makeLearnCaptureShield({
      platform: "win32",
      getWindows: () => windows,
    });

    await shield.acquire("user-hide-from-recordings");
    windows.push(tutor.window);
    shield.syncWindow(tutor.window);
    assert.deepEqual(tutor.setContentProtection.mock.calls, [[true]]);

    notch.destroy();
    shield.release("user-hide-from-recordings");
    // Destroyed notch is skipped cleanly; live tutor is restored.
    assert.deepEqual(notch.setContentProtection.mock.calls, [[true]]);
    assert.deepEqual(tutor.setContentProtection.mock.calls, [[true], [false]]);
  });
});
