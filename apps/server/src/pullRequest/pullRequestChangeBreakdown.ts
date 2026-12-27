import type { PullRequestChangeBreakdown } from "@heurel/contracts/pullRequest";
import { summarizeChangedFiles } from "@heurel/shared/changedFileKind";
import type { ProviderFileStats } from "@heurel/source-control-core/server/PullRequestProvider";

export function toChangeBreakdown(stats: ProviderFileStats): PullRequestChangeBreakdown {
  if (stats.truncated) return null;
  return summarizeChangedFiles(stats.files);
}
