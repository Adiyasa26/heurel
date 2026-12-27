import { T } from "gt-react";
import { type ReactNode, useRef } from "react";
import { cn } from "~/lib/utils";

import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "./ui/sheet";

export function RightPanelSheet(props: {
  animationDurationMs: number;
  children: ReactNode;
  open: boolean;
  onClose: () => void;
  /** Focuses the active tab: the first one, focused by default, scrolls it out of view. */
  focusActiveTab?: boolean;
  fileReading?: boolean;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  return (
    <Sheet
      open={props.open}
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
        if (eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
          return eventDetails.cancel();
        }
        props.onClose();
      }}
    >
      <SheetPopup
        transitionDurationMs={props.animationDurationMs}
        side="right"
        showCloseButton={false}
        keepMounted
        ref={popupRef}
        {...(props.focusActiveTab
          ? {
              initialFocus: () =>
                popupRef.current?.querySelector<HTMLElement>(
                  "[data-active-tab='true'] [aria-pressed]",
                ) ?? true,
            }
          : {})}
        className={cn(
          props.fileReading
            ? "w-[min(92vw,40rem)] min-w-0 max-w-[40rem]"
            : "w-[min(42vw,28rem)] min-w-80 max-w-[28rem] max-[760px]:w-[min(88vw,24rem)] max-[760px]:min-w-0",
          "wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]",
        )}
      >
        <SheetHeader className="sr-only">
          <SheetTitle>
            <T>Workspace panel</T>
          </SheetTitle>
        </SheetHeader>
        {props.children}
      </SheetPopup>
    </Sheet>
  );
}
