import { createContext } from "react";

/** Watches an element of the bookcase from its ref, or null where nothing is watched. */
export const LearnShelfWatch = createContext<((element: HTMLElement) => () => void) | null>(null);

/**
 * Reports which watched elements are mostly scrolled out of the shelves. The browser says when they
 * leave or enter, so scrolling itself measures nothing.
 */
export function createLearnShelfWatch(onChange: (hidden: readonly HTMLElement[]) => void) {
  const hidden = new Set<Element>();
  let observer: IntersectionObserver | null = null;
  let watched = 0;
  const report = () => onChange([...hidden] as HTMLElement[]);
  return (element: HTMLElement) => {
    observer ??= new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.intersectionRatio < 0.5) hidden.add(entry.target);
          else hidden.delete(entry.target);
        }
        report();
      },
      { root: element.closest("[data-learn-shelves]"), threshold: 0.5 },
    );
    observer.observe(element);
    watched += 1;
    return () => {
      observer?.unobserve(element);
      if (hidden.delete(element)) report();
      watched -= 1;
      if (watched > 0) return;
      observer?.disconnect();
      observer = null;
    };
  };
}
