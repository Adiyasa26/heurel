import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  type LearnLook,
  type LearnLookBox,
  type ResolvedLearnLookBox,
  snapLearnLookToAccessibility,
} from "@t3tools/shared/learnLook";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, CrosshairIcon, ImageOffIcon } from "lucide-react";
import { createContext, type ReactNode, use, useState } from "react";

import { useAssetUrlState } from "~/assets/assetUrls";
import { Badge } from "~/components/ui/badge";
import { Kbd } from "~/components/ui/kbd";
import { Skeleton } from "~/components/ui/skeleton";
import { useQuietThreadProjection } from "~/state/entities";

import type { ExpandedImagePreview } from "../chat/ExpandedImagePreview";

import { learnTutorThreadImages } from "./learnThreadImages";

/** What a card's extra actions act on: the pointer, its box, and the image it measures against. */
export interface LearnLookTarget {
  readonly look: LearnLook;
  readonly resolved: ResolvedLearnLookBox;
  /** The encoded image's size, once known. */
  readonly imageSize: { readonly width: number; readonly height: number } | null;
  /** Whether the pointer first showed while its reply streamed, rather than from scrollback. */
  readonly arrivedLive: boolean;
}

/**
 * Extra actions a host mounts on every `learn-look` card below it, such as the desktop's
 * "Show me where" beacon. Null renders no action row.
 */
export const LearnLookActionsContext = createContext<
  ((target: LearnLookTarget) => ReactNode) | null
>(null);

const CROP_ASPECT = 2;
const MIN_ZOOM = 2;
const MAX_ZOOM = 3;
// The box keeps this share of the crop at most, so its edges stay in view around the highlight.
const BOX_FILL = 0.8;

interface CropLayout {
  readonly backgroundSize: string;
  readonly backgroundPosition: string;
  readonly highlight: LearnLookBox;
}

// Pointers first shown while their reply streamed, so a remounted card still knows it arrived live.
const liveLookKeys = new Set<string>();

function noteLiveLook(look: LearnLook | null, streaming: boolean): boolean {
  if (look === null) return false;
  const key = JSON.stringify([look.attachmentId, look.label, look.box]);
  if (streaming) liveLookKeys.add(key);
  return liveLookKeys.has(key);
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** A 2–3× crop centered on `box` in a `CROP_ASPECT` viewport, as CSS background geometry. */
function cropLayout(box: LearnLookBox, imageAspect: number): CropLayout {
  const [x0, y0, x1, y1] = box;
  const fitWidth = BOX_FILL / Math.max(x1 - x0, 1e-3);
  const fitHeight = (BOX_FILL * imageAspect) / (CROP_ASPECT * Math.max(y1 - y0, 1e-3));
  const zoom = clamp(Math.min(fitWidth, fitHeight), MIN_ZOOM, MAX_ZOOM);
  const visibleWidth = 1 / zoom;
  const visibleHeight = imageAspect / (zoom * CROP_ASPECT);
  const left = clamp((x0 + x1) / 2 - visibleWidth / 2, 0, Math.max(0, 1 - visibleWidth));
  const top = clamp((y0 + y1) / 2 - visibleHeight / 2, 0, Math.max(0, 1 - visibleHeight));
  const positionX = visibleWidth < 1 ? left / (1 - visibleWidth) : 0.5;
  const positionY = visibleHeight < 1 ? top / (1 - visibleHeight) : 0.5;
  return {
    backgroundSize: `${zoom * 100}% auto`,
    backgroundPosition: `${positionX * 100}% ${positionY * 100}%`,
    highlight: [
      (x0 - left) / visibleWidth,
      (y0 - top) / visibleHeight,
      (x1 - left) / visibleWidth,
      (y1 - top) / visibleHeight,
    ],
  };
}

function boxStyle(box: LearnLookBox) {
  return {
    left: `${box[0] * 100}%`,
    top: `${box[1] * 100}%`,
    width: `${(box[2] - box[0]) * 100}%`,
    height: `${(box[3] - box[1]) * 100}%`,
  };
}

/**
 * The tutor's two-view pointer: the whole screenshot with the target outlined, beside a zoomed
 * crop of it, with the menu path and shortcut. The box snaps to the screenshot's accessibility
 * tree when the label names an element there, and says whether it did.
 */
export function LearnLookCard({
  look,
  threadRef,
  onExpandImage,
  isStreaming = false,
}: {
  /** Null when the fence did not hold a valid pointer. */
  readonly look: LearnLook | null;
  readonly threadRef: ScopedThreadRef | null | undefined;
  readonly onExpandImage?: ((preview: ExpandedImagePreview) => void) | undefined;
  /** Whether the reply holding this pointer is still streaming. */
  readonly isStreaming?: boolean | undefined;
}) {
  const gt = useGT();
  const [arrivedLive] = useState(() => noteLiveLook(look, isStreaming));
  const renderActions = use(LearnLookActionsContext);
  const projection = useQuietThreadProjection(threadRef ?? null);
  const attachment =
    look === null || projection === null
      ? null
      : (learnTutorThreadImages(projection.projection).get(look.attachmentId) ?? null);
  const urlState = useAssetUrlState(
    threadRef?.environmentId ?? null,
    attachment === null
      ? null
      : {
          _tag: "attachment",
          attachmentId: attachment.id,
          fileName: attachment.name,
          mimeType: attachment.mimeType,
          disposition: "inline",
        },
  );
  const [loaded, setLoaded] = useState<{
    readonly url: string;
    readonly width: number;
    readonly height: number;
  } | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  if (look === null) {
    return (
      <LearnLookFallback>
        <T>This pointer could not be shown.</T>
      </LearnLookFallback>
    );
  }

  const resolved = snapLearnLookToAccessibility(look, attachment?.source);
  const url = urlState._tag === "Success" ? urlState.url : null;
  const unavailable =
    threadRef == null ||
    (projection !== null && attachment === null) ||
    urlState._tag === "Failure" ||
    (url !== null && failedUrl === url);
  const natural = loaded !== null && loaded.url === url ? loaded : null;
  const accessibilitySize =
    attachment?.source?.accessibility?.format === "element-tree"
      ? attachment.source.accessibility.imageSize
      : null;
  const imageSize = natural ?? accessibilitySize;
  const crop =
    imageSize === null ? null : cropLayout(resolved.box, imageSize.width / imageSize.height);

  return (
    <figure
      data-testid="learn-look-card"
      data-precision={resolved.precision}
      data-rung={look.rung}
      className="my-2 flex flex-col gap-2 rounded-lg border border-border/70 bg-card p-2"
    >
      <figcaption className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
        <CrosshairIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        {look.path !== undefined ? (
          <ol aria-label={gt("Menu path")} className="flex min-w-0 flex-wrap items-center gap-0.5">
            {look.path.map((item, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- a breadcrumb never reorders, and its names can repeat
              <li key={index} className="flex items-center gap-0.5">
                {index > 0 ? (
                  <ChevronRightIcon aria-hidden="true" className="size-3 text-muted-foreground" />
                ) : null}
                <span className="text-muted-foreground">{item}</span>
              </li>
            ))}
            <li className="flex items-center gap-0.5">
              <ChevronRightIcon aria-hidden="true" className="size-3 text-muted-foreground" />
              <span className="font-medium text-foreground">{look.label}</span>
            </li>
          </ol>
        ) : (
          <span className="min-w-0 font-medium text-foreground">{look.label}</span>
        )}
        {look.shortcut !== undefined ? <Kbd variant="outline">{look.shortcut}</Kbd> : null}
        <Badge
          size="sm"
          variant={resolved.precision === "exact" ? "success" : "outline"}
          className="ms-auto"
        >
          {resolved.precision === "exact"
            ? gt("Exact", { $context: "a highlighted box matches the app's own control bounds" })
            : gt("Approximate", { $context: "a highlighted box is the tutor's estimate" })}
        </Badge>
      </figcaption>

      {unavailable ? (
        <LearnLookFallback>
          <T>The screenshot for this pointer is not available.</T>
        </LearnLookFallback>
      ) : url === null ? (
        <div className="flex gap-2">
          <Skeleton className="h-20 w-30 shrink-0" />
          <Skeleton className="aspect-[2/1] min-w-0 flex-1" />
        </div>
      ) : (
        <div className="flex items-start gap-2">
          <button
            type="button"
            aria-label={gt("Open the screenshot")}
            disabled={onExpandImage === undefined}
            className="relative w-30 shrink-0 overflow-hidden rounded-md border border-border/70 enabled:cursor-zoom-in"
            onClick={() =>
              onExpandImage?.({
                images: [
                  {
                    src: url,
                    name: attachment?.name ?? look.label,
                    ...(attachment !== null ? { mimeType: attachment.mimeType } : {}),
                    ...(attachment?.source !== undefined ? { source: attachment.source } : {}),
                  },
                ],
                index: 0,
              })
            }
          >
            <img
              src={url}
              alt={gt("Screenshot with {label} outlined", { label: look.label })}
              className="block h-auto w-full"
              onLoad={(event) => {
                const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                if (width > 0 && height > 0) setLoaded({ url, width, height });
              }}
              onError={() => setFailedUrl(url)}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute rounded-xs border-2 border-primary"
              style={boxStyle(resolved.box)}
            />
          </button>
          <div
            role="img"
            aria-label={gt("Zoomed view of {label}", { label: look.label })}
            className="relative aspect-[2/1] min-w-0 flex-1 overflow-hidden rounded-md border border-border/70 bg-muted bg-no-repeat"
            style={
              crop === null
                ? undefined
                : {
                    backgroundImage: `url(${JSON.stringify(url)})`,
                    backgroundSize: crop.backgroundSize,
                    backgroundPosition: crop.backgroundPosition,
                  }
            }
          >
            {crop !== null ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute rounded-sm border-2 border-primary ring-2 ring-background/70"
                style={boxStyle(crop.highlight)}
              />
            ) : null}
          </div>
        </div>
      )}

      {renderActions !== null ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {renderActions({ look, resolved, imageSize, arrivedLive })}
        </div>
      ) : null}
    </figure>
  );
}

function LearnLookFallback({ children }: { readonly children: ReactNode }) {
  return (
    <div
      data-testid="learn-look-fallback"
      className="flex items-center gap-2 rounded-md border border-dashed border-border/70 px-2 py-1.5 text-xs text-muted-foreground"
    >
      <ImageOffIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
}
