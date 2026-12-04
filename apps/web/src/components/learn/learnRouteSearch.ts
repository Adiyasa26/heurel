import type { LearnZoomLevel } from "@t3tools/contracts/learn";

export interface LearnStudioSearch {
  readonly env?: string;
  readonly workspace?: string;
  readonly course?: string;
  readonly node?: string;
  readonly zoom?: LearnZoomLevel;
}

const VALID_ZOOM_LEVELS: ReadonlySet<string> = new Set<LearnZoomLevel>([
  "material",
  "sheet",
  "cue",
]);

const readTrimmed = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;

const isLearnZoomLevel = (value: unknown): value is LearnZoomLevel =>
  typeof value === "string" && VALID_ZOOM_LEVELS.has(value);

export function parseLearnStudioSearch(raw: unknown): LearnStudioSearch {
  const record = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const env = readTrimmed(record.env);
  const workspace = readTrimmed(record.workspace);
  const course = readTrimmed(record.course);
  const node = readTrimmed(record.node);
  return {
    ...(env ? { env } : {}),
    ...(workspace ? { workspace } : {}),
    ...(course ? { course } : {}),
    ...(node ? { node } : {}),
    ...(isLearnZoomLevel(record.zoom) ? { zoom: record.zoom } : {}),
  };
}

export function learnStudioSearchKey(search: LearnStudioSearch | null): string | null {
  if (search === null) return null;
  return JSON.stringify([
    search.env ?? "",
    search.workspace ?? "",
    search.course ?? "",
    search.node ?? "",
    search.zoom ?? "",
  ]);
}

/** Reads back a key from `learnStudioSearchKey`. */
export function parseLearnStudioSearchKey(key: string): LearnStudioSearch {
  let parsed: unknown;
  try {
    parsed = JSON.parse(key);
  } catch {
    return {};
  }
  if (!Array.isArray(parsed)) return {};
  const [env, workspace, course, node, zoom]: ReadonlyArray<unknown> = parsed;
  return parseLearnStudioSearch({ env, workspace, course, node, zoom });
}
