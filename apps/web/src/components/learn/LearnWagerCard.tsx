import type {
  LearnNodeDocument,
  LearnWagerConfidence,
  LearnWagerSpec,
  LearnVerificationTier,
  LearnDisputeEvidenceInput,
  LearnRecordWagerInput,
} from "@heurel/contracts/learn";
import { T, useGT } from "gt-react";
import { useState, useId } from "react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Textarea } from "~/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { cn } from "~/lib/utils";

export function LearnTierBadge({ tier }: { readonly tier: LearnVerificationTier | undefined }) {
  if (!tier) return null;
  return (
    <Badge size="sm" variant="outline" className="w-fit">
      {tier === "tier1-executable" ? (
        <T>Checked by running</T>
      ) : tier === "tier2-causal-model" ? (
        <T>Concept check</T>
      ) : (
        <T>Practice only</T>
      )}
    </Badge>
  );
}

const WAGER_CONFIDENCES: ReadonlyArray<LearnWagerConfidence> = ["sure", "think-so", "guessing"];

function LearnConfidence({
  value,
  onChange,
}: {
  readonly value: LearnWagerConfidence | undefined;
  readonly onChange: (value: LearnWagerConfidence) => void;
}) {
  const labelId = useId();
  const gt = useGT();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span id={labelId} className="text-xs text-muted-foreground">
        {gt`Confidence`}
      </span>
      <ToggleGroup
        aria-labelledby={labelId}
        value={value === undefined ? [] : [value]}
        onValueChange={(values) => {
          const next = WAGER_CONFIDENCES.find((candidate) => candidate === values[0]);
          if (next !== undefined) onChange(next);
        }}
      >
        <ToggleGroupItem value="sure">
          <T>Sure</T>
        </ToggleGroupItem>
        <ToggleGroupItem value="think-so">
          <T>Think so</T>
        </ToggleGroupItem>
        <ToggleGroupItem value="guessing">
          <T>Guessing</T>
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

export type WagerChoice = Pick<
  LearnRecordWagerInput,
  "wagerId" | "selectedOptionId" | "confidence"
>;
type Claim = Pick<LearnDisputeEvidenceInput, "criterionId" | "learnerClaim">;
export interface LearnEvidenceActions {
  readonly onRecordWager?: ((input: WagerChoice) => Promise<boolean>) | undefined;
  readonly onDisputeEvidence?: ((input: Claim) => Promise<boolean>) | undefined;
}

export function LearnDispute({
  criterionId,
  disputes,
  onDisputeEvidence,
}: Pick<LearnEvidenceActions, "onDisputeEvidence"> &
  Pick<LearnNodeDocument, "disputes"> & { readonly criterionId?: string | undefined }) {
  const gt = useGT();
  const [claim, setClaim] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  if (
    sent ||
    disputes?.some(
      (d) => d.criterionId === criterionId && (d.status === "open" || d.status === "contested"),
    )
  )
    return (
      <Badge variant="warning">
        <T>Contested</T>
      </Badge>
    );
  if (!onDisputeEvidence) return null;
  if (claim === null)
    return (
      <Button size="sm" variant="outline" onClick={() => setClaim("")}>
        <T>Dispute verdict</T>
      </Button>
    );
  return (
    <div className="grid w-full gap-2">
      <Textarea
        aria-label={gt`Why do you disagree?`}
        placeholder={gt`Why do you disagree?`}
        maxLength={2000}
        value={claim}
        disabled={busy}
        onChange={(e) => setClaim(e.currentTarget.value)}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!claim.trim() || busy}
          onClick={async () => {
            setBusy(true);
            const ok = await onDisputeEvidence({
              ...(criterionId ? { criterionId } : {}),
              learnerClaim: claim.trim(),
            });
            setBusy(false);
            setSent(ok);
          }}
        >
          <T>Submit dispute</T>
        </Button>
        <Button size="sm" disabled={busy} variant="ghost" onClick={() => setClaim(null)}>
          <T>Cancel</T>
        </Button>
      </div>
    </div>
  );
}

export function LearnWagerCard({
  wager,
  evidence,
  disputes,
  onRecordWager,
  onDisputeEvidence,
}: LearnEvidenceActions &
  Pick<LearnNodeDocument, "evidence" | "disputes"> & { readonly wager: LearnWagerSpec }) {
  const name = useId();
  const [choice, setChoice] = useState<string>();
  const [confidence, setConfidence] = useState<LearnWagerConfidence>();
  const [committed, setCommitted] = useState<WagerChoice>();
  const [busy, setBusy] = useState(false);
  const recorded = evidence?.findLast(
    (e) => e.kind === "prediction_wager" && e.criterionId === wager.id,
  );
  const verdict = recorded ?? committed;
  const selected = verdict?.selectedOptionId ?? choice;
  const correct = recorded?.correct ?? selected === wager.correctOptionId;
  const graded = wager.verificationTier !== "ungraded-study-aid";
  return (
    <section className="mx-auto flex w-full max-w-[var(--learn-measure,36rem)] flex-col items-start gap-3 rounded-lg border bg-background p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <strong>
          <T>The Wager</T>
        </strong>
        <LearnTierBadge tier={wager.verificationTier} />
      </div>
      <fieldset
        className="grid w-full min-w-0 gap-1.5"
        disabled={busy || !!verdict || !onRecordWager}
      >
        <legend className="mb-3 leading-relaxed">{wager.prompt}</legend>
        {wager.codeSnippet ? (
          <pre className="mb-2 overflow-auto rounded-lg bg-muted p-3 text-xs">
            <code>{wager.codeSnippet}</code>
          </pre>
        ) : null}
        {wager.options.map((o) => (
          <label
            key={o.id}
            className={cn(
              "flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 wrap-anywhere",
              !verdict && "cursor-pointer hover:bg-control-hover",
              verdict && o.id === wager.correctOptionId
                ? "border-success bg-success/10"
                : selected === o.id && "border-primary",
            )}
          >
            <input
              type="radio"
              name={name}
              checked={selected === o.id}
              onChange={() => setChoice(o.id)}
            />
            {o.label}
          </label>
        ))}
      </fieldset>
      {verdict ? (
        <div role="status" className="grid w-full justify-items-start gap-2">
          <strong>
            {graded ? (
              correct ? (
                <T>Correct</T>
              ) : (
                <T>Check your prediction</T>
              )
            ) : (
              <T>Practice only</T>
            )}
          </strong>
          {graded && !correct && verdict.confidence === "sure" ? (
            <p className="rounded-lg bg-warning/10 p-2">
              <T>You were sure. Which assumption changed?</T>
            </p>
          ) : null}
          <p className="font-medium">
            {wager.options.find((o) => o.id === wager.correctOptionId)?.label}
          </p>
          <p className="leading-relaxed">{wager.explanation}</p>
          <LearnDispute
            criterionId={wager.id}
            disputes={disputes}
            onDisputeEvidence={onDisputeEvidence}
          />
        </div>
      ) : onRecordWager ? (
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <fieldset disabled={busy}>
            <LearnConfidence value={confidence} onChange={setConfidence} />
          </fieldset>
          <Button
            size="sm"
            disabled={!choice || !confidence || busy}
            onClick={async () => {
              if (!choice || !confidence) return;
              const input = { wagerId: wager.id, selectedOptionId: choice, confidence };
              setBusy(true);
              const ok = await onRecordWager(input);
              setBusy(false);
              if (ok) setCommitted(input);
            }}
          >
            <T>Reveal answer</T>
          </Button>
        </div>
      ) : (
        <T>Your connection does not have filesystem write permission.</T>
      )}
    </section>
  );
}
