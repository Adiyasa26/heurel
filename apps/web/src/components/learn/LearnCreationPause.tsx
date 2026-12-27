import { thrownErrorMessage } from "@heurel/client-runtime/errors";
import { squashAtomCommandFailure } from "@heurel/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@heurel/client-runtime/state/shell";
import { threadLimitNoticeResetAt } from "@heurel/client-runtime/state/thread-execution";
import { AuthOrchestrationOperateScope } from "@heurel/contracts/auth";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useDeadlinePassed, useNowAfter } from "~/hooks/useDeadline";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { newMessageId } from "~/lib/utils";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { formatUpcomingTimestamp } from "~/timestampFormat";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { chatGptLimitNotice, limitRecoveryScheduleState } from "../chat/UsageLimitRecoveryBanner";
import { Button } from "../ui/button";

export function LearnCreationPause({
  shell,
  busy,
  onChooseTutor,
  onPending,
}: {
  shell: EnvironmentThreadShell;
  busy: boolean;
  onChooseTutor: ((tutor: ModelSelection) => void) | null;
  onPending: (pending: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [error, setError] = useState<string | null>(null);
  const { environmentId, id: threadId, latestRun, modelSelection, snoozedUntil } = shell;
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const provider = entries.find(
    (entry) => entry.instanceId === shell.providerInstanceId,
  )?.displayName;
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
  const time =
    shownAt && formatUpcomingTimestamp(shownAt, settings.timestampFormat, undefined, undefined, m);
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
                once: true,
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
  return (
    <>
      <div role="status" className="max-w-full space-y-1 wrap-anywhere text-sm">
        <p>
          {notice?.title ??
            (provider
              ? gt`You've reached your ${{ provider }} usage limit.`
              : gt`You've reached your usage limit.`)}
        </p>
        {notice?.description && <p>{notice.description}</p>}
        <p>
          {scheduled && time
            ? gt`Writing will resume ${{ time }}. You can leave this page.`
            : passed
              ? gt`Your usage limit has reset.`
              : time
                ? gt`Your limit resets ${{ time }}.`
                : gt`We don't know when your limit resets. You can try again now.`}
        </p>
        <p className="text-muted-foreground">
          <T>Your course plan is saved.</T>
        </p>
        {notice?.action}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex max-w-full flex-wrap items-center justify-center gap-2">
        {canOperate &&
          latestRun &&
          !settled &&
          !requestPending &&
          (manual || schedule?.canSchedule) && (
            <Button
              disabled={busy}
              variant={scheduled ? "outline" : "default"}
              onClick={() => void resume()}
            >
              {scheduled ? gt`Cancel auto-resume` : manual ? gt`Resume now` : gt`Resume at reset`}
            </Button>
          )}
        {onChooseTutor && !scheduled && (
          <ProviderModelPicker
            environmentId={environmentId}
            activeInstanceId={modelSelection.instanceId}
            model={modelSelection.model}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={getCustomModelOptionsByInstance(settings, providers)}
            triggerLabel={gt`Choose another tutor`}
            disabled={busy}
            onInstanceModelChange={(instanceId, model) => {
              if (instanceId !== modelSelection.instanceId || model !== modelSelection.model)
                onChooseTutor({ instanceId, model });
            }}
          />
        )}
      </div>
    </>
  );
}
