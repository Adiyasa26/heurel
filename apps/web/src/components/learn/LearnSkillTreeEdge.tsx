import { BaseEdge, type Edge as FlowEdge, type EdgeProps } from "@xyflow/react";

import { cn } from "~/lib/utils";

import type { LearnSkillTreeLayoutEdge } from "./learnSkillTree.logic";

export interface SkillEdgeData extends Record<string, unknown> {
  readonly edge: LearnSkillTreeLayoutEdge;
  /** Outside the active route: hidden with the steps it joins. */
  readonly offRoute: boolean;
}

export type SkillFlowEdge = FlowEdge<SkillEdgeData, "skillEdge">;

/** Three strengths and no arrowheads: the flow always runs downhill. */
export function SkillEdge({ data }: EdgeProps<SkillFlowEdge>) {
  if (!data) return null;
  const { edge, offRoute } = data;
  let strokeClass: string;
  if (edge.highlightKind === "prereq") {
    strokeClass = "stroke-primary stroke-2";
  } else if (edge.highlightKind === "unlocks") {
    strokeClass = "stroke-foreground/50 stroke-[1.75]";
  } else if (edge.walked) {
    strokeClass = "stroke-primary/60 stroke-2";
  } else if (edge.emphasis === "normal") {
    strokeClass = "stroke-foreground/30 stroke-[1.5]";
  } else {
    strokeClass = "stroke-muted-foreground/30 stroke-[1.25]";
  }
  return (
    <BaseEdge
      path={edge.path}
      interactionWidth={0}
      data-edge={edge.id}
      data-edge-kind={
        edge.highlightKind === "none" ? (edge.isSide ? "side" : "core") : edge.highlightKind
      }
      data-edge-emphasis={edge.emphasis}
      strokeLinecap="round"
      strokeDasharray={edge.isSide && edge.emphasis !== "strong" ? "3 4" : undefined}
      className={cn(
        strokeClass,
        "transition-opacity duration-160 motion-reduce:transition-none",
        offRoute && "invisible opacity-0",
      )}
    />
  );
}
