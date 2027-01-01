import { scopeThreadRef } from "@heurel/client-runtime/environment";
import { thrownErrorMessage } from "@heurel/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@heurel/client-runtime/state/runtime";
import { type EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import {
  LEARN_PRACTICE_SNAPSHOT_MAX_BYTES,
  LEARN_PRACTICE_SNAPSHOT_QUESTION_MAX_CHARS,
  type LearnPracticeSnapshotMimeType,
  type LearnReviewPracticeSnapshotResult,
} from "@heurel/contracts/learn";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { parseLearnPracticeUrl } from "@heurel/shared/learnPracticeUrl";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CameraIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LightbulbIcon,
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
import { Checkbox } from "~/components/ui/checkbox";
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
import type { LearnCallResult } from "~/rpc/learn";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { previewEnvironment } from "~/state/preview";
import { useAtomCommand } from "~/state/use-atom-command";

const PRACTICE_TAB_WIDTH_STORAGE_KEY = "heurel:learn-practice-tab-width";
const PRACTICE_TAB_DEFAULT_WIDTH = 560;
const PRIVACY_BANNER_DISMISSED_KEY = "heurel:learn-practice-tab:privacy-dismissed";
const SNAPSHOT_PRIVACY_SEEN_KEY = "heurel:learn-practice-snapshot:privacy-seen";

export interface CapturedPracticeSnapshot {
  readonly imageBase64: string;
  readonly mimeType: LearnPracticeSnapshotMimeType;
  readonly previewDataUrl: string;
  readonly sizeBytes: number;
}

export interface PracticeSnapshotReviewRequest {
  readonly imageBase64: string;
  readonly mimeType: LearnPracticeSnapshotMimeType;
  readonly learnerQuestion?: string | undefined;
  readonly recordAsCheck: boolean;
  readonly modelSelection?: ModelSelection | undefined;
}

interface PendingPracticeSnapshot extends CapturedPracticeSnapshot {
  readonly lessonKey: string;
  readonly modelSelection?: ModelSelection | undefined;
  readonly modelLabel?: string | undefined;
}

function readLocalFlag(key: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeLocalFlag(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, "1");
  } catch {}
}

function readPrivacyBannerDismissed(): boolean {
  return readLocalFlag(PRIVACY_BANNER_DISMISSED_KEY);
}

function writePrivacyBannerDismissed(): void {
  writeLocalFlag(PRIVACY_BANNER_DISMISSED_KEY);
}

function readSnapshotPrivacySeen(): boolean {
  return readLocalFlag(SNAPSHOT_PRIVACY_SEEN_KEY);
}

function writeSnapshotPrivacySeen(): void {
  writeLocalFlag(SNAPSHOT_PRIVACY_SEEN_KEY);
}

function dataUrlToBase64AndSize(
  dataUrl: string,
): { readonly base64: string; readonly sizeBytes: number } | null {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return null;
  const base64 = dataUrl.slice(comma + 1);
  if (base64.length === 0) return null;
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const sizeBytes = Math.floor((base64.length * 3) / 4) - padding;
  return sizeBytes > 0 ? { base64, sizeBytes } : null;
}

function captureCanvasSnapshot(canvas: HTMLCanvasElement): CapturedPracticeSnapshot | null {
  if (canvas.width <= 0 || canvas.height <= 0) return null;
  try {
    const pngUrl = canvas.toDataURL("image/png");
    const png = dataUrlToBase64AndSize(pngUrl);
    if (png && png.sizeBytes <= LEARN_PRACTICE_SNAPSHOT_MAX_BYTES) {
      return {
        imageBase64: png.base64,
        mimeType: "image/png",
        previewDataUrl: pngUrl,
        sizeBytes: png.sizeBytes,
      };
    }
    for (const quality of [0.85, 0.7, 0.55]) {
      const jpegUrl = canvas.toDataURL("image/jpeg", quality);
      const jpeg = dataUrlToBase64AndSize(jpegUrl);
      if (jpeg && jpeg.sizeBytes <= LEARN_PRACTICE_SNAPSHOT_MAX_BYTES) {
        return {
          imageBase64: jpeg.base64,
          mimeType: "image/jpeg",
          previewDataUrl: jpegUrl,
          sizeBytes: jpeg.sizeBytes,
        };
      }
    }
  } catch {
    return null;
  }
  return null;
}

async function captureDesktopMemorySnapshot(
  runtimeTabId: string,
): Promise<CapturedPracticeSnapshot | null> {
  if (!previewBridge) return null;
  try {
    const captured = await previewBridge.captureMemorySnapshot(runtimeTabId);
    if (captured.sizeBytes <= 0 || captured.sizeBytes > LEARN_PRACTICE_SNAPSHOT_MAX_BYTES) {
      return null;
    }
    return {
      imageBase64: captured.imageBase64,
      mimeType: captured.mimeType,
      previewDataUrl: `data:${captured.mimeType};base64,${captured.imageBase64}`,
      sizeBytes: captured.sizeBytes,
    };
  } catch {
    return null;
  }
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
  readonly embedded?: boolean;
  readonly onAddressChange?: (address: string) => void;
  readonly savedAddress?: string | undefined;
  readonly onEditAddress?: (address: string) => void;
  readonly visible: boolean;
  readonly onClose?: () => void;
  /** Active lesson slug; switching lessons clears ephemeral practice hints and previews. */
  readonly lessonSlug?: string | undefined;
  /** Stable lesson/results key; changing it invalidates in-flight captures and reviews. */
  readonly lessonKey?: string | undefined;
  /** Resolved tutor model selection bound into the preview confirmation. */
  readonly targetModelSelection?: ModelSelection | undefined;
  /** Human-readable provider/model name shown in the preview confirmation. */
  readonly targetModelLabel?: string | undefined;
  /** Enables the "Show my tutor" one-picture button when supported by the server. */
  readonly canShowTutor?: boolean | undefined;
  /** Offers "Check with this picture" (Silver at most) inside the preview dialog. */
  readonly canCheckWithPicture?: boolean | undefined;
  /** Sends the confirmed in-memory screenshot to the tool-free vision review RPC. */
  readonly onReviewSnapshot?:
    | ((
        request: PracticeSnapshotReviewRequest,
      ) => Promise<LearnCallResult<LearnReviewPracticeSnapshotResult>>)
    | undefined;
  /** Optional capture override for deterministic tests. */
  readonly captureSnapshot?: (() => Promise<CapturedPracticeSnapshot | null>) | undefined;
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
  lessonSlug,
  lessonKey,
  targetModelSelection,
  targetModelLabel,
  canShowTutor = false,
  canCheckWithPicture = false,
  onReviewSnapshot,
  captureSnapshot,
  embedded,
  onAddressChange,
  savedAddress,
  onEditAddress,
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
  const [snapshotPrivacySeen, setSnapshotPrivacySeen] = useState(readSnapshotPrivacySeen);
  const effectiveLessonKey = lessonKey ?? lessonSlug ?? "";
  const [capturingSnapshot, setCapturingSnapshot] = useState(false);
  const [pendingSnapshot, setPendingSnapshot] = useState<PendingPracticeSnapshot | null>(null);
  const [snapshotQuestion, setSnapshotQuestion] = useState("");
  const [recordAsCheck, setRecordAsCheck] = useState(false);
  const [sendingSnapshot, setSendingSnapshot] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [hintResult, setHintResult] = useState<LearnReviewPracticeSnapshotResult | null>(null);
  const serverSurfaceRef = useRef<ServerBrowserHandle | null>(null);
  const activeTabIdRef = useRef<string | null>(null);
  const openingRef = useRef(false);
  const lastRequestedUrlRef = useRef<string | null>(null);
  const pendingNavUrlRef = useRef<string | null>(null);
  const sessionGenerationRef = useRef(0);
  const snapshotGenerationRef = useRef(0);
  const lessonKeyRef = useRef(effectiveLessonKey);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- invalidates in-flight captures/reviews and drops ephemeral hints when switching lessons or result sets
  useEffect(() => {
    if (lessonKeyRef.current === effectiveLessonKey) return;
    lessonKeyRef.current = effectiveLessonKey;
    snapshotGenerationRef.current += 1;
    setCapturingSnapshot(false);
    setSendingSnapshot(false);
    setPendingSnapshot(null);
    setSnapshotQuestion("");
    setRecordAsCheck(false);
    setSnapshotError(null);
    setHintResult(null);
  }, [effectiveLessonKey]);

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
  const effectiveOpenError = activeSnapshot ? null : openError;
  const isServerReady = !isServerTab || (tabId !== null && serverReadyTabId === tabId);
  const desktopOverlay =
    tabId && !isServerTab ? (previewState.desktopByTabId[tabId] ?? null) : null;
  const navStatus = previewNavStatus(activeSnapshot, desktopOverlay);
  const currentUrl = navStatus._tag === "Idle" ? url : navStatus.url;
  const canGoBack = desktopOverlay?.canGoBack ?? activeSnapshot?.canGoBack ?? false;
  const canGoForward = desktopOverlay?.canGoForward ?? activeSnapshot?.canGoForward ?? false;
  const loading = desktopOverlay?.loading ?? navStatus._tag === "Loading";
  const loadFailed = navStatus._tag === "LoadFailed" ? navStatus : null;

  const [draftAddress, setDraftAddress] = useState(savedAddress ?? url);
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
  const readInitialExistingTabId = useEffectEvent(() => learnerSessions[0]?.tabId ?? null);

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- owns the learner-only preview session lifecycle for the mounted practice tab and closes all learner sessions on unmount
  useEffect(() => {
    const generation = ++sessionGenerationRef.current;
    const initialUrl = readInitialUrl();
    lastRequestedUrlRef.current = initialUrl;
    const existingTabId = readInitialExistingTabId();
    if (existingTabId !== null) {
      activeTabIdRef.current = existingTabId;
    } else if (initialUrl) {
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
    }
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
    snapshotGenerationRef.current += 1;
    setPendingSnapshot(null);
    setSnapshotQuestion("");
    setRecordAsCheck(false);
    setSnapshotError(null);
    setHintResult(null);
    const closing = activeTabIdRef.current ?? tabId;
    activeTabIdRef.current = null;
    closeAllLearnerSessions(closing);
    onClose?.();
  };

  const handleCaptureSnapshot = () => {
    if (!canShowTutor || !onReviewSnapshot || capturingSnapshot || sendingSnapshot) return;
    if (!tabId || !runtimeTabId) return;
    const generation = ++snapshotGenerationRef.current;
    const capturedLessonKey = effectiveLessonKey;
    const boundModelSelection = targetModelSelection;
    const boundModelLabel = targetModelLabel;
    setCapturingSnapshot(true);
    setSnapshotError(null);
    const capturePromise: Promise<CapturedPracticeSnapshot | null> = captureSnapshot
      ? captureSnapshot()
      : isServerTab
        ? Promise.resolve(
            serverSurfaceRef.current?.canvas()
              ? captureCanvasSnapshot(serverSurfaceRef.current.canvas()!)
              : null,
          )
        : captureDesktopMemorySnapshot(runtimeTabId);
    void capturePromise.then((captured) => {
      if (
        snapshotGenerationRef.current !== generation ||
        lessonKeyRef.current !== capturedLessonKey
      ) {
        return;
      }
      setCapturingSnapshot(false);
      if (captured === null) {
        setSnapshotError(
          gt`Could not capture a picture of the practice tab right now. Try again once the page finishes drawing.`,
        );
        return;
      }
      setPendingSnapshot({
        ...captured,
        lessonKey: capturedLessonKey,
        ...(boundModelSelection === undefined ? {} : { modelSelection: boundModelSelection }),
        ...(boundModelLabel === undefined ? {} : { modelLabel: boundModelLabel }),
      });
      setSnapshotQuestion("");
      setRecordAsCheck(false);
    });
  };

  const handleCancelSnapshot = () => {
    snapshotGenerationRef.current += 1;
    setPendingSnapshot(null);
    setSnapshotQuestion("");
    setRecordAsCheck(false);
    setSendingSnapshot(false);
    setSnapshotError(null);
  };

  const handleSendSnapshot = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pendingSnapshot || !onReviewSnapshot || sendingSnapshot) return;
    const generation = ++snapshotGenerationRef.current;
    const snapshot = pendingSnapshot;
    const trimmedQuestion = snapshotQuestion.replace(/[\r\n\u2028\u2029]+/g, " ").trim();
    const shouldCheck = canCheckWithPicture && recordAsCheck;
    setSendingSnapshot(true);
    setSnapshotError(null);
    if (!snapshotPrivacySeen) {
      writeSnapshotPrivacySeen();
      setSnapshotPrivacySeen(true);
    }
    void onReviewSnapshot({
      imageBase64: snapshot.imageBase64,
      mimeType: snapshot.mimeType,
      ...(trimmedQuestion.length > 0 ? { learnerQuestion: trimmedQuestion } : {}),
      recordAsCheck: shouldCheck,
      ...(snapshot.modelSelection === undefined ? {} : { modelSelection: snapshot.modelSelection }),
    }).then((result) => {
      if (
        snapshotGenerationRef.current !== generation ||
        lessonKeyRef.current !== snapshot.lessonKey
      ) {
        return;
      }
      setSendingSnapshot(false);
      if (!result.ok) {
        setSnapshotError(
          result.code === "vision_unsupported"
            ? gt`Your selected tutor model doesn't support pictures. Switch to a vision-capable model to use 'Show my tutor'.`
            : result.code === "rate_limited"
              ? gt`Your selected tutor model is currently rate-limited. Wait or switch models in Settings.`
              : result.message,
        );
        return;
      }
      setPendingSnapshot(null);
      setSnapshotQuestion("");
      setRecordAsCheck(false);
      setHintResult(result.data);
    });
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
    onAddressChange?.(parsed.href);
    if (!onAddressChange || parsed.href === url) navigateExistingTab(parsed.href);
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
      mode={embedded ? "embedded" : "inline"}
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
                onEditAddress?.(event.currentTarget.value);
                if (addressError !== null) setAddressError(null);
              }}
            />
          </form>

          {canShowTutor && onReviewSnapshot ? (
            <Button
              size="xs"
              variant="outline"
              data-testid="learn-practice-show-tutor"
              disabled={
                !tabId ||
                !runtimeTabId ||
                blockedByGuard ||
                effectiveOpenError !== null ||
                capturingSnapshot ||
                sendingSnapshot
              }
              onClick={handleCaptureSnapshot}
            >
              <CameraIcon />
              <T>Show my tutor</T>
            </Button>
          ) : null}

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

          {onClose && (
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
          )}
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

        {snapshotError && pendingSnapshot === null ? (
          <div
            role="alert"
            data-testid="learn-practice-snapshot-error"
            className="flex items-center gap-2 border-b border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive"
          >
            <p className="min-w-0 flex-1">{snapshotError}</p>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Dismiss error`}
              onClick={() => setSnapshotError(null)}
            >
              <XIcon />
            </Button>
          </div>
        ) : null}

        {hintResult ? (
          <div
            role="status"
            data-testid="learn-practice-snapshot-hint"
            className="flex items-start gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs"
          >
            <LightbulbIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-primary" />
            <div className="min-w-0 flex-1 space-y-1">
              {hintResult.verdict === "pass" ? (
                <p
                  data-testid="learn-practice-snapshot-verdict"
                  className="font-medium text-foreground"
                >
                  <T>Passed (Silver, tutor picture check)</T>
                </p>
              ) : hintResult.verdict === "not_yet" ? (
                <p
                  data-testid="learn-practice-snapshot-verdict"
                  className="font-medium text-foreground"
                >
                  <T>Not quite yet</T>
                </p>
              ) : hintResult.verdict === "unclear" ? (
                <p
                  data-testid="learn-practice-snapshot-verdict"
                  className="font-medium text-muted-foreground"
                >
                  <T>Could not check this from the picture (not counted as a mistake)</T>
                </p>
              ) : null}
              <p className="whitespace-pre-wrap text-foreground">{hintResult.hint}</p>
            </div>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Dismiss hint`}
              onClick={() => setHintResult(null)}
            >
              <XIcon />
            </Button>
          </div>
        ) : null}

        <div className="relative flex min-h-0 flex-1 flex-col">
          {effectiveOpenError ? (
            <div
              role="alert"
              data-testid="learn-practice-tab-error"
              className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
            >
              <GlobeIcon aria-hidden="true" className="size-6 text-muted-foreground" />
              <p className="max-w-xs text-sm text-muted-foreground">{effectiveOpenError}</p>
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
          ) : !tabId && !url ? (
            <p className="m-auto text-sm text-muted-foreground">
              <T>Type an address to open a page.</T>
            </p>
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
                  visible={visible && !blockedByGuard && pendingSnapshot === null}
                  className="min-h-0 flex-1"
                />
              )}
              {pendingSnapshot ? (
                <form
                  onSubmit={handleSendSnapshot}
                  data-testid="learn-practice-snapshot-preview"
                  aria-label={gt`Preview picture before sending`}
                  className="absolute inset-0 z-20 flex flex-col gap-3 overflow-auto bg-background p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-medium text-foreground">
                      <T>Show my tutor</T>
                    </h3>
                    <Button
                      type="button"
                      size="icon-xs"
                      variant="ghost"
                      disabled={sendingSnapshot}
                      aria-label={gt`Cancel`}
                      onClick={handleCancelSnapshot}
                    >
                      <XIcon />
                    </Button>
                  </div>
                  <div className="flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-md border border-border bg-muted/30 p-2">
                    <img
                      src={pendingSnapshot.previewDataUrl}
                      alt={gt`Practice tab screenshot preview`}
                      className="max-h-64 max-w-full rounded object-contain"
                    />
                  </div>
                  <p
                    data-testid="learn-practice-snapshot-privacy"
                    className="text-xs text-muted-foreground"
                  >
                    {pendingSnapshot.modelLabel ? (
                      <T>
                        This picture goes to <Var>{pendingSnapshot.modelLabel}</Var> and is not
                        saved. Use a practice file without private info.
                      </T>
                    ) : (
                      <T>
                        This picture goes to your chosen AI provider and is not saved. Use a
                        practice file without private info.
                      </T>
                    )}
                  </p>
                  <Input
                    size="sm"
                    maxLength={LEARN_PRACTICE_SNAPSHOT_QUESTION_MAX_CHARS}
                    disabled={sendingSnapshot}
                    aria-label={gt`Optional question for your tutor`}
                    placeholder={gt`Optional 1-line question (e.g. Why isn't my frame aligned?)`}
                    value={snapshotQuestion}
                    onChange={(event) => setSnapshotQuestion(event.currentTarget.value)}
                  />
                  {canCheckWithPicture ? (
                    <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                      <Checkbox
                        checked={recordAsCheck}
                        disabled={sendingSnapshot}
                        data-testid="learn-practice-snapshot-check-toggle"
                        onCheckedChange={(checked) => setRecordAsCheck(checked === true)}
                      />
                      <span>
                        <T>Check with this picture (Silver at most)</T>
                      </span>
                    </label>
                  ) : null}
                  {snapshotError ? (
                    <div
                      role="alert"
                      data-testid="learn-practice-snapshot-preview-error"
                      className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive"
                    >
                      {snapshotError}
                    </div>
                  ) : null}
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost-muted"
                      data-testid="learn-practice-snapshot-cancel"
                      disabled={sendingSnapshot}
                      onClick={handleCancelSnapshot}
                    >
                      <T>Cancel</T>
                    </Button>
                    <Button
                      type="submit"
                      size="xs"
                      data-testid="learn-practice-snapshot-send"
                      disabled={sendingSnapshot}
                    >
                      {sendingSnapshot ? <Spinner size="xs" /> : null}
                      <T>Send</T>
                    </Button>
                  </div>
                </form>
              ) : null}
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
