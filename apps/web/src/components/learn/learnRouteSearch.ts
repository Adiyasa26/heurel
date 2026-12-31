import * as Schema from "effect/Schema";
import {
  LearnCourseId,
  LearnCourseUid,
  LearnDraftId,
  LearnSlug,
  type LearnZoomLevel,
} from "@heurel/contracts/learn";

export type LearnView = "map" | "lesson" | "notebook";
export interface LearnStudioSearch {
  readonly view?: LearnView;
  readonly draft?: LearnDraftId;
  readonly starter?: "language" | "data" | "music";
  /** Derived from the route path, never trusted as a search parameter. */
  readonly planning?: true;
  readonly env?: string;
  readonly workspace?: string;
  readonly course?: string;
  readonly node?: string;
  readonly zoom?: LearnZoomLevel;
}

/** The library itself: every course on its shelf, and nothing opened. */
export function isLearnLibraryHome(search: LearnStudioSearch) {
  return !search.planning && !search.course && !search.workspace;
}

const VALID_ZOOM_LEVELS: ReadonlySet<string> = new Set<LearnZoomLevel>([
  "material",
  "sheet",
  "cue",
]);

const isLearnCourseId = Schema.is(LearnCourseId);
const isLearnCourseUid = Schema.is(LearnCourseUid);
const isLearnSlug = Schema.is(LearnSlug);
const isLearnDraftId = Schema.is(LearnDraftId);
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
  const draft = readTrimmed(record.draft);
  const { starter } = record;
  const view = record.view === "intro" ? "map" : record.view;
  return {
    ...(view === "map" || view === "lesson" || view === "notebook" ? { view } : {}),
    ...(starter === "language" || starter === "data" || starter === "music" ? { starter } : {}),
    ...(isLearnDraftId(draft) ? { draft } : {}),
    ...(env ? { env } : {}),
    ...(workspace && workspace.length <= 4096 ? { workspace } : {}),
    ...(isLearnCourseUid(course) || isLearnCourseId(course) ? { course } : {}),
    ...(isLearnSlug(node) ? { node } : {}),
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
    search.view,
    search.draft,
    search.planning,
    search.starter,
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
  const [
    env,
    workspace,
    course,
    node,
    zoom,
    view,
    draft,
    planning,
    starter,
  ]: ReadonlyArray<unknown> = parsed;
  return {
    ...parseLearnStudioSearch({ env, workspace, course, node, zoom, view, draft, starter }),
    ...(planning === true ? { planning: true } : {}),
  };
}
