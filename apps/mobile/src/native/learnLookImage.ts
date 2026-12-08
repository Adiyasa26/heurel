export interface LearnLookImageSize {
  readonly width: number;
  readonly height: number;
}

/** A loaded image's natural size, keyed by the URL it loaded from. */
export interface LearnLookLoadedSize extends LearnLookImageSize {
  readonly url: string;
}

const hasArea = (size: LearnLookImageSize | null | undefined): size is LearnLookImageSize =>
  size != null && size.width > 0 && size.height > 0;

/**
 * The size the card lays its image out at: what `url` itself loaded at, else the size the snap
 * measured. A recycled cell's or a refreshed URL's earlier load never applies, nor a zero side.
 */
export function learnLookImageSize(
  url: string | null,
  loaded: LearnLookLoadedSize | null,
  measured: LearnLookImageSize | null | undefined,
): LearnLookImageSize | null {
  if (url !== null && loaded?.url === url && hasArea(loaded)) {
    return { width: loaded.width, height: loaded.height };
  }
  return hasArea(measured) ? measured : null;
}
