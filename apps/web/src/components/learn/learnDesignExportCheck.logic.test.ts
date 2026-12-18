import { describe, expect, it } from "vite-plus/test";

import { checkDesignExport, designExportTargets } from "./learnDesignExportCheck.logic";

const button = designExportTargets.button;
const svg = (attrs: string) =>
  `<?xml version="1.0"?>\n<!-- Figma --><svg ${attrs} xmlns="http://www.w3.org/2000/svg"><rect/></svg>`;

describe("checkDesignExport", () => {
  it.each([
    ['width="280" height="48" viewBox="0 0 280 48"', { kind: "match", width: 280, height: 48 }],
    ["viewBox='0,0,280,48'", { kind: "match", width: 280, height: 48 }],
    [
      'width="280px" height="48 PX" viewBox="0 0 280 48"',
      { kind: "match", width: 280, height: 48 },
    ],
    ['width="2.8e2" height="48."', { kind: "match", width: 280, height: 48 }],
    ['width="48" height="280" viewBox="0 0 48 280"', { kind: "swapped", width: 48, height: 280 }],
    ['width="280.4" height="48"', { kind: "fractional", width: 280.4, height: 48 }],
    ['width="288" height="56"', { kind: "padded", width: 288, height: 56 }],
    ['width="280" height="56"', { kind: "padded", width: 280, height: 56 }],
    ['width="284" height="48"', { kind: "padded", width: 284, height: 48 }],
    ['width="360" height="48"', { kind: "padded", width: 360, height: 48 }],
    ['width="361" height="48"', { kind: "mismatch", width: 361, height: 48 }],
    ['width="288" height="40"', { kind: "mismatch", width: 288, height: 40 }],
    ['width="390" height="844"', { kind: "mismatch", width: 390, height: 844 }],
    ['width="560" height="96" viewBox="0 0 280 48"', { kind: "viewbox", width: 560, height: 96 }],
    ['width="100%" height="48"', { kind: "units", unit: "%" }],
    ['width="280" height="3em"', { kind: "units", unit: "em" }],
    ['width="auto" height="48" viewBox="0 0 280 48"', { kind: "no-size" }],
    ['width="-280" height="48"', { kind: "no-size" }],
    ['fill="none"', { kind: "no-size" }],
  ])("reads %s", (attrs, result) => {
    expect(checkDesignExport(svg(attrs), button)).toEqual(result);
  });

  it("rejects files whose root is not svg", () => {
    expect(checkDesignExport("\u0089PNG", button).kind).toBe("not-svg");
    expect(checkDesignExport('<html><svg width="280" height="48"></svg></html>', button).kind).toBe(
      "not-svg",
    );
  });
});
