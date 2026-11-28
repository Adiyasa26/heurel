import { createContext } from "react";

export type WorkspaceFileOpenHandler = (relativePath: string, line?: number) => void;

/** Where a host such as T3 Learn opens workspace file links, in place of the thread's right panel. */
export const WorkspaceFileOpenContext = createContext<WorkspaceFileOpenHandler | null>(null);
