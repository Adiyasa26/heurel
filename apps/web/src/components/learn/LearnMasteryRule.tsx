import type { LearnCognitiveType, LearnNodeStatus } from "@t3tools/contracts/learn";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";

/**
 * What owns a node of this `cognitiveType`, and why a passed check left it `active` when the
 * check's verifier or score does not meet that rule.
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
        return gt("Mastery: score at least 90% on its quiz.");
      case "procedure":
        return gt(
          "Mastery: pass a real check, not a quiz, before the third hint or in its Twin Rep.",
        );
      case "concept":
      case "design":
        return gt("Mastery: explain it back to the tutor.");
    }
  })();
  return (
    <div className={cn("flex flex-col gap-0.5 text-xs text-muted-foreground", className)}>
      <p data-testid="learn-mastery-rule">{rule}</p>
      {lastCheckPassed && status === "active" ? (
        <p role="note" data-testid="learn-mastery-mismatch" className="text-warning-foreground">
          {gt("Your last check passed, but it does not meet this rule, so the node stays active.")}
        </p>
      ) : null}
    </div>
  );
}
