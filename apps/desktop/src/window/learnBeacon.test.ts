import { afterEach, assert, beforeEach, describe, it } from "@effect/vitest";
import type * as Electron from "electron";
import { vi } from "vite-plus/test";

import {
  LEARN_BEACON_IDLE_DESTROY_MS,
  LEARN_BEACON_VISIBLE_MS,
  learnBeaconHtml,
  makeLearnBeacon,
} from "./learnBeacon.ts";

function makeFakeBeaconWindow(options: Electron.BrowserWindowConstructorOptions) {
  let visible = false;
  let destroyed = false;
  let bounds = {
    x: options.x ?? 0,
    y: options.y ?? 0,
    width: options.width ?? 0,
    height: options.height ?? 0,
  };
  const loadURL = vi.fn((_url: string) => Promise.resolve());
  const fake = {
    options,
    loadURL,
    setIgnoreMouseEvents: vi.fn(),
    setContentProtection: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    showInactive: vi.fn(() => {
      visible = true;
    }),
    hide: vi.fn(() => {
      visible = false;
    }),
    destroy: vi.fn(() => {
      destroyed = true;
      visible = false;
    }),
    setBounds: vi.fn((next: typeof bounds) => {
      bounds = next;
    }),
  };
  const window = {
    ...fake,
    isVisible: () => visible,
    isDestroyed: () => destroyed,
    getBounds: () => bounds,
    on: vi.fn(),
  } as unknown as Electron.BrowserWindow;
  return { fake, window };
}

const PRIMARY = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } };
const SECONDARY = { id: 2, bounds: { x: 1920, y: 0, width: 1280, height: 720 } };
const RING = { x: 300, y: 200, width: 120, height: 40 };

describe("learnBeacon", () => {
  let created: Array<ReturnType<typeof makeFakeBeaconWindow>>;
  const createWindow = (options: Electron.BrowserWindowConstructorOptions) => {
    const record = makeFakeBeaconWindow(options);
    created.push(record);
    return record.window;
  };

  beforeEach(() => {
    created = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates one click-through, unfocusable, capture-hidden window per display", async () => {
    const beacon = makeLearnBeacon({ createWindow });
    assert.equal(created.length, 0);

    assert.isTrue(beacon.show(RING, PRIMARY));
    assert.equal(created.length, 1);
    const [record] = created;
    assert.deepInclude(record!.fake.options, {
      ...PRIMARY.bounds,
      transparent: true,
      frame: false,
      focusable: false,
      skipTaskbar: true,
      show: false,
    });
    // No `{ forward: true }`: the ring never hears the pointer at all.
    assert.deepEqual(record!.fake.setIgnoreMouseEvents.mock.calls, [[true]]);
    assert.deepEqual(record!.fake.setContentProtection.mock.calls, [[true]]);
    assert.deepEqual(record!.fake.setAlwaysOnTop.mock.calls, [[true, "screen-saver"]]);
    await vi.advanceTimersByTimeAsync(0);
    assert.equal(record!.fake.showInactive.mock.calls.length, 1);

    // The ring sits relative to its display; a second display gets its own window.
    beacon.show({ ...RING, x: 2000 }, SECONDARY);
    assert.equal(created.length, 2);
    assert.include(
      decodeURIComponent(String(created[1]!.fake.loadURL.mock.calls[0]![0])),
      "left:80px",
    );
    // Back on the first display, its window is reused.
    beacon.show(RING, PRIMARY);
    assert.equal(created.length, 2);
    beacon.dispose();
  });

  it("hides after 2 s through one timer and destroys the idle windows after 60 s", async () => {
    const beacon = makeLearnBeacon({ createWindow });
    beacon.show(RING, PRIMARY);
    await vi.advanceTimersByTimeAsync(0);
    assert.equal(vi.getTimerCount(), 1);

    // A second ring restarts the one timer rather than stacking another.
    await vi.advanceTimersByTimeAsync(LEARN_BEACON_VISIBLE_MS - 500);
    beacon.show(RING, PRIMARY);
    assert.equal(vi.getTimerCount(), 1);
    await vi.advanceTimersByTimeAsync(LEARN_BEACON_VISIBLE_MS - 1);
    assert.equal(created[0]!.fake.hide.mock.calls.length, 1); // hidden before reloading the ring
    await vi.advanceTimersByTimeAsync(1);
    assert.equal(created[0]!.fake.hide.mock.calls.length, 2);
    assert.isFalse(created[0]!.window.isDestroyed());
    assert.equal(vi.getTimerCount(), 1);

    await vi.advanceTimersByTimeAsync(LEARN_BEACON_IDLE_DESTROY_MS);
    assert.isTrue(created[0]!.window.isDestroyed());
    assert.equal(vi.getTimerCount(), 0);

    // A later ring lazily makes a fresh window.
    beacon.show(RING, PRIMARY);
    assert.equal(created.length, 2);
    beacon.dispose();
    assert.isTrue(created[1]!.window.isDestroyed());
    assert.equal(vi.getTimerCount(), 0);
  });

  it("never shows a ring a newer one replaced while it loaded", async () => {
    const beacon = makeLearnBeacon({ createWindow });
    beacon.show(RING, PRIMARY);
    beacon.dispose();
    await vi.advanceTimersByTimeAsync(0);
    assert.equal(created[0]!.fake.showInactive.mock.calls.length, 0);
  });

  it("draws a static ring with one fade, and none under reduced motion", () => {
    const html = learnBeaconHtml(RING);
    assert.include(html, "left:300px;top:200px;width:120px;height:40px");
    assert.equal(html.match(/animation:/g)?.length, 2);
    assert.include(html, "forwards");
    assert.notInclude(html, "infinite");
    assert.match(html, /@media \(prefers-reduced-motion:reduce\)\{#ring\{animation:none\}\}/);
  });
});
