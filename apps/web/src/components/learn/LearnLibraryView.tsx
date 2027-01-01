import { use, useEffect } from "react";
import { useSidebarMobile } from "../ui/sidebar";
import { LearnHomeView } from "./LearnHomeView";
import { LearnLibraryContext } from "./useLearnLibrary";

export function LearnLibraryView() {
  const studio = use(LearnLibraryContext);
  const { setOpenMobile } = useSidebarMobile();
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- the library has no sidebar, so a sheet left open by the page before would come back with the next page
  useEffect(() => setOpenMobile(false), [setOpenMobile]);
  return studio ? <LearnHomeView key={studio.environmentId} studio={studio} /> : null;
}
