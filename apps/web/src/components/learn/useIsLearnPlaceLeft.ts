import { useEffect, useRef } from "react";

/**
 * For work that ends by moving the learner: it starts a turn, and hears later whether the learner
 * moved on, or started something newer, in the meantime.
 */
export function useIsLearnPlaceLeft(place: string) {
  const turn = useRef(0);
  const shown = useRef<string | null>(null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- a slow answer must also see that the page moved on or closed
  useEffect(() => {
    shown.current = place;
    return () => {
      shown.current = null;
    };
  }, [place]);
  return () => {
    turn.current += 1;
    const own = turn.current;
    const from = shown.current;
    return () => turn.current !== own || shown.current !== from;
  };
}
