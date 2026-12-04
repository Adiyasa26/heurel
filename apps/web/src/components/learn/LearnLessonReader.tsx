import type { EnvironmentId } from "@t3tools/contracts";
import type {
  LearnNodeDocument,
  LearnPatchOp,
  LearnPatchRecord,
  LearnSelectionAnchor,
  LearnTreeNodeSummary,
  LearnZoomLevel,
} from "@t3tools/contracts/learn";
import { T, useGT } from "gt-react";
import { LockIcon, RouteIcon } from "lucide-react";
import { useState, type CSSProperties } from "react";

import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { Spinner } from "~/components/ui/spinner";

import { LearnMaterialCanvas } from "./LearnMaterialCanvas";
import { LearnPatchProposalCard } from "./LearnPatchProposalCard";

export interface LearnLessonReaderProps {
  readonly node: LearnNodeDocument | null;
  readonly loading: boolean;
  readonly workspaceRoot: string;
  readonly environmentId: EnvironmentId | null;
  readonly zoomLevel: LearnZoomLevel;
  readonly onZoomChange: (zoom: LearnZoomLevel) => void;
  readonly canProposePatch: boolean;
  readonly canResolvePatch: boolean;
  readonly submittingProposal: boolean;
  readonly busyPatchId: string | null;
  readonly onSelectNode: (slug: string) => void;
  readonly onProposePatch: (input: {
    readonly op: LearnPatchOp;
    readonly anchor: LearnSelectionAnchor;
    readonly summary: string;
  }) => Promise<boolean>;
  readonly onResolvePatch: (patchId: string, action: "accept" | "discard" | "revert") => void;
  readonly onReanchorPatch: (patchId: string, anchor: LearnSelectionAnchor) => Promise<boolean>;
  /** Highlight-to-tutor: hands the selection to a thread in the right sidebar. */
  readonly onAskTutor: ((anchor: LearnSelectionAnchor) => void) | undefined;
  /** What still blocks this lesson's check; reading it stays open. */
  readonly unmetPrerequisites?: ReadonlyArray<LearnTreeNodeSummary>;
  /** Steps on the route to this lesson, counting the lesson itself. */
  readonly routeStepCount?: number;
  readonly onBuildRoute?: ((slug: string) => void) | undefined;
  /** Room kept clear on the right for the floating details card. */
  readonly insetRight?: number;
}

/** The selected node's lesson on the center stage; the exercise itself happens in the target app. */
export function LearnLessonReader({
  node,
  loading,
  workspaceRoot,
  environmentId,
  zoomLevel,
  onZoomChange,
  canProposePatch,
  canResolvePatch,
  submittingProposal,
  busyPatchId,
  onSelectNode,
  onProposePatch,
  onResolvePatch,
  onReanchorPatch,
  onAskTutor,
  unmetPrerequisites = [],
  routeStepCount = 0,
  onBuildRoute,
  insetRight = 0,
}: LearnLessonReaderProps) {
  const gt = useGT();
  const [reanchoringPatch, setReanchoringPatch] = useState<LearnPatchRecord | null>(null);
  // Re-anchoring belongs to one module's orphaned patch; stepping to another module drops it.
  const activeReanchoringPatch =
    reanchoringPatch !== null &&
    node?.orphanedPatches.some((patch) => patch.id === reanchoringPatch.id)
      ? reanchoringPatch
      : null;
  const blocked = node?.status === "locked" && unmetPrerequisites.length > 0;

  return (
    <section
      aria-label={node?.title ?? gt("Lesson")}
      data-testid="learn-lesson-reader"
      className="flex min-h-0 flex-1 flex-col bg-background"
    >
      <ScrollArea scrollFade className="min-h-0 flex-1">
        {/* The inset sits inside the scroller so its scrollbar stays on the stage's right edge;
            narrow windows let the details card float over the lesson instead. */}
        <div
          data-testid="learn-lesson-content"
          className="md:pe-(--learn-lesson-inset-right)"
          style={
            insetRight > 0
              ? ({ "--learn-lesson-inset-right": `${insetRight}px` } as CSSProperties)
              : undefined
          }
        >
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-6 pt-5 pb-8">
            {node ? (
              <>
                {blocked ? (
                  <div
                    role="note"
                    data-testid="learn-locked-lesson-banner"
                    className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm"
                  >
                    <div className="flex items-start gap-2">
                      <LockIcon
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      />
                      <p className="min-w-0 text-foreground">
                        <T>
                          Read freely. The check unlocks once you own what this lesson builds on:
                        </T>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 ps-6">
                      {unmetPrerequisites.map((prereq) => (
                        <Button
                          key={prereq.slug}
                          size="xs"
                          variant="outline"
                          onClick={() => onSelectNode(prereq.slug)}
                        >
                          {prereq.title}
                        </Button>
                      ))}
                      {onBuildRoute ? (
                        // The details card, when shown, carries the primary Build route action.
                        <Button
                          size="xs"
                          variant={insetRight > 0 ? "outline" : "default"}
                          onClick={() => onBuildRoute(node.slug)}
                        >
                          <RouteIcon />
                          {gt("Build route ({count} steps)", { count: routeStepCount })}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                <LearnMaterialCanvas
                  node={node}
                  zoomLevel={zoomLevel}
                  cwd={workspaceRoot}
                  environmentId={environmentId}
                  canProposePatch={canProposePatch}
                  reanchoringPatch={activeReanchoringPatch}
                  submittingProposal={submittingProposal}
                  onCancelReanchor={() => setReanchoringPatch(null)}
                  onSelectNode={onSelectNode}
                  onProposePatch={onProposePatch}
                  onReanchorPatch={async (patchId, anchor) => {
                    const done = await onReanchorPatch(patchId, anchor);
                    if (done) setReanchoringPatch(null);
                    return done;
                  }}
                  onAskTutor={onAskTutor}
                />
                <LearnPatchProposalCard
                  node={node}
                  canResolvePatch={canResolvePatch}
                  busyPatchId={busyPatchId}
                  reanchoringPatchId={activeReanchoringPatch?.id ?? null}
                  onResolvePatch={onResolvePatch}
                  onStartReanchor={(patch) => {
                    setReanchoringPatch(patch);
                    if (zoomLevel !== "material") onZoomChange("material");
                  }}
                  onCancelReanchor={() => setReanchoringPatch(null)}
                />
              </>
            ) : loading ? (
              <div className="flex justify-center py-10">
                <Spinner size="sm" />
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-muted-foreground">
                <T>Select a node on the skill tree to read its lesson.</T>
              </p>
            )}
          </div>
        </div>
      </ScrollArea>
    </section>
  );
}
