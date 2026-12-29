import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { thrownErrorMessage } from "@heurel/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@heurel/client-runtime/state/runtime";
import { type EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import { parseLearnPracticeUrl } from "@heurel/shared/learnPracticeUrl";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ExternalLinkIcon,
  GlobeIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, useEffect, useEffectEvent, useRef, useState } from "react";

import { BrowserSurfaceSlot } from "~/browser/BrowserSurfaceSlot";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { ServerBrowserSurface, type ServerBrowserHandle } from "~/browser/ServerBrowserSurface";
import { openPreviewSession } from "~/components/preview/openPreviewSession";
import { previewBridge } from "~/components/preview/previewBridge";
import { PreviewPanelShell } from "~/components/preview/PreviewPanelShell";
import { usePreviewSession } from "~/components/preview/usePreviewSession";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { isElectron } from "~/env";
import { readLocalApi } from "~/localApi";
import {
  beginPreviewSessionClose,
  previewNavStatus,
  useThreadPreviewState,
} from "~/previewStateStore";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";

const PRACTICE_TAB_WIDTH_STORAGE_KEY = "heurel:learn-practice-tab-width";
const PRACTICE_TAB_DEFAULT_WIDTH = 560;
const PRIVACY_BANNER_DISMISSED_KEY = "heurel:learn-practice-tab:privacy-dismissed";

function readPrivacyBannerDismissed(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PRIVACY_BANNER_DISMISSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writePrivacyBannerDismissed(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PRIVACY_BANNER_DISMISSED_KEY, "1");
  } catch {}
}

function openExternalUrl(url: string): void {
  const api = readLocalApi();
  if (api) {
    void api.shell.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export interface LearnPracticeTabProps {
  readonly environmentId: EnvironmentId;
  readonly courseId: string;
  readonly url: string;
  readonly visible: boolean;
  readonly onClose: () => void;
}

/**
 * Learner-only browser tab shown beside a lesson. Opens a `learnerOnly` preview session that
 * server automation, broker routing, and desktop CDP relays refuse to read or control.
 */
export function LearnPracticeTab({
  environmentId,
  courseId,
  url,
  visible,
  onClose,
}: LearnPracticeTabProps) {
  const gt = useGT();
  const m = useMessages();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const useDesktopRuntime = isElectron && environmentId === primaryEnvironmentId;
  const threadId = ThreadId.make(`learn-practice:${courseId}`);
  const threadRef = scopeThreadRef(environmentId, threadId);

  usePreviewSession(threadRef);
  const previewState = useThreadPreviewState(threadRef);
  const openPreview = useAtomCommand(previewEnvironment.open, "open practice tab");
  const closePreview = useAtomCommand(previewEnvironment.close, "close practice tab");

  const [ownedTabId, setOwnedTabId] = useState<string | null>(null);
  const [serverReadyTabId, setServerReadyTabId] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [privacyDismissed, setPrivacyDismissed] = useState(readPrivacyBannerDismissed);
  const serverSurfaceRef = useRef<ServerBrowserHandle | null>(null);
  const activeTabIdRef = useRef<string | null>(null);
  const openingRef = useRef(false);
  const lastRequestedUrlRef = useRef<string | null>(null);
  const pendingNavUrlRef = useRef<string | null>(null);
  const sessionGenerationRef = useRef(0);

  const learnerSessions = Object.values(previewState.sessions).filter(
    (session) => session.learnerOnly === true,
  );
  const activeSnapshot =
    (ownedTabId ? (previewState.sessions[ownedTabId] ?? null) : null) ?? learnerSessions[0] ?? null;
  const tabId = activeSnapshot?.tabId ?? ownedTabId;
  const runtimeTabId = tabId
    ? previewRuntimeTabId(threadRef, previewState.serverEpoch, tabId)
    : null;
  const isServerTab = activeSnapshot ? activeSnapshot.runtime === "server" : !useDesktopRuntime;
  const isServerReady = !isServerTab || (tabId !== null && serverReadyTabId === tabId);
  const desktopOverlay =
    tabId && !isServerTab ? (previewState.desktopByTabId[tabId] ?? null) : null;
  const navStatus = previewNavStatus(activeSnapshot, desktopOverlay);
  const currentUrl = navStatus._tag === "Idle" ? url : navStatus.url;
  const canGoBack = desktopOverlay?.canGoBack ?? activeSnapshot?.canGoBack ?? false;
  const canGoForward = desktopOverlay?.canGoForward ?? activeSnapshot?.canGoForward ?? false;
  const loading = desktopOverlay?.loading ?? navStatus._tag === "Loading";
  const loadFailed = navStatus._tag === "LoadFailed" ? navStatus : null;

  const [draftAddress, setDraftAddress] = useState(url);
  const [syncedUrl, setSyncedUrl] = useState(url);
  if (currentUrl !== syncedUrl) {
    setSyncedUrl(currentUrl);
    setDraftAddress(currentUrl);
  }

  const closeActiveSession = useEffectEvent((closingTabId: string | null) => {
    if (!closingTabId) return;
    beginPreviewSessionClose(threadRef, closingTabId);
    void closePreview({
      environmentId,
      input: { threadId, tabId: closingTabId },
    });
  });

  const closeAllLearnerSessions = useEffectEvent((extraTabId?: string | null) => {
    const tabIds = new Set<string>(learnerSessions.map((session) => session.tabId));
    if (extraTabId) tabIds.add(extraTabId);
    for (const closingTabId of tabIds) {
      closeActiveSession(closingTabId);
    }
  });

  const navigateExistingTab = useEffectEvent((targetUrl: string) => {
    if (isServerTab) {
      serverSurfaceRef.current?.navigate(targetUrl);
      return;
    }
    if (runtimeTabId) {
      void previewBridge?.navigate(runtimeTabId, targetUrl);
    }
  });

  const startPracticeSession = useEffectEvent(
    async (
      initialUrl: string,
      generation: number,
    ): Promise<
      | { readonly ok: true; readonly tabId: string }
      | { readonly ok: false; readonly error: string }
      | null
    > => {
      const parsed = parseLearnPracticeUrl(initialUrl);
      if (parsed === undefined) {
        return { ok: false, error: m(msg("Practice tabs only open public web pages.")) };
      }
      openingRef.current = true;
      const result = await openPreviewSession({
        openPreview,
        threadRef,
        url: parsed.href,
        runtime: useDesktopRuntime ? "desktop" : "server",
        learnerOnly: true,
      });
      openingRef.current = false;
      if (sessionGenerationRef.current !== generation) {
        if (result._tag === "Success") closeActiveSession(result.value.tabId);
        return null;
      }
      if (result._tag === "Failure") {
        if (isAtomCommandInterrupted(result)) return null;
        return {
          ok: false,
          error:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            m(msg("Could not open the practice tab.")),
        };
      }
      return { ok: true, tabId: result.value.tabId };
    },
  );

  const readInitialUrl = useEffectEvent(() => lastRequestedUrlRef.current ?? url);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- owns the learner-only preview session lifecycle for the mounted practice tab and closes all learner sessions on unmount
  useEffect(() => {
    const generation = ++sessionGenerationRef.current;
    const initialUrl = readInitialUrl();
    lastRequestedUrlRef.current = initialUrl;
    void startPracticeSession(initialUrl, generation).then((outcome) => {
      if (!outcome || sessionGenerationRef.current !== generation) return;
      if (!outcome.ok) {
        setOpenError(outcome.error);
        return;
      }
      activeTabIdRef.current = outcome.tabId;
      const latestUrl = lastRequestedUrlRef.current;
      if (latestUrl && latestUrl !== initialUrl) {
        const parsedLatest = parseLearnPracticeUrl(latestUrl);
        if (parsedLatest !== undefined) pendingNavUrlRef.current = parsedLatest.href;
      }
      setOpenError(null);
      setOwnedTabId(outcome.tabId);
    });
    return () => {
      sessionGenerationRef.current += 1;
      const closing = activeTabIdRef.current;
      activeTabIdRef.current = null;
      pendingNavUrlRef.current = null;
      closeAllLearnerSessions(closing);
    };
  }, []);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- navigates or opens the learner-only practice tab when the learner switches to a lesson with a different practice URL
  useEffect(() => {
    if (lastRequestedUrlRef.current === url) return;
    lastRequestedUrlRef.current = url;
    const parsed = parseLearnPracticeUrl(url);
    if (activeTabIdRef.current) {
      if (parsed === undefined) return;
      if (isServerTab && (!isServerReady || serverSurfaceRef.current === null)) {
        pendingNavUrlRef.current = parsed.href;
      } else {
        navigateExistingTab(parsed.href);
      }
      return;
    }
    if (!openingRef.current) {
      const generation = sessionGenerationRef.current;
      const requestedUrl = url;
      void startPracticeSession(requestedUrl, generation).then((outcome) => {
        if (!outcome || sessionGenerationRef.current !== generation) return;
        if (!outcome.ok) {
          setOpenError(outcome.error);
          return;
        }
        activeTabIdRef.current = outcome.tabId;
        const latestUrl = lastRequestedUrlRef.current;
        if (latestUrl && latestUrl !== requestedUrl) {
          const parsedLatest = parseLearnPracticeUrl(latestUrl);
          if (parsedLatest !== undefined) pendingNavUrlRef.current = parsedLatest.href;
        }
        setOpenError(null);
        setOwnedTabId(outcome.tabId);
      });
    }
  }, [url, isServerTab, isServerReady]);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- flushes a lesson URL change that arrived while the initial practice tab session or server stream was still connecting
  useEffect(() => {
    if (!tabId || !runtimeTabId) return;
    const pending = pendingNavUrlRef.current;
    if (pending === null) return;
    if (isServerTab && (!isServerReady || serverSurfaceRef.current === null)) return;
    pendingNavUrlRef.current = null;
    navigateExistingTab(pending);
  }, [tabId, runtimeTabId, isServerTab, isServerReady]);

  const handleClose = () => {
    const closing = activeTabIdRef.current ?? tabId;
    activeTabIdRef.current = null;
    closeAllLearnerSessions(closing);
    onClose();
  };

  const handleBack = () => {
    if (isServerTab) serverSurfaceRef.current?.history(-1);
    else if (runtimeTabId) void previewBridge?.goBack(runtimeTabId);
  };

  const handleForward = () => {
    if (isServerTab) serverSurfaceRef.current?.history(1);
    else if (runtimeTabId) void previewBridge?.goForward(runtimeTabId);
  };

  const handleReload = () => {
    if (isServerTab) serverSurfaceRef.current?.reload();
    else if (runtimeTabId) void previewBridge?.refresh(runtimeTabId);
  };

  const handleSubmitAddress = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const raw = draftAddress.trim();
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    const parsed = parseLearnPracticeUrl(withScheme);
    if (parsed === undefined) {
      setAddressError(
        gt`Practice tabs only open public web pages (local and private addresses are blocked).`,
      );
      return;
    }
    setAddressError(null);
    navigateExistingTab(parsed.href);
  };

  const dismissPrivacyBanner = () => {
    writePrivacyBannerDismissed();
    setPrivacyDismissed(true);
  };

  const safeFallbackUrl = parseLearnPracticeUrl(url)?.href;
  const safeExternalUrl = parseLearnPracticeUrl(currentUrl)?.href ?? safeFallbackUrl;
  const blockedByGuard =
    loadFailed !== null &&
    (loadFailed.code === -20 || loadFailed.description.includes("ERR_BLOCKED_BY_CLIENT"));

  return (
    <PreviewPanelShell
      mode="inline"
      widthStorageKey={PRACTICE_TAB_WIDTH_STORAGE_KEY}
      defaultWidth={PRACTICE_TAB_DEFAULT_WIDTH}
      workspaceLabel={gt`Practice tab`}
    >
      <section
        aria-label={gt`Practice tab`}
        data-testid="learn-practice-tab"
        className="flex min-h-0 flex-1 flex-col bg-background"
      >
        <header className="flex items-center gap-1.5 border-b border-border px-2.5 py-1.5">
          <SharedTooltipTrigger
            label={gt`Back`}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={!canGoBack || !tabId}
                aria-label={gt`Back`}
                onClick={handleBack}
              />
            }
          >
            <ArrowLeftIcon />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={gt`Forward`}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={!canGoForward || !tabId}
                aria-label={gt`Forward`}
                onClick={handleForward}
              />
            }
          >
            <ArrowRightIcon />
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            label={gt`Reload`}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={!tabId}
                aria-label={gt`Reload`}
                onClick={handleReload}
              />
            }
          >
            <RefreshCwIcon className={loading ? "animate-spin" : undefined} />
          </SharedTooltipTrigger>

          <form onSubmit={handleSubmitAddress} className="min-w-0 flex-1">
            <Input
              dir="ltr"
              size="sm"
              aria-label={gt`Practice URL`}
              value={draftAddress}
              onChange={(event) => {
                setDraftAddress(event.currentTarget.value);
                if (addressError !== null) setAddressError(null);
              }}
            />
          </form>

          <SharedTooltipTrigger
            label={gt`Open in browser`}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={!safeExternalUrl}
                aria-label={gt`Open in browser`}
                onClick={() => {
                  if (safeExternalUrl) openExternalUrl(safeExternalUrl);
                }}
              />
            }
          >
            <ExternalLinkIcon />
          </SharedTooltipTrigger>

          <SharedTooltipTrigger
            label={gt`Close practice tab`}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                data-testid="learn-practice-tab-close"
                aria-label={gt`Close practice tab`}
                onClick={handleClose}
              />
            }
          >
            <XIcon />
          </SharedTooltipTrigger>
        </header>

        {!privacyDismissed ? (
          <div
            role="note"
            data-testid="learn-practice-tab-privacy-banner"
            className="flex items-center gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
          >
            <ShieldCheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
            <p className="min-w-0 flex-1">
              <T>Your tutor cannot see or click here until you press 'Show my tutor'.</T>
            </p>
            <Button
              size="xs"
              variant="ghost-muted"
              data-testid="learn-practice-tab-privacy-dismiss"
              onClick={dismissPrivacyBanner}
            >
              <T>Got it</T>
            </Button>
          </div>
        ) : null}

        {addressError ? (
          <div
            role="alert"
            data-testid="learn-practice-tab-address-error"
            className="border-b border-destructive/30 bg-destructive/8 px-3 py-1.5 text-xs text-destructive"
          >
            {addressError}
          </div>
        ) : null}

        <div className="relative flex min-h-0 flex-1 flex-col">
          {openError ? (
            <div
              role="alert"
              data-testid="learn-practice-tab-error"
              className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
            >
              <GlobeIcon aria-hidden="true" className="size-6 text-muted-foreground" />
              <p className="max-w-xs text-sm text-muted-foreground">{openError}</p>
              <div className="flex flex-wrap justify-center gap-2">
                {safeFallbackUrl ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => openExternalUrl(safeFallbackUrl)}
                  >
                    <ExternalLinkIcon />
                    <T>Open in browser</T>
                  </Button>
                ) : null}
                <Button size="xs" variant="ghost-muted" onClick={handleClose}>
                  <T>Close practice tab</T>
                </Button>
              </div>
            </div>
          ) : !tabId || !runtimeTabId ? (
            <div className="flex flex-1 items-center justify-center">
              <Spinner size="sm" />
            </div>
          ) : (
            <>
              {isServerTab ? (
                <ServerBrowserSurface
                  ref={serverSurfaceRef}
                  environmentId={environmentId}
                  threadId={threadId}
                  tabId={tabId}
                  visible={visible}
                  onControl={(control) => {
                    setServerReadyTabId(
                      control?.canOperate === true && control.controller === "you" ? tabId : null,
                    );
                  }}
                  className="min-h-0 flex-1"
                />
              ) : (
                <BrowserSurfaceSlot
                  tabId={runtimeTabId}
                  visible={visible && !blockedByGuard}
                  className="min-h-0 flex-1"
                />
              )}
              {blockedByGuard ? (
                <div
                  role="alert"
                  data-testid="learn-practice-tab-blocked"
                  className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center"
                >
                  <ShieldCheckIcon aria-hidden="true" className="size-6 text-muted-foreground" />
                  <p className="max-w-xs text-sm text-foreground">
                    <T>Blocked a local or private address</T>
                  </p>
                  <p className="max-w-xs text-xs text-muted-foreground">
                    <T>
                      Practice tabs only open public web pages to protect your computer and local
                      network.
                    </T>
                  </p>
                  {safeFallbackUrl ? (
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => navigateExistingTab(safeFallbackUrl)}
                    >
                      <T>Return to lesson page</T>
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </section>
    </PreviewPanelShell>
  );
}
