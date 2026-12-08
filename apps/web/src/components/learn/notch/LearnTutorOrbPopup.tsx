import { type DesktopLearnOverlayState, showsLearnObservationChrome } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { CameraIcon, CropIcon, GraduationCapIcon, Minimize2Icon, XIcon } from "lucide-react";
import { type CSSProperties, type PointerEvent, useEffect, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { desktopLearnOverlay, hasDesktopLearnRegionSnap } from "~/lib/desktopLearnOverlay";
import { cn } from "~/lib/utils";

import { ComposerModelPickerSheetContext } from "../../chat/composerModelPickerPresentation";
import { learnStepProgress } from "../learnHandsOn.logic";
import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";
import { LearnObservationConsentChip, LearnObservationShareDot } from "./LearnObservationConsent";
import { LearnOverlayTutor } from "./LearnOverlayTutor";
import { LearnTargetLockPill } from "./LearnHandsOnParts";

const DRAG_THRESHOLD_PX = 4;

export interface LearnTutorOrbPopupProps {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: LearnHandsOnSessionView;
  /**
   * `screen`: the orb fills its own desktop window, which moves with it.
   * `client`: the browser preview places the orb in the page.
   */
  readonly positionSpace: "screen" | "client";
}

/** The detached tutor: a draggable 64px orb that opens into a 400 × 520 chat popup. */
export function LearnTutorOrbPopup({ overlay, session, positionSpace }: LearnTutorOrbPopupProps) {
  if (overlay.tutorMode === "closed") return null;
  const placement =
    positionSpace === "client"
      ? overlay.tutorOrbPosition
        ? { left: overlay.tutorOrbPosition.x, top: overlay.tutorOrbPosition.y }
        : undefined
      : undefined;
  return (
    <div
      data-testid="learn-tutor-orb"
      data-mode={overlay.tutorMode}
      data-motion={overlay.notchMotionPreset}
      className={cn(
        "learn-overlay-motion pointer-events-auto",
        positionSpace === "client" && "fixed z-50",
        positionSpace === "client" && !placement && "right-4 bottom-4",
      )}
      style={
        {
          ...placement,
          "--learn-notch-glass-opacity": overlay.notchGlassOpacity,
        } as CSSProperties
      }
    >
      {overlay.tutorMode === "orb" ? (
        <TutorOrb overlay={overlay} positionSpace={positionSpace} />
      ) : (
        <TutorPopup overlay={overlay} session={session} positionSpace={positionSpace} />
      )}
    </div>
  );
}

/**
 * Drags the tutor by its orb or its popup header, posting at most one position per frame.
 * A press that never moves is a tap; a cancelled press is neither.
 */
function useTutorDrag(
  positionSpace: "screen" | "client",
  options: { readonly onTap?: () => void; readonly skipControls: boolean },
) {
  const drag = useRef<{
    readonly startX: number;
    readonly startY: number;
    readonly offsetX: number;
    readonly offsetY: number;
    moved: boolean;
  } | null>(null);
  const pendingPosition = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const positionFrame = useRef<number | null>(null);

  const flushPosition = () => {
    positionFrame.current = null;
    const position = pendingPosition.current;
    pendingPosition.current = null;
    if (position) void desktopLearnOverlay.setTutorPosition(position.x, position.y);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels a queued drag frame so it cannot post a position after the tutor unmounts
  useEffect(
    () => () => {
      if (positionFrame.current !== null) window.cancelAnimationFrame(positionFrame.current);
    },
    [],
  );

  const pointFor = (event: PointerEvent) =>
    positionSpace === "screen"
      ? { x: event.screenX, y: event.screenY }
      : { x: event.clientX, y: event.clientY };

  const finish = (event: PointerEvent<HTMLElement>, tapped: boolean) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    if (positionFrame.current !== null) {
      window.cancelAnimationFrame(positionFrame.current);
      flushPosition();
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (tapped && !current.moved) options.onTap?.();
  };

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      // Menus portal out of the header, but React still bubbles their events through it.
      if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
      if (
        options.skipControls &&
        event.target instanceof Element &&
        event.target.closest("button, a, input") !== null
      ) {
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const point = pointFor(event);
      drag.current = {
        startX: point.x,
        startY: point.y,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        moved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const current = drag.current;
      if (!current) return;
      const point = pointFor(event);
      if (
        !current.moved &&
        Math.hypot(point.x - current.startX, point.y - current.startY) < DRAG_THRESHOLD_PX
      ) {
        return;
      }
      current.moved = true;
      pendingPosition.current = { x: point.x - current.offsetX, y: point.y - current.offsetY };
      if (positionFrame.current === null) {
        positionFrame.current = window.requestAnimationFrame(flushPosition);
      }
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, true),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => finish(event, false),
  };
}

function TutorOrb({
  overlay,
  positionSpace,
}: {
  readonly overlay: DesktopLearnOverlayState;
  readonly positionSpace: "screen" | "client";
}) {
  const gt = useGT();
  const dragHandlers = useTutorDrag(positionSpace, {
    skipControls: false,
    onTap: () => void desktopLearnOverlay.setTutorMode("popup"),
  });

  return (
    <button
      type="button"
      aria-label={gt("Open tutor")}
      className={cn(
        "learn-tutor-orb relative flex size-16 touch-none items-center justify-center rounded-full border bg-card text-foreground shadow-2xl outline-none",
        overlay.tutorThreadId ? "border-primary ring-4 ring-primary/24" : "border-border",
      )}
      {...dragHandlers}
    >
      <GraduationCapIcon aria-hidden="true" className="size-6" />
      {overlay.pendingObservationRequest ? (
        <span
          aria-hidden="true"
          data-testid="learn-tutor-orb-consent-indicator"
          className="absolute top-1 right-1 size-3 rounded-full bg-warning ring-2 ring-card"
        />
      ) : overlay.observationGrant ? (
        <span
          aria-hidden="true"
          data-testid="learn-tutor-orb-share-indicator"
          className="absolute top-1 right-1 size-3 rounded-full bg-success ring-2 ring-card"
        />
      ) : null}
    </button>
  );
}

function TutorPopup({
  overlay,
  session,
  positionSpace,
}: {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: LearnHandsOnSessionView;
  readonly positionSpace: "screen" | "client";
}) {
  const gt = useGT();
  const dragHandlers = useTutorDrag(positionSpace, { skipControls: true });
  // The model picker opens as a sheet over the whole popup; a popover has no room here.
  const [popupElement, setPopupElement] = useState<HTMLElement | null>(null);
  const { node } = session;
  const progress = node ? learnStepProgress(node) : null;

  return (
    <section
      ref={setPopupElement}
      aria-label={gt("Tutor")}
      className="learn-tutor-popup dropdown-glass relative flex h-[520px] w-[400px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl shadow-2xl"
    >
      <header
        data-testid="learn-tutor-popup-header"
        className="flex h-11 shrink-0 cursor-grab touch-none items-center gap-1.5 border-b border-border pr-1.5 pl-3 active:cursor-grabbing"
        {...dragHandlers}
      >
        <GraduationCapIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
        <span className="text-sm font-medium">
          <T>Tutor</T>
        </span>
        {progress && progress.total > 0 ? (
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {gt("Step {current}/{total}", { current: progress.current, total: progress.total })}
          </span>
        ) : null}
        <div className="flex-1" />
        <LearnTargetLockPill lock={overlay.targetLock} />
        {overlay.observationGrant ? (
          <LearnObservationShareDot grant={overlay.observationGrant} />
        ) : null}
        {showsLearnObservationChrome(overlay) ? (
          <SharedTooltipTrigger
            label={gt("Snap target window")}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Snap target window")}
                onClick={() => void desktopLearnOverlay.snapToTutor()}
              />
            }
          >
            <CameraIcon />
          </SharedTooltipTrigger>
        ) : null}
        {hasDesktopLearnRegionSnap() && showsLearnObservationChrome(overlay) ? (
          <SharedTooltipTrigger
            label={gt("Snap region")}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Snap region")}
                onClick={() => void desktopLearnOverlay.snapRegion()}
              />
            }
          >
            <CropIcon />
          </SharedTooltipTrigger>
        ) : null}
        <SharedTooltipTrigger
          label={gt("Minimize to orb")}
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Minimize to orb")}
              onClick={() => void desktopLearnOverlay.setTutorMode("orb")}
            />
          }
        >
          <Minimize2Icon />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          label={gt("Close tutor")}
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt("Close tutor")}
              onClick={() => void desktopLearnOverlay.setTutorMode("closed")}
            />
          }
        >
          <XIcon />
        </SharedTooltipTrigger>
      </header>
      {overlay.pendingObservationRequest ? (
        <div className="shrink-0 px-3 pt-2">
          <LearnObservationConsentChip request={overlay.pendingObservationRequest} />
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1 flex-col">
        <ComposerModelPickerSheetContext value={{ mode: "sheet", portalContainer: popupElement }}>
          <LearnOverlayTutor overlay={overlay} session={session} />
        </ComposerModelPickerSheetContext>
      </div>
    </section>
  );
}
