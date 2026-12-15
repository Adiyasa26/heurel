import type { LearnCognitiveType, LearnNodeStatus } from "@t3tools/contracts/learn";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";

/** Explains the evidence needed for mastery when a passing check alone is insufficient. */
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
        return gt`Mastery: score 90% or more on its quiz, on your own.`;
      case "procedure":
        return gt`Mastery: pass the real check solo, or nail a quick 30-second solo lap.`;
      case "concept":
      case "design":
        return gt`Tutor feedback is provisional. Only verified work earns Mastery.`;
    }
  })();
  return (
    <div className={cn("flex flex-col gap-0.5 text-xs text-muted-foreground", className)}>
      <p data-testid="learn-mastery-rule">{rule}</p>
      {lastCheckPassed && status === "active" ? (
        <p role="note" data-testid="learn-mastery-mismatch" className="text-warning-foreground">
          {gt`Passed. Mastery still needs independent evidence.`}
        </p>
      ) : null}
    </div>
  );
}
