import { describe, expect, it, vi } from "vite-plus/test";

import "../../index.css";
import { fireLearnConfetti, resolveTokenHex } from "./learnRewards";

const confetti = vi.hoisted(() => ({
  calls: [] as Array<{ readonly origin?: { readonly x: number; readonly y: number } }>,
}));
vi.mock("canvas-confetti", () => ({
  default: (options: { readonly origin?: { readonly x: number; readonly y: number } }) => {
    confetti.calls.push(options);
    return Promise.resolve();
  },
}));

function withToken(name: string, value: string) {
  document.documentElement.style.setProperty(name, value);
  return { [Symbol.dispose]: () => document.documentElement.style.removeProperty(name) };
}

describe("resolveTokenHex", () => {
  it("rasterizes an oklch theme token to six-digit hex", () => {
    using _token = withToken("--learn-test-color", "oklch(0.488 0.217 264)");
    const [hex] = resolveTokenHex(["--learn-test-color"], ["#000001"]);
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(hex).not.toBe("#000001");
    // oklch hue 264 is a saturated blue.
    const [r, , b] = [1, 3, 5].map((at) => Number.parseInt(hex?.slice(at, at + 2) ?? "", 16));
    expect(b).toBeGreaterThan(r ?? 255);
  });

  it("resolves the app's own primary token", () => {
    expect(resolveTokenHex(["--primary"], ["#000001"])[0]).toMatch(/^#(?!000001)[0-9a-f]{6}$/);
  });

  it("falls back for an unset or invalid token", () => {
    using _token = withToken("--learn-test-invalid", "not-a-color");
    const children = document.body.childElementCount;
    expect(
      resolveTokenHex(["--learn-test-missing", "--learn-test-invalid"], ["#abcdef", "#123456"]),
    ).toEqual(["#abcdef", "#123456"]);
    // The probe is removed again.
    expect(document.body.childElementCount).toBe(children);
  });
});

describe("fireLearnConfetti", () => {
  it("bursts mid-window when the completion square is scrolled out of view", async () => {
    const square = document.createElement("div");
    square.dataset.learnCompletionSquare = "";
    Object.assign(square.style, {
      position: "fixed",
      left: "10px",
      top: `${window.innerHeight + 400}px`,
      width: "20px",
      height: "20px",
    });
    document.body.append(square);
    try {
      confetti.calls.length = 0;
      fireLearnConfetti();
      await expect.poll(() => confetti.calls.length).toBe(1);
      expect(confetti.calls[0]?.origin).toEqual({ x: 0.5, y: 0.4 });

      square.style.top = "10px";
      fireLearnConfetti();
      await expect.poll(() => confetti.calls.length).toBe(2);
      expect(confetti.calls[1]?.origin?.y).toBeCloseTo(20 / window.innerHeight);
    } finally {
      square.remove();
    }
  });
});
