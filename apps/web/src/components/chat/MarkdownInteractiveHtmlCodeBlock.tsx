import {
  htmlRenderResult,
  htmlRenderThemeMessage,
  injectHtmlRenderBootstrap,
  LEARN_INTERACTIVE_HTML_CSP,
  readHtmlRenderContentHeight,
  readHtmlRenderImageRequest,
  readHtmlRenderLinkRequest,
} from "@heurel/shared/htmlRender";
import { useGT } from "gt-react";
import {
  CheckIcon,
  CodeIcon,
  CopyIcon,
  Maximize2Icon,
  MinusIcon,
  MousePointerClickIcon,
  PlusIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";
import {
  type ReactNode,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useOpenLink } from "~/browser/useOpenLink";
import { useCopyToClipboard } from "~/hooks/useCopyToClipboard";
import { useHtmlRenderTheme } from "~/hooks/useHtmlRenderTheme";
import { useHtmlRenderShortcuts } from "~/components/files/useHtmlRenderShortcuts";
import { cn } from "~/lib/utils";

import {
  type LearnWidgetCheck,
  LearnWidgetResultContext,
  type LearnWidgetSeed,
  learnWidgetSeedMessages,
  readLearnWidgetResult,
} from "../learn/learnWidgetResult";
import {
  LearnWidgetResultChip,
  type StagedLearnWidgetResult,
} from "../learn/LearnWidgetResultChip";

import { Button } from "../ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";
import { interactiveHtmlFrameHeight } from "./MarkdownCodeBlock.logic";
import { reportMarkdownActionFailure } from "./markdownActionFailure";

const INLINE_LIMITS = { min: 140, max: 680, fallback: 320 } as const;
const EXPANDED_LIMITS = { min: 240, max: 2000, fallback: 480 } as const;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2;
const ZOOM_STEP = 0.25;

const THREAD_FIND_IGNORE_PROPS = { "data-thread-find-ignore": "" } as Record<string, string>;

/**
 * A live HTML widget from course material: sandboxed with an opaque origin and a CSP that blocks
 * the network, so only the page's own inline scripts and data URLs run.
 */
function InteractiveHtmlFrame({
  code,
  title,
  heightHint,
  expanded,
  seed,
  onImageExpand,
  onResult,
}: {
  readonly code: string;
  readonly title: string;
  readonly heightHint: number | null;
  readonly expanded: boolean;
  readonly seed: LearnWidgetSeed | undefined;
  readonly onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
  readonly onResult: ((check: LearnWidgetCheck) => void) | undefined;
}) {
  const theme = useHtmlRenderTheme();
  const frameRef = useRef<HTMLIFrameElement>(null);
  // The page keeps the theme it loaded with; later changes arrive by message, so a theme switch
  // never reloads the widget and drops what the learner set on it.
  const [srcDoc] = useState(() =>
    injectHtmlRenderBootstrap(code, {
      theme,
      containScroll: true,
      csp: LEARN_INTERACTIVE_HTML_CSP,
      // Past the frame's cap the page scrolls itself, so that scroll stays visible.
      thinScrollbar: true,
    }),
  );
  const [contentHeight, setContentHeight] = useState<number>();
  const limits = expanded ? EXPANDED_LIMITS : INLINE_LIMITS;
  const height = interactiveHtmlFrameHeight({
    contentHeight,
    heightHint,
    fallback: limits.fallback,
    min: limits.min,
    max: limits.max,
  });
  const postTheme = () => {
    frameRef.current?.contentWindow?.postMessage(htmlRenderThemeMessage(theme), "*");
  };
  const { postShortcuts, forwardKeyDown } = useHtmlRenderShortcuts(frameRef, null);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- posts the current theme to the sandboxed iframe's window
  useEffect(postTheme, [theme]);
  const openLink = useOpenLink(undefined);
  // Links, images and results need frame focus and recent reader activity, so a page cannot act on load.
  const onFrameMessage = useEffectEvent((frame: HTMLIFrameElement, event: MessageEvent) => {
    const reported = readHtmlRenderContentHeight(event.data);
    if (reported !== undefined) {
      setContentHeight(reported);
      return;
    }
    if (document.activeElement !== frame || navigator.userActivation?.isActive === false) return;
    if (forwardKeyDown(frame, event.data)) return;
    const check = onResult === undefined ? undefined : readLearnWidgetResult(event.data);
    if (check !== undefined) {
      onResult?.(check);
      return;
    }
    const linkRequest = readHtmlRenderLinkRequest(event.data);
    if (linkRequest !== undefined) {
      void openLink(linkRequest.url, { event: linkRequest }).catch((cause: unknown) =>
        console.error(cause),
      );
      frame.contentWindow?.postMessage(htmlRenderResult(linkRequest.id), "*");
      return;
    }
    const imageRequest = readHtmlRenderImageRequest(event.data);
    if (imageRequest !== undefined) {
      onImageExpand?.({ images: [...imageRequest.images], index: imageRequest.index });
    }
  });
  // Attach at commit because a fast page may post its initial height before passive effects run.
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- attaches a window message listener for the iframe at commit, before its first height post
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (frame === null) return;
    const onMessage = (event: MessageEvent) => {
      // srcDoc frames have the opaque "null" origin, so only the source identifies this frame.
      if (event.source === frame.contentWindow) onFrameMessage(frame, event);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  return (
    <iframe
      ref={frameRef}
      srcDoc={srcDoc}
      title={title}
      // Never allow-same-origin: the opaque origin keeps the page out of the app's session.
      sandbox="allow-scripts allow-forms"
      allow="fullscreen"
      loading="lazy"
      data-testid="learn-interactive-html-frame"
      onLoad={(event) => {
        postTheme();
        postShortcuts();
        if (seed !== undefined) {
          for (const message of learnWidgetSeedMessages(seed)) {
            event.currentTarget.contentWindow?.postMessage(message, "*");
          }
        }
      }}
      className="block w-full border-0 bg-transparent"
      style={{ height, colorScheme: theme.appearance }}
    />
  );
}

function ActionButton({
  label,
  onClick,
  pressed,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly pressed?: boolean | undefined;
  readonly children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
        />
      }
    >
      {children}
    </SharedTooltipTrigger>
  );
}

function InteractiveHtmlDialog({
  code,
  resetKey,
  title,
  heightHint,
  seed,
  onImageExpand,
  onResult,
  resultChip,
  onClose,
}: {
  readonly code: string;
  /** Bumped by Reset and Try again, so the expanded frame reloads with the inline one. */
  readonly resetKey: number;
  readonly title: string;
  readonly heightHint: number | null;
  readonly seed: LearnWidgetSeed | undefined;
  readonly onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
  readonly onResult: ((check: LearnWidgetCheck) => void) | undefined;
  readonly resultChip: ReactNode;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [zoom, setZoom] = useState(1);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogPopup
        variant="media"
        showCloseButton={false}
        bottomStickOnMobile={false}
        className="row-start-1"
        initialFocus={closeButtonRef}
      >
        <DialogTitle className="sr-only">{gt`Expanded ${{ title }} preview`}</DialogTitle>
        <div className="relative w-[min(92vw,1176px)]">
          <Button
            ref={closeButtonRef}
            aria-label={gt`Close`}
            size="icon-xs"
            variant="media-close"
            className="absolute right-0 -top-10 z-20"
            onClick={onClose}
          >
            <XIcon />
          </Button>
          <div className="max-h-[min(86vh,calc(100vh-160px))] overflow-y-auto overscroll-contain rounded-lg bg-background p-4 shadow-2xl ring-1 ring-border/70">
            <div data-testid="learn-interactive-html-zoom" style={{ zoom }}>
              <InteractiveHtmlFrame
                key={`${resetKey}:${code}`}
                code={code}
                title={title}
                heightHint={heightHint}
                expanded
                seed={seed}
                onImageExpand={onImageExpand}
                onResult={onResult}
              />
            </div>
            {resultChip}
          </div>
          <div className="mt-2 flex min-w-0 items-center justify-center gap-3 text-xs text-white/80">
            <span className="truncate">{title}</span>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                aria-label={gt`Zoom out`}
                size="icon-sm"
                variant="overlay"
                disabled={zoom <= MIN_ZOOM}
                onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value - ZOOM_STEP))}
              >
                <MinusIcon />
              </Button>
              <Button
                aria-label={gt`Reset zoom`}
                size="sm"
                variant="overlay"
                onClick={() => setZoom(1)}
              >
                {`${Math.round(zoom * 100)}%`}
              </Button>
              <Button
                aria-label={gt`Zoom in`}
                size="icon-sm"
                variant="overlay"
                disabled={zoom >= MAX_ZOOM}
                onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP))}
              >
                <PlusIcon />
              </Button>
            </div>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

export function MarkdownInteractiveHtmlCodeBlock({
  code,
  title,
  heightHint,
  seed,
  onImageExpand,
  children,
}: {
  readonly code: string;
  /** The fence's `title`; falls back to "Interactive". */
  readonly title: string | null;
  readonly heightHint: number | null;
  /** Exercise parameters posted to the page after it loads. */
  readonly seed?: LearnWidgetSeed | undefined;
  readonly onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
  /** The highlighted source, shown by Show code. */
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const [resetKey, setResetKey] = useState(0);
  const [showCode, setShowCode] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const confirmResult = use(LearnWidgetResultContext);
  const [staged, setStaged] = useState<StagedLearnWidgetResult | null>(null);
  const { copyToClipboard, isCopied: copied } = useCopyToClipboard({
    timeout: 1200,
    onError: (cause) =>
      reportMarkdownActionFailure({ operation: "copy-code-block", language: "html" }, cause),
  });
  const shownTitle = title ?? gt({ context: "title of a live HTML widget" })`Interactive`;
  const toggleLabel = showCode ? gt`Show interactive` : gt`Show code`;
  const copyLabel = copied ? gt`Copied` : gt`Copy code`;

  // Outside Learn nothing records a result, so the widget's result messages are ignored.
  const stageResult =
    confirmResult === null
      ? undefined
      : (check: LearnWidgetCheck) =>
          setStaged((current) =>
            current?.phase === "recording" ? current : { check, phase: "staged" },
          );
  const resetWidget = () => {
    setShowCode(false);
    setResetKey((key) => key + 1);
    setStaged((current) => (current?.phase === "recording" ? current : null));
  };
  const recordStaged = async () => {
    if (confirmResult === null || staged?.phase !== "staged") return;
    const { check } = staged;
    setStaged({ check, phase: "recording" });
    const recorded = await confirmResult(check).catch(() => false);
    setStaged((current) =>
      current?.check === check ? { check, phase: recorded ? "recorded" : "staged" } : current,
    );
  };
  const resultChip =
    staged === null ? null : (
      <LearnWidgetResultChip
        staged={staged}
        onConfirm={() => void recordStaged()}
        onRerun={resetWidget}
        onDismiss={() => setStaged(null)}
      />
    );

  return (
    <div
      dir="ltr"
      data-learn-interactive-html=""
      {...THREAD_FIND_IGNORE_PROPS}
      className="my-[0.65rem] overflow-hidden rounded-lg border border-border/70 bg-card text-start"
    >
      <div className="flex items-center justify-between gap-2 border-b border-border/70 py-1 pr-1.5 pl-3 select-none">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
          <MousePointerClickIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span className="truncate">{shownTitle}</span>
        </span>
        <span
          role="toolbar"
          aria-label={gt`Interactive widget actions`}
          className="flex shrink-0 items-center gap-0.5"
        >
          <ActionButton
            label={gt({ context: "reload an interactive widget" })`Reset`}
            onClick={resetWidget}
          >
            <RotateCcwIcon className="size-3" />
          </ActionButton>
          <ActionButton
            label={toggleLabel}
            pressed={showCode}
            onClick={() => setShowCode((value) => !value)}
          >
            {showCode ? (
              <MousePointerClickIcon className="size-3" />
            ) : (
              <CodeIcon className="size-3" />
            )}
          </ActionButton>
          <ActionButton label={gt`Expand`} onClick={() => setExpanded(true)}>
            <Maximize2Icon className="size-3" />
          </ActionButton>
          <ActionButton label={copyLabel} onClick={() => copyToClipboard(code.replace(/\n$/, ""))}>
            {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
          </ActionButton>
        </span>
      </div>
      {/* Kept mounted under Show code, so the learner's input survives a look at the source. */}
      <div className={cn(showCode && "hidden")}>
        <InteractiveHtmlFrame
          key={`${resetKey}:${code}`}
          code={code}
          title={shownTitle}
          heightHint={heightHint}
          expanded={false}
          seed={seed}
          onImageExpand={onImageExpand}
          onResult={stageResult}
        />
      </div>
      {showCode ? (
        <div data-testid="learn-interactive-html-source" className="chat-markdown-codeblock">
          {children}
        </div>
      ) : null}
      {resultChip}
      {expanded ? (
        <InteractiveHtmlDialog
          code={code}
          resetKey={resetKey}
          title={shownTitle}
          heightHint={heightHint}
          seed={seed}
          onImageExpand={onImageExpand}
          onResult={stageResult}
          resultChip={resultChip}
          onClose={() => setExpanded(false)}
        />
      ) : null}
    </div>
  );
}
