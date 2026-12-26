import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { LearnNodeDocument } from "@heurel/contracts/learn";
import { getLearnAppFingerprint, resolveLearnAppHandoff } from "@heurel/shared/learnApps";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import { GaugeIcon, RepeatIcon } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { useClientSettings } from "~/hooks/useSettings";
import { formatDateTimeTimestamp } from "~/timestampFormat";

import {
  deriveLearnGuidance,
  deriveLearnTransferChallenge,
  learnEvidenceLedger,
  nextLearnTransferContextIndex,
  type LearnGuidanceLevel,
  type LearnGuidanceReason,
} from "./learnAdaptive.logic";
import { endLearnTransfer, startLearnTransfer, useLearnTransferMark } from "./learnTransferStore";

const LEVEL_LABELS: Record<LearnGuidanceLevel, string> = {
  worked: msg("Worked through"),
  guided: msg("Guided"),
  faded: msg("Fading support"),
  independent: msg("On your own"),
};

const REASON_COPY: Record<LearnGuidanceReason, string> = {
  "repeated-misses": msg(
    "Two misses in a row: every step's detail is open. Take the next hint rung if you stall.",
  ),
  "deep-hints": msg(
    "You've seen the worked fragment: redo it with the steps open, then try a clean run.",
  ),
  "open-mistakes": msg("A few open mistakes here: work with step details open and watch for them."),
  "recent-miss": msg("Last check missed: read the failing criterion, fix only that, check again."),
  hints: msg("Hints are in play: try the next step yourself before taking another rung."),
  "first-attempt": msg("First run: follow the steps; details open as you reach them."),
  "assisted-pass": msg(
    "You passed with help. Step details are folded now: try it from the step titles alone.",
  ),
  "unaided-pass": msg(
    "You passed on your own. Steps are folded: work from memory and open them only if stuck.",
  ),
};

/** Changed contexts per app domain; the challenge rotates through them on each unaided pass. */
const CONTEXT_SHIFTS = {
  design: [
    msg("Rebuild it in a phone frame (390 × 844) instead of the lesson's size."),
    msg("Apply it to a different screen, such as a settings page, not the lesson's example."),
    msg("Start from a blank file with your own content, not the lesson's."),
  ],
  office: [
    msg("Use a fresh sheet with different numbers, including one blank and one negative value."),
    msg("Put the data somewhere else on the sheet, so nothing can be copied over."),
    msg("Start from an empty file and type your own small dataset."),
  ],
  "3d": [
    msg("Use a different object and scale than the lesson's."),
    msg("Start from the default scene, not the lesson's file."),
    msg("Work from a different view angle, with the lesson closed."),
  ],
  other: [
    msg("Start from a blank file and use different input than the lesson's example."),
    msg("Change the names and values in the task, then solve it again."),
    msg("Solve it with the lesson closed, then compare."),
  ],
} as const;

function contextShifts(appId: string | undefined, appName: string | undefined) {
  const category =
    (appId === undefined ? undefined : getLearnAppFingerprint(appId)?.category) ??
    resolveLearnAppHandoff({ appName })?.fingerprint.category;
  return category === "design" || category === "office" || category === "3d"
    ? CONTEXT_SHIFTS[category]
    : CONTEXT_SHIFTS.other;
}

/**
 * The practice plan under a lesson: how much support the steps show given the learner's record,
 * what each kind of evidence says on its own, and the delayed changed-context challenge when the
 * server's review schedule says it is due.
 */
export function LearnAdaptivePractice({
  node,
  courseTargetApp,
  environmentId,
  workspaceRoot,
}: {
  readonly node: LearnNodeDocument;
  readonly courseTargetApp?: string | undefined;
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const scope = { environmentId, workspaceRoot, courseId: node.courseId, slug: node.slug };
  const mark = useLearnTransferMark(scope);
  const guidance = deriveLearnGuidance(node);
  const ledger = learnEvidenceLedger(node);
  const challenge = deriveLearnTransferChallenge(node, mark);
  const shifts = contextShifts(node.target?.appId, node.targetApp ?? courseTargetApp);
  const shiftIndex =
    challenge?.state.phase === "due" || mark === null
      ? nextLearnTransferContextIndex(node, shifts.length)
      : mark.contextIndex;
  const shift = m(shifts[shiftIndex % shifts.length]!);
  const recall = challenge?.mode === "recall";
  const hasEvidence = ledger.unaided + ledger.guided + ledger.tutorJudged + ledger.selfReport > 0;

  const start = () =>
    startLearnTransfer(scope, {
      afterEvidenceId: node.evidence?.at(-1)?.id ?? null,
      startedAt: new Date().toISOString(),
      hintLevelAtStart: node.hintLevel,
      peeked: false,
      contextIndex: shiftIndex,
    });
  const end = () => endLearnTransfer(scope);

  return (
    <section
      aria-label={gt`Practice plan`}
      data-testid="learn-adaptive-practice"
      data-level={guidance.level}
      data-transfer={challenge?.state.phase}
      className="flex flex-col gap-2.5 rounded-xl border border-border/70 bg-card/60 px-4 py-3"
    >
      <header className="flex flex-wrap items-center gap-2">
        <GaugeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="min-w-0 flex-1 text-sm font-semibold text-foreground">
          <T>Practice plan</T>
        </h2>
        <Badge variant="outline" size="sm" data-testid="learn-adaptive-level">
          {m(LEVEL_LABELS[guidance.level])}
        </Badge>
        {node.status === "owned" ? (
          <Badge variant="success" size="sm">
            {gt({ context: "regular mastery status of a lesson" })`Mastered`}
          </Badge>
        ) : null}
      </header>
      <p className="text-sm text-muted-foreground">{m(REASON_COPY[guidance.reason])}</p>

      {hasEvidence ? (
        <dl
          aria-label={gt`Evidence`}
          data-testid="learn-adaptive-ledger"
          className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
        >
          <LedgerItem label={gt`Unaided passes`} value={ledger.unaided} />
          <LedgerItem label={gt`Guided passes`} value={ledger.guided} />
          <LedgerItem label={gt`Tutor-judged`} value={ledger.tutorJudged} />
          <LedgerItem label={gt`Your word only`} value={ledger.selfReport} />
        </dl>
      ) : null}

      {challenge === null ? null : challenge.state.phase === "scheduled" ? (
        <p data-testid="learn-transfer-scheduled" className="text-xs text-muted-foreground">
          {recall
            ? gt`A cold recall check comes back when this review is due: ${{ due: formatDateTimeTimestamp(challenge.state.dueAt, timestampFormat) }}.`
            : gt`A changed-context challenge comes back when this review is due: ${{ due: formatDateTimeTimestamp(challenge.state.dueAt, timestampFormat) }}.`}
        </p>
      ) : (
        <div
          data-testid="learn-transfer-challenge"
          className="flex flex-col gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5"
        >
          <p className="flex items-center gap-2 text-sm font-medium text-foreground">
            <RepeatIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />
            {recall ? <T>Delayed recall check</T> : <T>Delayed transfer challenge</T>}
          </p>
          {challenge.state.phase === "due" ? (
            <>
              <p className="text-sm text-muted-foreground">
                {recall ? (
                  <T>
                    Your review is due. Retake the quiz with the lesson closed; a hint or shown
                    answers make it count as guided.
                  </T>
                ) : (
                  <T>
                    Your review is due. Do it again in a changed context: <Var>{shift}</Var> Steps
                    stay hidden, and peeking or a hint makes it count as guided.
                  </T>
                )}
              </p>
              <Button size="sm" className="self-start" onClick={start}>
                {recall ? <T>Start recall check</T> : <T>Start challenge</T>}
              </Button>
            </>
          ) : challenge.state.phase === "in-progress" ? (
            <>
              <p className="text-sm text-muted-foreground">
                {recall ? (
                  <T>Challenge on: answer the quiz below without rereading.</T>
                ) : (
                  <T>
                    Challenge on: <Var>{shift}</Var> Run the check when you're done; the check
                    grades the lesson's criteria, and the changed context is on your word.
                  </T>
                )}
              </p>
              <Button size="sm" variant="outline" className="self-start" onClick={end}>
                <T>Stop challenge</T>
              </Button>
            </>
          ) : (
            <>
              <p data-testid="learn-transfer-outcome" className="text-sm text-muted-foreground">
                {challenge.state.outcome === "unaided" ? (
                  challenge.state.variantChecked ? (
                    <T>Passed unaided on a fresh variant the check verified.</T>
                  ) : (
                    <T>Passed unaided after a delay. The context change is on your word.</T>
                  )
                ) : challenge.state.outcome === "guided" ? (
                  <T>Passed with help, so it counts as guided, not as transfer.</T>
                ) : challenge.state.outcome === "tutor-judged" ? (
                  <T>The tutor judged it a pass; that is not unaided evidence.</T>
                ) : (
                  <T>Missed. Support steps back up; try again when you're ready.</T>
                )}
              </p>
              <Button size="sm" variant="outline" className="self-start" onClick={end}>
                {challenge.state.outcome === "missed" ? <T>Close</T> : <T>Done</T>}
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function LedgerItem({ label, value }: { readonly label: string; readonly value: number }) {
  return (
    <div className="flex items-baseline gap-1">
      <dt>{label}</dt>
      <dd className="font-medium text-foreground tabular-nums">{value}</dd>
    </div>
  );
}
