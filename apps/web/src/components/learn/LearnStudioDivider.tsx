import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { type KeyboardEvent, type PointerEvent, useRef } from "react";

import { getLocalStorageItem, setLocalStorageItem } from "~/hooks/useLocalStorage";

import { clampLearnSplitRatio, LEARN_SPLIT_RATIO_DEFAULT } from "./learnPane.logic";

const LEARN_STUDIO_RATIO_STORAGE_KEY = "t3code:learn-studio-editor-ratio";
/** The studio row sizes its lesson column from this custom property. */
export const LEARN_STUDIO_RATIO_PROPERTY = "--learn-lesson-ratio";
const KEYBOARD_STEP = 0.05;

export function readLearnStudioRatio(): number {
  if (typeof window === "undefined") return LEARN_SPLIT_RATIO_DEFAULT;
  try {
    const stored = getLocalStorageItem(LEARN_STUDIO_RATIO_STORAGE_KEY, Schema.Finite);
    return stored === null ? LEARN_SPLIT_RATIO_DEFAULT : clampLearnSplitRatio(stored);
  } catch {
    return LEARN_SPLIT_RATIO_DEFAULT;
  }
}

function persistLearnStudioRatio(ratio: number): void {
  try {
    setLocalStorageItem(LEARN_STUDIO_RATIO_STORAGE_KEY, ratio, Schema.Finite);
  } catch {
    // The ratio still applies for this session when browser storage is unavailable.
  }
}

export function learnStudioRatioValue(ratio: number): string {
  return `${ratio * 100}%`;
}

/** Splits the lesson from the editor; drags write the row's property and commit on release. */
export function LearnStudioDivider(props: {
  readonly ratio: number;
  readonly onRatioChange: (ratio: number) => void;
}) {
  const gt = useGT();
  const drag = useRef<{ pointerId: number; ratio: number } | null>(null);

  const commit = (ratio: number) => {
    const next = clampLearnSplitRatio(ratio);
    props.onRatioChange(next);
    persistLearnStudioRatio(next);
  };
  const preview = (event: PointerEvent<HTMLDivElement>, ratio: number) => {
    event.currentTarget.parentElement?.style.setProperty(
      LEARN_STUDIO_RATIO_PROPERTY,
      learnStudioRatioValue(ratio),
    );
  };
  const cancel = (event: PointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    preview(event, props.ratio);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowLeft" ? -KEYBOARD_STEP : event.key === "ArrowRight" ? KEYBOARD_STEP : 0;
    if (step === 0) return;
    event.preventDefault();
    commit(props.ratio + step);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={gt("Resize lesson and code")}
      aria-valuemin={30}
      aria-valuemax={70}
      aria-valuenow={Math.round(props.ratio * 100)}
      tabIndex={0}
      className="group relative hidden w-1.5 shrink-0 cursor-col-resize touch-none select-none outline-none lg:block"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, ratio: props.ratio };
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        const host = event.currentTarget.parentElement;
        if (active?.pointerId !== event.pointerId || !host) return;
        const bounds = host.getBoundingClientRect();
        if (bounds.width <= 0) return;
        active.ratio = clampLearnSplitRatio((event.clientX - bounds.left) / bounds.width);
        preview(event, active.ratio);
      }}
      onPointerUp={(event) => {
        const active = drag.current;
        if (active?.pointerId !== event.pointerId) return;
        drag.current = null;
        commit(active.ratio);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onDoubleClick={() => commit(LEARN_SPLIT_RATIO_DEFAULT)}
      onKeyDown={handleKeyDown}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border/70 transition-colors duration-150 group-hover:bg-primary/60 group-focus-visible:bg-primary/60 group-active:bg-primary/60"
      />
    </div>
  );
}
