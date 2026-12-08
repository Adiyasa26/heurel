import { assert, describe, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { readAccessibleWindowContextWithApp } from "./SnapShotAccessibility.ts";

const bounds = { x: 100, y: 200, width: 800, height: 600 };

function makeApp() {
  const window = {
    role: "window",
    name: "Budget.xlsx - Excel",
    bounds,
    tree: async () => ({ name: "Budget.xlsx - Excel", children: [{ name: "B2", children: [] }] }),
    children: async () => [
      {
        role: "cell",
        name: "B2",
        bounds: { ...bounds, width: 80, height: 20 },
        children: async () => [],
      },
    ],
  };
  const byPid = vi.fn(async () => ({ children: async () => [window] }));
  // T3 Code's overlay holds the foreground while the learner presses Check.
  const foreground = vi.fn(async () => ({ pid: 1, children: async () => [] }));
  const App = { byPid, foreground, list: vi.fn(async () => []) } as unknown as Parameters<
    typeof readAccessibleWindowContextWithApp
  >[0];
  return { App, byPid, foreground };
}

const request = {
  active: { title: "Budget.xlsx - Excel", bounds, owner: { processId: 4242 } },
  platform: "win32" as const,
  sourceTitle: "Budget.xlsx - Excel",
  imageSize: { width: 1_600, height: 1_200 },
};

describe("readAccessibleWindowContextWithApp", () => {
  it("reads a background window by pid when Learn asks for a pid lookup", async () => {
    const { App, byPid, foreground } = makeApp();

    const context = await readAccessibleWindowContextWithApp(App, {
      ...request,
      windowLookup: "pid",
    });

    assert.include(context?.accessibleText ?? "", "B2");
    assert.deepEqual(byPid.mock.calls, [[4242, { timeout: 0 }]]);
    assert.lengthOf(foreground.mock.calls, 0);
  });

  it("keeps SnapShot's foreground guard by default on Windows", async () => {
    const { App, byPid, foreground } = makeApp();

    assert.isUndefined(await readAccessibleWindowContextWithApp(App, request));
    assert.lengthOf(foreground.mock.calls, 1);
    assert.lengthOf(byPid.mock.calls, 0);
  });
});
