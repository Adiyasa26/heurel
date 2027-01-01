import type { useGT } from "gt-react";

import type { LearnPaperStatus } from "./learnLibrary.logic";

export function paperStatusLabel(status: LearnPaperStatus, gt: ReturnType<typeof useGT>) {
  switch (status) {
    case "unsent":
      return gt({ context: "course draft whose topic was not sent to the tutor" })`Unsent`;
    case "working":
      return gt`Working`;
    case "approval":
      return gt`Needs your OK`;
    case "question":
      return gt`Your tutor has a question`;
    case "paused":
      return gt`Paused`;
    case "failed":
      return gt`Needs attention`;
    default:
      return gt`Draft`;
  }
}
