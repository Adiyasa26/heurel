import type { DesktopLearnOverlayState } from "@heurel/contracts/ipc";
import { useGT } from "gt-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { ComposerModelPickerSheetContext } from "../../chat/composerModelPickerPresentation";
import type { LearnHandsOnSessionView } from "./LearnHandsOnParts";
import { LearnOverlayTutor } from "./LearnOverlayTutor";

export function LearnTutorCard({
  overlay,
  session,
  className,
}: {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: LearnHandsOnSessionView;
  readonly className?: string;
}) {
  const gt = useGT();
  // The model picker opens as a sheet over the card; a popover has no room here.
  const [cardElement, setCardElement] = useState<HTMLElement | null>(null);

  return (
    <section
      ref={setCardElement}
      aria-label={gt`Tutor`}
      data-testid="learn-tutor-card"
      className={cn(
        "relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border bg-card",
        className,
      )}
    >
      <ComposerModelPickerSheetContext value={{ mode: "sheet", portalContainer: cardElement }}>
        <LearnOverlayTutor overlay={overlay} session={session} />
      </ComposerModelPickerSheetContext>
    </section>
  );
}
