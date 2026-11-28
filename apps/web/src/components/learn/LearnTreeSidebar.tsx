import type { LearnNodeStatus, LearnTreeSnapshot } from "@t3tools/contracts/learn";
import { T, useGT, Var } from "gt-react";
import {
  CheckCircle2Icon,
  CheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  FileTextIcon,
  LockIcon,
  Minimize2Icon,
  XIcon,
  ZoomInIcon,
} from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { ScrollArea } from "~/components/ui/scroll-area";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { cn } from "~/lib/utils";

import { buildLearnTreeDisplayRows } from "./learnPane.logic";

interface LearnTreeSidebarProps {
  readonly tree: LearnTreeSnapshot;
  readonly activeSlug: string | null;
  readonly hoistSlug: string | null;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onSelectNode: (slug: string) => void;
  readonly onHoist: (slug: string) => void;
  readonly onExitHoist: () => void;
}

function NodeStatusIcon({ status }: { readonly status: LearnNodeStatus }) {
  switch (status) {
    case "owned":
      return <CheckCircle2Icon aria-hidden="true" className="size-3.5 shrink-0 text-success" />;
    case "verified":
      return <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-info" />;
    case "active":
      return <CircleDotIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />;
    case "assisted":
      return <CircleDashedIcon aria-hidden="true" className="size-3.5 shrink-0 text-warning" />;
    case "stub":
      return (
        <FileTextIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      );
    case "locked":
      return <LockIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />;
  }
}

export function LearnTreeSidebar({
  tree,
  activeSlug,
  hoistSlug,
  open,
  onClose,
  onSelectNode,
  onHoist,
  onExitHoist,
}: LearnTreeSidebarProps) {
  const gt = useGT();

  if (!open) return null;

  const rows = buildLearnTreeDisplayRows(tree.nodes, hoistSlug);
  const hoistedNode =
    hoistSlug === null ? null : (tree.nodes.find((node) => node.slug === hoistSlug) ?? null);

  const statusTooltip = (status: LearnNodeStatus) => {
    switch (status) {
      case "owned":
        return gt("Owned: mastered independently");
      case "verified":
        return gt("Verified: passed with assistance");
      case "active":
        return gt("Active: ready to practice");
      case "assisted":
        return gt("Assisted: complete Twin Rep to own");
      case "stub":
        return gt("Reading node: no check required");
      case "locked":
        return gt("Locked: pass parent check to unlock");
    }
  };

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-20 bg-background/50 md:hidden"
        onClick={onClose}
      />
      <aside
        aria-label={gt("Living Tree navigation")}
        className="absolute inset-y-0 left-0 z-30 flex w-64 max-w-[82vw] shrink-0 flex-col border-r border-border/70 bg-background shadow-lg md:static md:z-auto md:w-60 md:shadow-none"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-foreground">{tree.title}</div>
            <div className="truncate font-mono text-2xs text-muted-foreground">{tree.courseId}</div>
          </div>
          <Button
            aria-label={gt("Close Living Tree")}
            size="icon-xs"
            variant="ghost"
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </div>

        {hoistedNode !== null ? (
          <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/40 px-3 py-1.5">
            <span className="truncate text-xs text-muted-foreground">
              <T>
                Focused: <Var>{hoistedNode.title}</Var>
              </T>
            </span>
            <Button size="micro" variant="outline" onClick={onExitHoist}>
              <Minimize2Icon />
              <T>Exit zoom</T>
            </Button>
          </div>
        ) : null}

        <ScrollArea className="min-h-0 flex-1">
          <nav className="flex flex-col gap-0.5 p-2" aria-label={gt("Course nodes")}>
            {rows.map(({ node, depth }) => {
              const isSelected = node.slug === activeSlug;
              const isHoistRoot = node.slug === hoistSlug;
              const isLocked = node.status === "locked";
              const indentPx = Math.min(depth, 5) * 14;

              return (
                <div
                  key={node.slug}
                  className={cn(
                    "group flex items-center gap-1 rounded-md pr-1 transition-colors",
                    isSelected ? "bg-accent text-accent-foreground" : "hover:bg-accent/50",
                    isLocked && "opacity-60",
                  )}
                  style={indentPx > 0 ? { paddingLeft: `${indentPx}px` } : undefined}
                >
                  <SharedTooltipTrigger
                    label={statusTooltip(node.status)}
                    side="right"
                    render={
                      <button
                        type="button"
                        aria-current={isSelected ? "page" : undefined}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        onClick={() => onSelectNode(node.slug)}
                      >
                        <NodeStatusIcon status={node.status} />
                        <span className="min-w-0 flex-1 truncate font-medium">{node.title}</span>
                      </button>
                    }
                  />

                  <div className="flex shrink-0 items-center gap-1">
                    {node.hasPendingTwinRep ? (
                      <Badge size="sm" variant="warning">
                        <T>Twin Rep</T>
                      </Badge>
                    ) : null}
                    {node.status === "stub" ? (
                      <Badge size="sm" variant="secondary">
                        <T>Stub</T>
                      </Badge>
                    ) : null}
                    {node.pendingProposalCount > 0 ? (
                      <Badge
                        size="sm"
                        variant="info"
                        title={gt(
                          "{count, plural, one {{count} pending proposal} other {{count} pending proposals}}",
                          {
                            count: node.pendingProposalCount,
                          },
                        )}
                      >
                        {node.pendingProposalCount}
                      </Badge>
                    ) : null}
                    {node.orphanedPatchCount > 0 ? (
                      <Badge
                        size="sm"
                        variant="error"
                        title={gt(
                          "{count, plural, one {{count} orphaned patch} other {{count} orphaned patches}}",
                          {
                            count: node.orphanedPatchCount,
                          },
                        )}
                      >
                        !{node.orphanedPatchCount}
                      </Badge>
                    ) : null}
                    {!isHoistRoot &&
                    (node.childrenSlugs.length > 0 || node.parentSlug !== undefined) ? (
                      <span className="opacity-70 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                        <SharedTooltipTrigger
                          label={gt("Zoom into {title}", { title: node.title })}
                          side="right"
                          render={
                            <Button
                              aria-label={gt("Zoom into {title}", { title: node.title })}
                              size="icon-micro"
                              variant="ghost"
                              onClick={() => onHoist(node.slug)}
                            >
                              <ZoomInIcon />
                            </Button>
                          }
                        />
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </nav>
        </ScrollArea>
      </aside>
    </>
  );
}
