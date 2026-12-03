import type { DesktopLearnOverlayState, DesktopLearnTutorMode } from "@t3tools/contracts";

/** Lets an overlay route open straight onto a lesson, e.g. in a browser preview without the desktop host. */
export interface LearnOverlaySearch {
  readonly env?: string;
  readonly workspace?: string;
  readonly course?: string;
  readonly node?: string;
  readonly mode?: Extract<DesktopLearnTutorMode, "orb" | "popup">;
}

function readParam(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function parseLearnOverlaySearch(raw: Record<string, unknown>): LearnOverlaySearch {
  const env = readParam(raw.env);
  const workspace = readParam(raw.workspace);
  const course = readParam(raw.course);
  const node = readParam(raw.node);
  const mode = raw.mode === "orb" || raw.mode === "popup" ? raw.mode : undefined;
  return {
    ...(env ? { env } : {}),
    ...(workspace ? { workspace } : {}),
    ...(course ? { course } : {}),
    ...(node ? { node } : {}),
    ...(mode ? { mode } : {}),
  };
}

/** The host's overlay state wins; the URL fills only what the host has not set. */
export function withLearnOverlaySearch(
  overlay: DesktopLearnOverlayState,
  search: LearnOverlaySearch,
): DesktopLearnOverlayState {
  return {
    ...overlay,
    active: overlay.active || Boolean(search.workspace),
    environmentId: overlay.environmentId ?? search.env ?? null,
    workspaceRoot: overlay.workspaceRoot ?? search.workspace ?? null,
    courseId: overlay.courseId ?? search.course ?? null,
    activeNodeSlug: overlay.activeNodeSlug ?? search.node ?? null,
    tutorMode: overlay.active ? overlay.tutorMode : (search.mode ?? overlay.tutorMode),
  };
}
