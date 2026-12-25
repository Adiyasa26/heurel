import { useEffect, useEffectEvent } from "react";

import { useLearnStudioStore } from "~/learnStudioStore";

/** Reads the open course again once the learner chose other results for it, from wherever that was. */
export function useLearnResultsReload(reload: () => void) {
  const onReload = useEffectEvent(reload);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- subscribes to choices made in the course menu, which another part of the page shows
  useEffect(
    () =>
      useLearnStudioStore.subscribe((state, previous) => {
        if (state.resultsRevision !== previous.resultsRevision) onReload();
      }),
    [],
  );
}
