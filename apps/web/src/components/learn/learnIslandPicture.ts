import {
  frameLearnIsland,
  type LearnIslandInks,
  type LearnIslandSketch,
  paintLearnIsland,
} from "./learnIslandPaint";

export interface LearnIslandJob {
  readonly sketch: LearnIslandSketch;
  readonly inks: LearnIslandInks;
  readonly size: number;
  readonly density: number;
}

/** A compressed picture, because fifty open bitmaps would take a hundred megabytes. WebP is a
 * seventh of the size and takes six times as long. */
export function paintLearnIslandPicture({
  density,
  inks,
  size,
  sketch,
}: LearnIslandJob): Promise<Blob> {
  const { height, width } = frameLearnIsland(sketch, size);
  const canvas = new OffscreenCanvas(Math.ceil(width * density), Math.ceil(height * density));
  paintLearnIsland(canvas.getContext("2d")!, sketch, inks, size, density);
  return canvas.convertToBlob({ type: "image/png" });
}
