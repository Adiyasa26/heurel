import { useMatches } from "@tanstack/react-router";
import { useState } from "react";

import {
  learnStudioSearchKey,
  parseLearnStudioSearch,
  parseLearnStudioSearchKey,
} from "../components/learn/learnRouteSearch";
import {
  getAppModalReturnLearnSearch,
  isAppModalPage,
} from "../components/sidebar/mainAppLocation";

/** Settings and Usage render over the T3 Learn page that opened them; it stays the shown one. */
export function useShownLearnRouteSearch() {
  // A string projection, so search params of other pages never re-render the Learn page.
  const routeLearnSearchKey = useMatches({
    select: (matches) => {
      const planning = matches.find((match) => match.pathname === "/learn/new");
      const learnMatch = planning ?? matches.find((match) => match.pathname === "/learn");
      return learnMatch
        ? learnStudioSearchKey({
            ...parseLearnStudioSearch(learnMatch.search),
            ...(planning ? { planning: true } : {}),
          })
        : null;
    },
  });
  const modalOpen = useMatches({
    select: (matches) => matches.some((match) => isAppModalPage(match.pathname)),
  });
  const routeLearnSearch =
    routeLearnSearchKey === null ? null : parseLearnStudioSearchKey(routeLearnSearchKey);
  const [backgroundLearnSearch, setBackgroundLearnSearch] = useState(() =>
    modalOpen ? getAppModalReturnLearnSearch() : routeLearnSearch,
  );
  if (
    !modalOpen &&
    learnStudioSearchKey(backgroundLearnSearch) !== learnStudioSearchKey(routeLearnSearch)
  ) {
    setBackgroundLearnSearch(routeLearnSearch);
  }
  return { shownLearnSearch: modalOpen ? backgroundLearnSearch : routeLearnSearch, modalOpen };
}
