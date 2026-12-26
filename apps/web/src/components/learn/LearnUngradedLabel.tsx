import { T } from "gt-react";
import type { LearnUngradedCheck } from "./learnHandsOn.logic";

/** Why the latest check says nothing about the learner. */
export function LearnUngradedLabel({ status }: { readonly status: LearnUngradedCheck }) {
  switch (status) {
    case "environment_blocked":
      return <T>Environment blocked</T>;
    case "timeout":
      return <T>Ran out of time. This was not counted.</T>;
    case "inconclusive":
      return <T>Inconclusive</T>;
  }
}
