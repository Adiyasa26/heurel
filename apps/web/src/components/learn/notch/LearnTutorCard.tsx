import type { DesktopLearnOverlayState } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { type FocusEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { cn } from "~/lib/utils";

import { ComposerModelPickerSheetContext } from "../../chat/composerModelPickerPresentation";
import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";
import { LearnOverlayTutor } from "./LearnOverlayTutor";

/**
 * The tutor docked in an inset card: the split notch's right half, or the companion's. In the
 * notch, `onComposerFocusChange` lets the host hand it the keyboard only while the learner types.
 */
export function LearnTutorCard({
  overlay,
  session,
  className,
  onComposerFocusChange,
}: {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: LearnHandsOnSessionView;
  readonly className?: string;
  readonly onComposerFocusChange?: (focused: boolean) => void;
}) {
  const gt = useGT();
  // The model picker opens as a sheet over the card; a popover has no room here.
  const [cardElement, setCardElement] = useState<HTMLElement | null>(null);
  const focused = useRef(false);

  const setFocused = (next: boolean) => {
    if (focused.current === next || onComposerFocusChange === undefined) return;
    focused.current = next;
    onComposerFocusChange(next);
  };
  const releaseFocus = useEffectEvent(() => {
    if (focused.current) onComposerFocusChange?.(false);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- gives the desktop host its keyboard back when the card unmounts with the composer focused
  useEffect(() => () => releaseFocus(), []);

  return (
    <section
      ref={setCardElement}
      aria-label={gt("Tutor")}
      data-testid="learn-tutor-card"
      className={cn(
        "relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border bg-card",
        className,
      )}
      // A window that cannot take focus must become focusable before the click lands.
      onPointerDownCapture={() => setFocused(true)}
      // A press that focused nothing, such as on a scrollbar, gives the keyboard straight back.
      onPointerUpCapture={(event) => {
        if (!event.currentTarget.contains(document.activeElement)) setFocused(false);
      }}
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(event: FocusEvent<HTMLElement>) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setFocused(false);
      }}
    >
      <ComposerModelPickerSheetContext value={{ mode: "sheet", portalContainer: cardElement }}>
        <LearnOverlayTutor overlay={overlay} session={session} />
      </ComposerModelPickerSheetContext>
    </section>
  );
}
