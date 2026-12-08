import { describe, expect, it } from "vite-plus/test";

import { learnLookImageSize } from "./learnLookImage";

const measured = { width: 200, height: 100 };

describe("learnLookImageSize", () => {
  it("prefers the size the current URL loaded at", () => {
    expect(learnLookImageSize("a", { url: "a", width: 400, height: 300 }, measured)).toEqual({
      width: 400,
      height: 300,
    });
  });

  it("ignores a size loaded from another URL, as after a refresh or cell recycle", () => {
    expect(learnLookImageSize("b", { url: "a", width: 400, height: 300 }, measured)).toEqual(
      measured,
    );
    expect(learnLookImageSize(null, { url: "a", width: 400, height: 300 }, null)).toBeNull();
  });

  it("never yields a zero side, which would divide the aspect ratio by zero", () => {
    expect(learnLookImageSize("a", { url: "a", width: 0, height: 0 }, measured)).toEqual(measured);
    expect(learnLookImageSize("a", { url: "a", width: 400, height: 0 }, null)).toBeNull();
    expect(learnLookImageSize("a", null, { width: 200, height: 0 })).toBeNull();
  });
});
