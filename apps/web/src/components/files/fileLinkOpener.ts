import type { ScopedThreadRef } from "@heurel/contracts/environment";
import { createContext } from "react";

import { useRightPanelStore } from "../../rightPanelStore";

type FileLinkOpener = (
  threadRef: ScopedThreadRef,
  relativePath: string,
  line: number | undefined,
) => void;

/** True in a Learn chat: it has no side panel, so what opens there opens in the file dialog. */
export const NoSidePanelContext = createContext(false);

/** The side panel, unless the surface hosts the file dialog: a link elsewhere would open nothing. */
export const FileLinkOpenerContext = createContext<FileLinkOpener>(
  (threadRef, relativePath, line) =>
    useRightPanelStore.getState().openFile(threadRef, relativePath, line),
);
