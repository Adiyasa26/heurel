import type { LearnCourseDepth } from "@t3tools/contracts/learn";
import { msg, type Msg } from "gt-react";

export const LEARN_DEPTHS: ReadonlyArray<LearnCourseDepth> = ["guided", "standard", "fast-track"];

export const LEARN_DEPTH_LABELS: Record<LearnCourseDepth, string | Msg> = {
  guided: msg({ context: "course depth" })`Guided`,
  standard: msg({ context: "course depth" })`Standard`,
  "fast-track": msg({ context: "course depth" })`Fast-Track`,
};

/** What the Inspector leads with for the selected node. */
export type LearnDepthInspectorFocus = "steps" | "balanced" | "verifier";

/** Which step `detail` text the hands-on Step panel shows. */
export type LearnDepthStepDetail = "all" | "active" | "none";

export type LearnDepthHintEmphasis = "outline" | "ghost";

export interface LearnDepthPresentation {
  readonly depth: LearnCourseDepth;
  /** Whether a lesson's Quick reference starts expanded; Guided leads with the full material. */
  readonly defaultSheetOpen: boolean;
  readonly inspectorFocus: LearnDepthInspectorFocus;
  readonly stepDetail: LearnDepthStepDetail;
  readonly hintEmphasis: LearnDepthHintEmphasis;
  /** Fast-Track asks before offering help; the others offer it outright. */
  readonly hintAsksFirst: boolean;
}

const PRESENTATIONS: Record<LearnCourseDepth, LearnDepthPresentation> = {
  guided: {
    depth: "guided",
    defaultSheetOpen: false,
    inspectorFocus: "steps",
    stepDetail: "all",
    hintEmphasis: "outline",
    hintAsksFirst: false,
  },
  standard: {
    depth: "standard",
    defaultSheetOpen: true,
    inspectorFocus: "balanced",
    stepDetail: "active",
    hintEmphasis: "outline",
    hintAsksFirst: false,
  },
  "fast-track": {
    depth: "fast-track",
    defaultSheetOpen: true,
    inspectorFocus: "verifier",
    stepDetail: "none",
    hintEmphasis: "ghost",
    hintAsksFirst: true,
  },
};

export function resolveLearnDepth(depth: LearnCourseDepth | null | undefined): LearnCourseDepth {
  return depth ?? "standard";
}

export function resolveLearnDepthPresentation(
  depth: LearnCourseDepth | null | undefined,
): LearnDepthPresentation {
  return PRESENTATIONS[resolveLearnDepth(depth)];
}

/** Whether the Step panel shows a step's detail, given its 0-based index and the active step's. */
export function showLearnStepDetail(
  stepDetail: LearnDepthStepDetail,
  index: number,
  activeIndex: number,
): boolean {
  return stepDetail === "all" || (stepDetail === "active" && index === activeIndex);
}

/** How the Tutor should pitch explanations at each depth; prompts are sent in English. */
export function learnDepthTutorGuidance(depth: LearnCourseDepth): string {
  switch (depth) {
    case "guided":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt, sent to the Tutor in English
      return "Depth: Guided. Scaffold heavily: explain each step, define terms, and check my understanding before moving on.";
    case "standard":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt, sent to the Tutor in English
      return "Depth: Standard. Balance explanation with practice: explain the key idea, then let me try.";
    case "fast-track":
      // oxlint-disable-next-line t3code/no-untranslated-copy -- agent prompt, sent to the Tutor in English
      return "Depth: Fast-Track. Be brief: skip basics, focus on what the check verifies, and only expand when I ask.";
  }
}
