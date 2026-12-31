import { thrownErrorMessage } from "@heurel/client-runtime/errors";
import { squashAtomCommandFailure } from "@heurel/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@heurel/client-runtime/state/shell";
import { threadLimitNoticeResetAt } from "@heurel/client-runtime/state/thread-execution";
import { AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import { useGT, useMessages } from "gt-react";
import { GaugeIcon } from "lucide-react";
import { useState } from "react";
import { useDeadlinePassed, useNowAfter } from "~/hooks/useDeadline";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { newMessageId } from "~/lib/utils";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { formatUpcomingAt, formatUpcomingTimestamp } from "~/timestampFormat";
import { chatGptLimitNotice, limitRecoveryScheduleState } from "../chat/UsageLimitRecoveryBanner";
import { InlineButton } from "../ui/button";

/** The banner over the creation line while the tutor's usage limit keeps the course from going on. */
export function LearnCreationLimit({
  shell,
  tutor,
  busy,
  onPending,
}: {
  shell: EnvironmentThreadShell;
  /** The model's short name. */
  tutor: string | undefined;
  busy: boolean;
  onPending: (pending: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [error, setError] = useState<string | null>(null);
  const { environmentId, id: threadId, latestRun, modelSelection, snoozedUntil } = shell;
  const settings = useEnvironmentSettings(environmentId);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const update = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const now = useNowAfter(snoozedUntil ? Date.parse(snoozedUntil) : null);
  const resetAt = threadLimitNoticeResetAt(shell, now);
  const settled = shell.settledOverride === "settled";
  const requestPending = shell.hasPendingApprovals || shell.hasPendingUserInput;
  const schedule =
    latestRun &&
    limitRecoveryScheduleState({
      runId: latestRun.runId,
      resetAt,
      stoppedAt: latestRun.completedAt ?? latestRun.requestedAt ?? shell.updatedAt,
      settled,
      requestPending,
      recovery: shell.limitRecovery ?? null,
      snoozedUntil,
    });
  const passed = useDeadlinePassed(resetAt ? Date.parse(resetAt) : null);
  const scheduled = schedule?.resumes;
  const shownAt = scheduled ? schedule.displayAt : resetAt;
  const formatTime = scheduled ? formatUpcomingAt : formatUpcomingTimestamp;
  const time = shownAt && formatTime(shownAt, settings.timestampFormat, undefined, undefined, m);
  const notice = chatGptLimitNotice(shell.runtime?.lastErrorCode ?? null, m);
  const manual = !scheduled && (passed || !resetAt);
  const resume = async () => {
    if (busy || !latestRun) return;
    onPending(true);
    setError(null);
    const result =
      manual || !resetAt
        ? await start({
            environmentId,
            input: {
              threadId,
              manualContinuationOfRunId: latestRun.runId,
              modelSelection,
              message: { messageId: newMessageId(), role: "user", text: "", attachments: [] },
              runtimeMode: shell.runtimeMode,
              interactionMode: shell.interactionMode,
              dispatchMode: "start",
            },
          })
        : await update({
            environmentId,
            input: {
              threadId,
              limitRecovery: {
                runId: latestRun.runId,
                resetAt,
                autoResume: !scheduled,
              },
            },
          });
    onPending(false);
    if (result._tag === "Failure") {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ??
          (manual ? gt`Could not resume thread.` : gt`Could not change auto-resume`),
      );
    }
  };
  const canResume =
    canOperate && latestRun && !settled && !requestPending && (manual || schedule?.canSchedule);
  return (
    <div className="mx-5 rounded-t-md border border-b-0 border-warning/35 bg-warning/9 py-1.5 ps-3 pe-3 text-start text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <GaugeIcon aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
        <p role="status" className="min-w-36 flex-1 wrap-anywhere">
          <strong className="font-semibold">
            {scheduled && time
              ? gt`Goes on ${{ time }}.`
              : (notice?.title ??
                (tutor ? gt`${{ tutor }} limit reached.` : gt`Usage limit reached.`))}
          </strong>{" "}
          <span className="text-muted-foreground">
            {scheduled && time
              ? gt`You can leave this page.`
              : passed
                ? gt`Your usage limit has reset.`
                : time
                  ? gt`Resets ${{ time }}`
                  : gt`We don't know when your limit resets. You can try again now.`}
          </span>
        </p>
        {canResume && (
          <InlineButton touchTarget="padded" disabled={busy} onClick={() => void resume()}>
            {scheduled ? gt`Cancel auto-resume` : manual ? gt`Resume now` : gt`Resume at reset`}
          </InlineButton>
        )}
        {notice?.action}
      </div>
      {notice?.description && <p className="mt-1">{notice.description}</p>}
      {error && (
        <p role="alert" className="mt-1 text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
