import { useSyncExternalStore } from "react";
import type { LearnIslandInks } from "./learnIslandPaint";
import { readLearnIslandPalette } from "./learnMapLessonPaint";

let known: LearnIslandInks | undefined;
let isCurrent = false;
const listeners = new Set<() => void>();
let observer: MutationObserver | undefined;

function read(): LearnIslandInks {
  if (known && isCurrent) return known;
  const { dark, ink, muted, paper, primary } = readLearnIslandPalette(document.body);
  const next: LearnIslandInks = { dark, paper, ink, muted, primary };
  isCurrent = observer !== undefined;
  if (JSON.stringify(next) !== JSON.stringify(known)) known = next;
  return known!;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  observer ??= new MutationObserver(() => {
    isCurrent = false;
    for (const notify of listeners) notify();
  });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme"],
  });
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    observer?.disconnect();
    observer = undefined;
    isCurrent = false;
  };
}

/** The theme's plain colors for island pictures. The same object until a color changes. */
export const useLearnIslandInks = (): LearnIslandInks => useSyncExternalStore(subscribe, read);
