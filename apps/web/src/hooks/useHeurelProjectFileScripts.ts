import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import {
  HEUREL_PROJECT_FILE_NAME,
  type HeurelProjectFile,
  type HeurelProjectFileScript,
} from "@heurel/contracts/heurelProjectFile";
import { parseHeurelProjectFile } from "@heurel/shared/heurelProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<HeurelProjectFileScript> = [];

export interface HeurelProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: HeurelProjectFile | null;
  scripts: ReadonlyArray<HeurelProjectFileScript>;
  refresh: () => void;
}

export function useHeurelProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): HeurelProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    HEUREL_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseHeurelProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
