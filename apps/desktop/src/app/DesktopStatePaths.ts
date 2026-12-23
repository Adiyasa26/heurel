import * as Option from "effect/Option";

export type JoinPath = (first: string, ...segments: string[]) => string;

function normalizeConfiguredBaseDir(heurelHome: Option.Option<string>): Option.Option<string> {
  if (Option.isNone(heurelHome)) {
    return Option.none();
  }
  const trimmed = heurelHome.value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
}

export function resolveDesktopBaseDir(input: {
  readonly homeDirectory: string;
  readonly joinPath: JoinPath;
  readonly heurelHome: Option.Option<string>;
}): string {
  return Option.getOrElse(normalizeConfiguredBaseDir(input.heurelHome), () =>
    input.joinPath(input.homeDirectory, ".heurel"),
  );
}

export function resolveDesktopStateDir(input: {
  readonly baseDir: string;
  readonly isDevelopment: boolean;
  readonly joinPath: JoinPath;
  readonly heurelHome: Option.Option<string>;
}): string {
  const useDevSubdir =
    input.isDevelopment && Option.isNone(normalizeConfiguredBaseDir(input.heurelHome));
  return input.joinPath(input.baseDir, useDevSubdir ? "dev" : "userdata");
}
