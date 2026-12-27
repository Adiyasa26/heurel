import { useAtomValue } from "@effect/atom-react";
import {
  webPageReaderView,
  type WebPageReaderAction,
} from "@heurel/client-runtime/web-page-reader";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { AuthOrchestrationReadScope } from "@heurel/contracts/auth";
import { isManagedSettingPath } from "@heurel/contracts/managedPolicy";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react";
import { useState } from "react";

import { ensureLocalApi } from "../../localApi";
import { webPageReaderEnvironment as reader } from "../../rpc/webPageReader";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope, useEnvironmentScopeDenied } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSpeechModelSizeFormatter } from "../settings/SpeechModelComparison";

const unsupported = Atom.make(AsyncResult.initial());

export function useWebPageReader(environmentId: EnvironmentId) {
  const gt = useGT();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const denied = useEnvironmentScopeDenied(environmentId, AuthOrchestrationReadScope);
  const supported = canRead && config?.environment.capabilities?.webPageReader === true;
  const result = useAtomValue(
    supported ? reader.status({ environmentId, input: {} }) : unsupported,
  );
  const status = AsyncResult.getOrElse(result, () => null);
  const view = status && webPageReaderView(status);
  const allowed = useAtomValue(reader.install.permissionAtom(environmentId));
  const writable = allowed && !isManagedSettingPath(config?.managedPolicy, "webPageReader");
  const install = useAtomCommand(reader.install, { reportFailure: false });
  const cancel = useAtomCommand(reader.cancel, { reportFailure: false });
  const remove = useAtomCommand(reader.remove, { reportFailure: false });
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const [failedAction, setFailedAction] = useState<WebPageReaderAction | "skip" | null>(null);
  const computer = config?.environment.label ?? "";
  const run = async (action: WebPageReaderAction | "skip") => {
    if (busy || !writable || !status || !view) return false;
    if (
      action === "remove" &&
      !(await ensureLocalApi().dialogs.confirm(
        gt`Remove Firecrawl Local from ${{ computer }}? Your saved pages will stay.`,
        { variant: "destructive" },
      ))
    )
      return false;
    setBusy(true);
    setFailedAction(null);
    const target = { environmentId, input: {} };
    const outcome =
      action === "skip" || action === "switch"
        ? await update({
            environmentId,
            input: {
              patch: {
                webPageReader: action === "skip" ? { offered: true } : { enabled: !status.enabled },
              },
            },
          })
        : action === "remove" || action === "stop-using"
          ? await remove(target)
          : action === "cancel"
            ? await cancel(target)
            : await install({
                environmentId,
                input: { allowDownload: view.downloadBytes !== null },
              });
    setBusy(false);
    if (outcome._tag !== "Success") {
      setFailedAction(action);
      return false;
    }
    if (action === "install" && "work" in outcome.value) {
      return outcome.value.enabled && (outcome.value.copy !== null || outcome.value.work !== null);
    }
    return true;
  };
  return {
    status,
    view,
    computer,
    writable,
    busy,
    failedAction,
    run,
    offered: config?.settings.webPageReader?.offered === true,
    loading:
      config === null || (!canRead && !denied) || (supported && AsyncResult.isInitial(result)),
  };
}

type PageReader = ReturnType<typeof useWebPageReader>;

export function ReaderDetails({ reader }: { readonly reader: PageReader }) {
  const gt = useGT();
  const size = useSpeechModelSizeFormatter();
  const { status, view, computer } = reader;
  if (!status || !view) return reader.loading ? gt`Loading…` : gt`Couldn't check Firecrawl Local.`;
  const bytes = view.downloadBytes;
  const download = bytes === null ? null : size(bytes);
  const received = status.work?.type === "downloading" ? status.work.receivedBytes : 0;
  const description = () => {
    switch (view.state) {
      case "found":
        return gt`Already on ${{ computer }}, no download needed.`;
      case "found-in-use":
        return (
          <>
            {gt`On`} ·{" "}
            <bdi dir="ltr" className="break-all">
              {status.copy?.folder}
            </bdi>
          </>
        );
      case "found-unusable":
        return download
          ? gt`The copy on ${{ computer }} can't be used.`
          : gt`The copy on ${{ computer }} can't be used and no download is available.`;
      case "not-installed":
        return gt`Not installed`;
      case "not-available":
        return gt`Not available on ${{ computer }}.`;
      case "checking":
        return gt`Checking Firecrawl Local…`;
      case "on":
        return gt`On`;
      case "off":
        return gt`Off`;
      case "missing":
        return gt`Firecrawl Local isn't on ${{ computer }} yet.`;
      case "download-failed":
        return gt`Couldn't download Firecrawl Local. You can continue without it.`;
      case "download-unverified":
        return gt`The download couldn't be verified.`;
      case "downloading":
        return gt`${{ received: size(received) }} of ${{ total: download }} downloaded`;
    }
  };
  return (
    <div className="space-y-1.5">
      <div role="status">
        {description()}
        {download && view.state !== "downloading" && view.state !== "checking" ? (
          <> · {download}</>
        ) : null}
      </div>
      {view.state === "downloading" && bytes ? (
        <progress
          aria-label={gt`Download progress`}
          className="block h-1 w-full"
          value={received}
          max={bytes}
        />
      ) : null}
      {!status.hasBrowser && (
        <p>{gt`Chrome or Edge wasn't found on ${{ computer }}. Some pages may not open.`}</p>
      )}
      {!reader.writable && <p>{gt`You don't have permission to change this setting.`}</p>}
      {reader.failedAction && (
        <p role="alert" className="text-destructive">
          {reader.failedAction === "remove"
            ? gt`Couldn't remove Firecrawl Local.`
            : gt`Your settings could not be saved. Try again.`}
        </p>
      )}
    </div>
  );
}

export function ReaderExplanation({ computer }: { readonly computer: string }) {
  const gt = useGT();
  return (
    <>
      {gt`Firecrawl Local helps Heurel read pages that need a browser. Your tutor can also open public pages on ${{ computer }} while creating your course.`}{" "}
      {gt`Free. No account. Nothing is sent to Firecrawl.`}
    </>
  );
}
