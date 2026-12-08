import type { LearnAppStarterId } from "@t3tools/shared/learnApps";

// Loaded on selection, so the starters add nothing to the chat or Learn bundles.
const STARTERS = {
  "budget-grid": () => import("./starters/budget-grid.html?raw"),
  "layout-grid": () => import("./starters/layout-grid.html?raw"),
  "transform-3d": () => import("./starters/transform-3d.html?raw"),
  "sql-basics": () => import("./starters/sql-basics.html?raw"),
  slope: () => import("./starters/slope.html?raw"),
} satisfies Record<LearnAppStarterId, () => Promise<{ readonly default: string }>>;

/** The self-contained HTML of a 60-second starter, rendered under the Learn widget CSP. */
export async function loadLearnStarterHtml(starterId: LearnAppStarterId): Promise<string> {
  return (await STARTERS[starterId]()).default;
}
