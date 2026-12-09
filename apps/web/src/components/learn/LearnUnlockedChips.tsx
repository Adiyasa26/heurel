import type { LearnTreeNodeSummary } from "@t3tools/contracts/learn";
import { useGT } from "gt-react";
import { LockOpenIcon } from "lucide-react";

import { Button } from "~/components/ui/button";

/** The nodes a pass just opened: the reward is new territory, one click away. */
export function LearnUnlockedChips({
  nodes,
  onOpenNode,
}: {
  readonly nodes: ReadonlyArray<Pick<LearnTreeNodeSummary, "slug" | "title">>;
  readonly onOpenNode: (slug: string) => void;
}) {
  const gt = useGT();
  if (nodes.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="learn-unlocked"
      className="flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted-foreground"
    >
      <LockOpenIcon aria-hidden="true" className="size-3.5 shrink-0 text-success" />
      <span>
        {gt("Unlocked:", { $context: "followed by the learning steps a pass just opened" })}
      </span>
      {nodes.map((node) => (
        <Button key={node.slug} size="xs" variant="outline" onClick={() => onOpenNode(node.slug)}>
          {node.title}
        </Button>
      ))}
    </div>
  );
}
