import type { LearnCognitiveType, LearnNodeStatus } from "@t3tools/contracts/learn";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";

/**
 * How a node of this `cognitiveType` earns Gold, and a friendly note when a passed check counted
 * toward progress but was not the kind of evidence Gold asks for.
 */
export function LearnMasteryRule({
  cognitiveType,
  status,
  lastCheckPassed,
  className,
}: {
  readonly cognitiveType: LearnCognitiveType;
  readonly status: LearnNodeStatus;
  readonly lastCheckPassed: boolean;
  readonly className?: string;
}) {
  const gt = useGT();
  const rule = (() => {
    switch (cognitiveType) {
      case "memory":
        return gt("Gold: score 90% or more on its quiz, on your own.");
      case "procedure":
        return gt("Gold: pass the real check solo, or nail a quick 30-second solo lap.");
      case "concept":
      case "design":
        return gt("Gold: explain it back to the tutor in your own words.");
    }
  })();
  return (
    <div className={cn("flex flex-col gap-0.5 text-xs text-muted-foreground", className)}>
      <p data-testid="learn-mastery-rule">{rule}</p>
      {lastCheckPassed && status === "active" ? (
        <p role="note" data-testid="learn-mastery-mismatch" className="text-warning-foreground">
          {gt("Nice, that passed! Gold here comes from the step above, so give that a go next.")}
        </p>
      ) : null}
    </div>
  );
}
