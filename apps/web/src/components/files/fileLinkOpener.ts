import type { ScopedThreadRef } from "@heurel/contracts/environment";
import { createContext, use } from "react";

import { useRightPanelStore } from "../../rightPanelStore";

export type FileLinkOpener = (
  threadRef: ScopedThreadRef,
  relativePath: string,
  line: number | undefined,
) => void;

/** True in a Learn chat: it has no side panel, so what opens there opens in the file dialog. */
export const NoSidePanelContext = createContext(false);

const openInSidePanel: FileLinkOpener = (threadRef, relativePath, line) =>
  useRightPanelStore.getState().openFile(threadRef, relativePath, line);

/** The side panel, unless the surface hosts the file dialog: a link elsewhere would open nothing. */
export const FileLinkOpenerContext = createContext<FileLinkOpener>(openInSidePanel);

/** For files that open in the side panel whatever the file link setting says, where there is one. */
export function useSidePanelFileOpener(): FileLinkOpener {
  const openFileLink = use(FileLinkOpenerContext);
  return use(NoSidePanelContext) ? openFileLink : openInSidePanel;
}
