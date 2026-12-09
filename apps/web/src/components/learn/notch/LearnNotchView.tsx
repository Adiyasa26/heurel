import {
  type DesktopLearnNotchTab,
  type DesktopLearnNotchTheme,
  type DesktopLearnOverlayState,
  showsLearnObservationChrome,
} from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import {
  ArrowRightIcon,
  ArrowUpLeftIcon,
  BoxIcon,
  CameraIcon,
  CheckCircle2Icon,
  CircleCheckIcon,
  CircleDotIcon,
  CropIcon,
  FlagIcon,
  LightbulbIcon,
  LockIcon,
  LockOpenIcon,
  MessageSquareIcon,
  PanelTopCloseIcon,
  PinIcon,
  PinOffIcon,
  PlayIcon,
  SlidersHorizontalIcon,
  SquareIcon,
  TimerIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type TransitionEvent,
  type WheelEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import {
  desktopLearnOverlay,
  hasDesktopLearnOverlay,
  hasDesktopLearnRegionSnap,
} from "~/lib/desktopLearnOverlay";
import { cn } from "~/lib/utils";

import {
  formatLearnFocusClock,
  learnFocusProgress,
  learnFocusRemainingSec,
} from "../learnFocusTimer";
import {
  deriveLearnNotchRestingState,
  learnStepProgress,
  nextLearnModuleSlug,
  nextLearnNotchTab,
  tallyLearnCheck,
} from "../learnHandsOn.logic";
import { useLearnShortcutLabel } from "../learnShortcuts";
import {
  LearnCheckPanel,
  LearnFocusPanel,
  LearnFocusRing,
  LearnHintsPanel,
  type LearnHandsOnSessionView,
  LearnModuleSwitcher,
  LearnQuickHelpPill,
  LearnStepPanel,
  type LearnStepPanelState,
  LearnSnapButton,
  LearnTargetLockPill,
  useLearnSecondClock,
  useLearnStepPanelState,
} from "./LearnHandsOnParts";
import { LearnObservationConsentChip, LearnObservationShareDot } from "./LearnObservationConsent";
import { LearnOverlaySettingsControls } from "./LearnOverlaySettingsControls";

const TAB_ORDER: ReadonlyArray<DesktopLearnNotchTab> = ["step", "check", "hints", "focus"];

const SURFACE_CLASS: Record<DesktopLearnNotchTheme, string> = {
  black: "bg-black text-white ring-1 ring-white/7",
  glass: "dropdown-glass text-foreground",
  pill: "bg-black text-white shadow-2xl ring-1 ring-white/7",
};

const SHELL_RADIUS_CLASS: Record<DesktopLearnNotchTheme, string> = {
  black: "rounded-b-2xl data-[expanded=true]:rounded-b-3xl",
  glass: "rounded-b-2xl data-[expanded=true]:rounded-b-3xl",
  pill: "rounded-[19px] data-[expanded=true]:rounded-3xl",
};

const WHEEL_STEP = 40;
// A pointer still moving across the pill is passing by; the wait restarts until it rests.
const HOVER_RESTART_PX = 4;
const DRAG_THRESHOLD_PX = 4;
const CENTER_SNAP_PX = 16;

type ExpandedLayerState = "open" | "closing";

export interface LearnNotchViewProps {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: LearnHandsOnSessionView;
  /** The browser preview closes itself; the desktop host raises T3 Code. */
  readonly onReturnToApp: () => void;
  /** Opens the session's current module as a lesson in T3 Learn; defaults to returning there. */
  readonly onOpenFullLesson?: (() => void) | undefined;
  readonly onEndHandsOn: () => void;
}

/** The hands-on notch: a resting pill that opens into four non-typing tabs over the target app. */
export function LearnNotchView({
  overlay,
  session,
  onReturnToApp,
  onOpenFullLesson,
  onEndHandsOn,
}: LearnNotchViewProps) {
  const theme = overlay.notchTheme;
  // Black and pill paint a black surface in either app theme, so their tokens stay dark.
  const darkSurface = theme === "black" || theme === "pill";
  const expanded = overlay.notchExpanded || overlay.notchPinned;
  const aside = !expanded && overlay.notchPresence === "aside";
  // The expanded content stays mounted while it fades out, then unmounts.
  const [shownExpanded, setShownExpanded] = useState(expanded);
  const [closing, setClosing] = useState(false);
  if (shownExpanded !== expanded) {
    setShownExpanded(expanded);
    setClosing(!expanded && overlay.notchMotionPreset !== "off");
  }
  const [adjusting, setAdjusting] = useState(false);
  const [targetMenuOpen, setTargetMenuOpen] = useState(false);
  const [moduleMenuOpen, setModuleMenuOpen] = useState(false);
  const [stepState, setStepState] = useLearnStepPanelState({
    shown: expanded && overlay.notchTab === "step",
    density: "notch",
    notchPinned: overlay.notchPinned,
    node: session.node,
  });
  const hovered = useRef(false);
  const collapseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears a pending collapse timeout when the notch unmounts
  useEffect(() => () => clearTimeout(collapseTimer.current), []);

  const cancelCollapse = () => {
    clearTimeout(collapseTimer.current);
    collapseTimer.current = undefined;
  };

  const leave = () => {
    hovered.current = false;
    void desktopLearnOverlay.setNotchInteractive(false);
    cancelCollapse();
    if (overlay.notchPinned || !overlay.notchExpanded) return;
    if (overlay.notchCollapseDelayMs <= 0) {
      void desktopLearnOverlay.updateNotch({ expanded: false });
      return;
    }
    collapseTimer.current = setTimeout(() => {
      collapseTimer.current = undefined;
      void desktopLearnOverlay.updateNotch({ expanded: false });
    }, overlay.notchCollapseDelayMs);
  };

  const changeAdjusting = (open: boolean) => {
    setAdjusting(open);
    if (!open && !targetMenuOpen && !moduleMenuOpen && !hovered.current) leave();
  };

  const changeTargetMenu = (open: boolean) => {
    setTargetMenuOpen(open);
    if (!open && !adjusting && !moduleMenuOpen && !hovered.current) leave();
  };

  const changeModuleMenu = (open: boolean) => {
    setModuleMenuOpen(open);
    if (!open && !adjusting && !targetMenuOpen && !hovered.current) leave();
  };

  const placement =
    overlay.notchXFraction === null || hasDesktopLearnOverlay()
      ? undefined
      : { left: `${(overlay.notchXFraction - 0.5) * 100}%` };

  return (
    <div
      data-testid="learn-notch"
      data-theme={theme}
      data-expanded={expanded}
      data-motion={overlay.notchMotionPreset}
      className="learn-notch-root learn-overlay-motion pointer-events-auto relative flex max-w-full flex-col items-center"
      style={
        {
          ...placement,
          "--learn-notch-expanded-width": `${overlay.notchExpandedWidth}px`,
          "--learn-notch-glass-opacity": overlay.notchGlassOpacity,
        } as CSSProperties
      }
      onPointerEnter={() => {
        hovered.current = true;
        cancelCollapse();
        void desktopLearnOverlay.setNotchInteractive(true);
      }}
      onPointerLeave={() => {
        // The adjustments popover and the target and module menus portal out of the notch; each
        // holds it open and clickable until it closes.
        if (adjusting || targetMenuOpen || moduleMenuOpen) {
          hovered.current = false;
          return;
        }
        leave();
      }}
    >
      <div
        data-testid="learn-notch-shell"
        data-expanded={expanded}
        data-presence={aside ? "aside" : undefined}
        data-notch-dark={darkSurface ? "true" : undefined}
        className={cn(
          "learn-notch-shell relative max-w-full overflow-hidden",
          darkSurface && "dark",
          SURFACE_CLASS[theme],
          SHELL_RADIUS_CLASS[theme],
        )}
      >
        {expanded || closing ? (
          <ExpandedNotch
            overlay={overlay}
            session={session}
            onReturnToApp={onReturnToApp}
            onOpenFullLesson={onOpenFullLesson ?? onReturnToApp}
            onEndHandsOn={onEndHandsOn}
            layerState={expanded ? "open" : "closing"}
            onClosed={() => setClosing(false)}
            adjusting={adjusting}
            onAdjustingChange={changeAdjusting}
            onTargetMenuOpenChange={changeTargetMenu}
            onModuleMenuOpenChange={changeModuleMenu}
            stepState={stepState}
            onStepStateChange={setStepState}
          />
        ) : null}
        {expanded ? null : aside ? (
          <AsideStrip />
        ) : (
          <RestingPill overlay={overlay} session={session} />
        )}
      </div>
      {/* Below the 38px shell, which clips anything taller than the pill. */}
      {!expanded && overlay.pendingObservationRequest ? (
        <LearnObservationConsentChip
          request={overlay.pendingObservationRequest}
          className="mt-2 w-[400px] max-w-full"
        />
      ) : null}
    </div>
  );
}

function RestingPill({
  overlay,
  session,
}: {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: LearnHandsOnSessionView;
}) {
  const gt = useGT();
  const { node } = session;
  const lock = overlay.targetLock;
  const timer = overlay.focusTimer;
  const nowMs = useLearnSecondClock(timer.running && !overlay.away);
  const state = deriveLearnNotchRestingState({
    node,
    targetLock: lock,
    checking: session.checking,
    focusRunning: timer.running,
  });
  const progress = node ? learnStepProgress(node) : null;
  const tally = node ? tallyLearnCheck(node) : null;
  const stepLabel =
    progress && progress.total > 0
      ? gt("Step {current}/{total}", { current: progress.current, total: progress.total })
      : null;
  const moduleTitle = node ? (
    <span data-testid="learn-notch-pill-module" className="max-w-32 shrink-0 truncate font-medium">
      {node.title}
    </span>
  ) : null;
  const nextModuleSlug =
    node && session.tree
      ? nextLearnModuleSlug(session.tree.nodes, node.slug, {
          recommendedGoal: session.tree.recommendedGoal,
        })
      : null;

  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hoverOrigin = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const cancelHover = () => {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = undefined;
    hoverOrigin.current = null;
  };
  const open = (tab: DesktopLearnNotchTab) => {
    cancelHover();
    void desktopLearnOverlay.updateNotch({ expanded: true, tab });
  };
  const waitToOpen = (x: number, y: number) => {
    clearTimeout(hoverTimer.current);
    hoverOrigin.current = { x, y };
    if (overlay.notchHoverDelayMs <= 0) {
      open(overlay.notchTab);
      return;
    }
    hoverTimer.current = setTimeout(() => open(overlay.notchTab), overlay.notchHoverDelayMs);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears a pending hover-to-open timeout when the pill unmounts
  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  const checkShortcut = useLearnShortcutLabel("check");
  const quickCheck = session.canRunCheck ? (
    <SharedTooltipTrigger
      label={
        checkShortcut
          ? gt("Check my work ({shortcut})", { shortcut: checkShortcut })
          : gt("Check my work")
      }
      render={
        <Button
          size="xs"
          variant="ghost"
          data-testid="learn-notch-pill-check"
          disabled={session.checking}
          onClick={(event) => {
            event.stopPropagation();
            void session.runCheck();
          }}
        />
      }
    >
      <CircleCheckIcon />
      {gt("Check", { $context: "button that runs the lesson check" })}
    </SharedTooltipTrigger>
  ) : null;

  let content: ReactNode;
  let action: ReactNode = null;
  switch (state) {
    case "idle":
      content = (
        <>
          <BoxIcon aria-hidden="true" className="size-4 shrink-0" />
          <span className="min-w-0 truncate font-medium">
            {stepLabel && node ? `${stepLabel} · ${node.title}` : (node?.title ?? gt("T3 Learn"))}
          </span>
          {session.canRunCheck || !checkShortcut ? null : <Kbd>{checkShortcut}</Kbd>}
        </>
      );
      action = quickCheck;
      break;
    case "target-locked":
      content = (
        <>
          <LockIcon aria-hidden="true" className="size-4 shrink-0 text-success" />
          {moduleTitle}
          <span className="min-w-0 truncate text-muted-foreground">
            {moduleTitle ? `· ${lock?.appName ?? ""}` : lock?.appName}
          </span>
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success" />
        </>
      );
      action = quickCheck;
      break;
    case "target-lost":
      content = (
        <>
          <LockOpenIcon aria-hidden="true" className="size-4 shrink-0 text-warning" />
          <span className="min-w-0 truncate">
            <T>
              <Var>{lock?.appName}</Var> window hidden
            </T>
          </span>
        </>
      );
      action = lock ? (
        <Button
          size="xs"
          variant="secondary"
          onClick={(event) => {
            event.stopPropagation();
            void desktopLearnOverlay.setTargetLock({
              appName: lock.appName,
              ...(lock.windowTitleContains === undefined
                ? {}
                : { windowTitleContains: lock.windowTitleContains }),
            });
          }}
        >
          <T>Re-lock</T>
        </Button>
      ) : null;
      break;
    case "checking":
      content = (
        <>
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
          <CameraIcon aria-hidden="true" className="size-4 shrink-0" />
          {moduleTitle}
          <span className="min-w-0 truncate text-muted-foreground">
            {lock ? (
              <T>
                Checking <Var>{lock.appName}</Var>…
              </T>
            ) : (
              <T>Checking your work…</T>
            )}
          </span>
        </>
      );
      break;
    case "passing": {
      const twinRepPending = node?.twinRep?.status === "pending";
      content = (
        <>
          <CheckCircle2Icon aria-hidden="true" className="size-4 shrink-0 text-success" />
          {moduleTitle}
          {tally ? (
            <Badge variant={twinRepPending ? "warning" : "success"} size="sm">
              {`${tally.passed}/${tally.total}`}
            </Badge>
          ) : null}
          <span className="min-w-0 truncate text-success">
            {twinRepPending
              ? gt("Passed · Silver")
              : node?.status === "owned"
                ? gt("Passed · Gold")
                : gt("Passed")}
          </span>
        </>
      );
      if (twinRepPending) {
        action = (
          <Button
            size="xs"
            variant="ghost"
            onClick={(event) => {
              event.stopPropagation();
              open("step");
            }}
          >
            <T>Solo lap</T>
            <ArrowRightIcon />
          </Button>
        );
      } else if (nextModuleSlug !== null) {
        action = (
          <Button
            size="xs"
            variant="ghost"
            onClick={(event) => {
              event.stopPropagation();
              void desktopLearnOverlay.updateNotch({ activeNodeSlug: nextModuleSlug, tab: "step" });
            }}
          >
            <T>Next module</T>
            <ArrowRightIcon />
          </Button>
        );
      }
      break;
    }
    case "failing":
      content = (
        <>
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-destructive" />
          {moduleTitle}
          {tally ? (
            <Badge variant="error" size="sm">
              {`${tally.passed}/${tally.total}`}
            </Badge>
          ) : null}
          <span className="min-w-0 truncate text-muted-foreground">
            {node?.lastCheck?.passed === false
              ? (node.lastCheck.feedback ?? node.lastCheck.misconceptionTag ?? gt("Check failed"))
              : (node?.twinRep?.lastCheck?.feedback ??
                node?.twinRep?.lastCheck?.misconceptionTag ??
                gt("Rep 2 failed"))}
          </span>
        </>
      );
      // Opening the tab spends nothing: a hint is revealed only from the Hints tab itself.
      action = (
        <Button
          size="xs"
          variant="warning-outline"
          onClick={(event) => {
            event.stopPropagation();
            open("hints");
          }}
        >
          <LightbulbIcon />
          {node && node.hintLevel > 0 ? <T>Hints</T> : <T>Hint 1</T>}
        </Button>
      );
      break;
    case "focus-running":
      content = (
        <>
          <LearnFocusRing progress={learnFocusProgress(timer, nowMs)} size={18} stroke={3} />
          <span className="font-semibold tabular-nums">
            {formatLearnFocusClock(learnFocusRemainingSec(timer, nowMs))}
          </span>
          {moduleTitle}
          {stepLabel ? <span className="truncate text-muted-foreground">{stepLabel}</span> : null}
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success" />
        </>
      );
      break;
    case "twin-rep-cue":
      content = (
        <>
          <CircleDotIcon aria-hidden="true" className="size-4 shrink-0 text-warning" />
          {moduleTitle}
          <span className="min-w-0 truncate text-muted-foreground">
            <T>Rep 2 · unassisted, no hints</T>
          </span>
        </>
      );
      action = (
        <Button
          size="xs"
          variant="ghost"
          onClick={(event) => {
            event.stopPropagation();
            open("step");
          }}
        >
          <PlayIcon />
          <T>Start</T>
        </Button>
      );
      break;
  }

  return (
    <div
      data-testid="learn-notch-pill"
      data-state={state}
      data-layer="open"
      className="learn-notch-layer absolute inset-x-0 top-0 flex h-[38px] items-center gap-2 px-3.5 text-sm"
    >
      <button
        type="button"
        aria-label={gt("Open T3 Learn notch")}
        onClick={() => open(overlay.notchTab)}
        onPointerEnter={(event) => waitToOpen(event.clientX, event.clientY)}
        onPointerMove={(event) => {
          const origin = hoverOrigin.current;
          if (
            origin !== null &&
            Math.hypot(event.clientX - origin.x, event.clientY - origin.y) >= HOVER_RESTART_PX
          ) {
            waitToOpen(event.clientX, event.clientY);
          }
        }}
        onPointerLeave={cancelHover}
        className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none"
      >
        {content}
      </button>
      {action}
      {overlay.observationGrant ? (
        <LearnObservationShareDot grant={overlay.observationGrant} />
      ) : null}
      <StepAsideToggle stepped={overlay.notchAside === true} />
    </div>
  );
}

/** Folds the resting pill into a strip at the screen edge, or keeps it in view again. */
function StepAsideToggle({ stepped }: { readonly stepped: boolean }) {
  const gt = useGT();
  const label = stepped ? gt("Keep the notch in view") : gt("Step aside");
  return (
    <SharedTooltipTrigger
      label={label}
      render={
        <Button
          size="icon-xs"
          variant="ghost"
          data-testid="learn-notch-step-aside"
          aria-label={label}
          aria-pressed={stepped}
          onClick={(event) => {
            event.stopPropagation();
            void desktopLearnOverlay.updateNotch({ aside: !stepped });
          }}
        />
      }
    >
      <PanelTopCloseIcon />
    </SharedTooltipTrigger>
  );
}

/** The stepped-aside notch: a strip that peeks open on hover and comes back on click. */
function AsideStrip() {
  const gt = useGT();
  return (
    <button
      type="button"
      data-testid="learn-notch-aside"
      aria-label={gt("Bring the T3 Learn notch back")}
      className="learn-notch-layer absolute inset-0 flex items-center justify-center outline-none"
      onClick={() => void desktopLearnOverlay.updateNotch({ aside: false })}
    >
      <span aria-hidden="true" className="h-1 w-10 rounded-full bg-muted-foreground/50" />
    </button>
  );
}

function ExpandedNotch({
  overlay,
  session,
  onReturnToApp,
  onOpenFullLesson,
  onEndHandsOn,
  layerState,
  onClosed,
  adjusting,
  onAdjustingChange,
  onTargetMenuOpenChange,
  onModuleMenuOpenChange,
  stepState,
  onStepStateChange,
}: LearnNotchViewProps & {
  readonly layerState: ExpandedLayerState;
  readonly onClosed: () => void;
  readonly adjusting: boolean;
  readonly onAdjustingChange: (open: boolean) => void;
  readonly onTargetMenuOpenChange: (open: boolean) => void;
  readonly onModuleMenuOpenChange: (open: boolean) => void;
  readonly stepState: LearnStepPanelState;
  readonly onStepStateChange: (next: LearnStepPanelState) => void;
}) {
  const gt = useGT();
  const wheelDelta = useRef(0);
  const { node } = session;
  const tab = overlay.notchTab;
  const tutorOpen = overlay.tutorMode !== "closed";
  const failing = node?.lastCheck?.passed === false;

  const [shownTab, setShownTab] = useState(tab);
  const [tabDirection, setTabDirection] = useState<"none" | "forward" | "backward">("none");
  if (shownTab !== tab) {
    setTabDirection(TAB_ORDER.indexOf(tab) > TAB_ORDER.indexOf(shownTab) ? "forward" : "backward");
    setShownTab(tab);
  }

  const drag = useRef<{
    readonly origin: number;
    readonly startCenter: number;
    readonly frameLeft: number;
    readonly frameWidth: number;
    readonly space: "screen" | "client";
    moved: boolean;
  } | null>(null);
  const pendingFraction = useRef<number | null | undefined>(undefined);
  const positionFrame = useRef<number | null>(null);

  const flushPosition = () => {
    positionFrame.current = null;
    const fraction = pendingFraction.current;
    pendingFraction.current = undefined;
    if (fraction !== undefined) void desktopLearnOverlay.setNotchPosition(fraction);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels a queued drag frame so it cannot move the notch after it closes
  useEffect(
    () => () => {
      if (positionFrame.current !== null) window.cancelAnimationFrame(positionFrame.current);
    },
    [],
  );

  const startDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (
      event.button !== 0 ||
      !(event.target instanceof Element) ||
      // Menus portal out of the header, but React still bubbles their events through it.
      !event.currentTarget.contains(event.target) ||
      event.target.closest("button, a, input") !== null
    ) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    if (hasDesktopLearnOverlay()) {
      // The notch window moves with the drag, so only screen coordinates stay put.
      const screen = window.screen;
      drag.current = {
        origin: event.screenX,
        startCenter: event.screenX - event.clientX + centerX,
        frameLeft:
          "availLeft" in screen && typeof screen.availLeft === "number" ? screen.availLeft : 0,
        frameWidth: screen.availWidth,
        space: "screen",
        moved: false,
      };
    } else {
      const frame = event.currentTarget
        .closest("[data-testid=learn-notch]")
        ?.parentElement?.getBoundingClientRect();
      if (!frame || frame.width <= 0) return;
      drag.current = {
        origin: event.clientX,
        startCenter: centerX,
        frameLeft: frame.left,
        frameWidth: frame.width,
        space: "client",
        moved: false,
      };
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const moveDrag = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current) return;
    const delta = (current.space === "screen" ? event.screenX : event.clientX) - current.origin;
    if (!current.moved && Math.abs(delta) < DRAG_THRESHOLD_PX) return;
    current.moved = true;
    const center = current.startCenter + delta;
    const frameCenter = current.frameLeft + current.frameWidth / 2;
    pendingFraction.current =
      Math.abs(center - frameCenter) < CENTER_SNAP_PX
        ? null
        : Math.min(Math.max((center - current.frameLeft) / current.frameWidth, 0), 1);
    // One IPC per frame: pointer events can fire several times between paints.
    if (positionFrame.current === null) {
      positionFrame.current = window.requestAnimationFrame(flushPosition);
    }
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (positionFrame.current !== null) {
      window.cancelAnimationFrame(positionFrame.current);
      flushPosition();
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const settle = (event: TransitionEvent<HTMLDivElement>) => {
    if (
      layerState !== "closing" ||
      event.target !== event.currentTarget ||
      event.propertyName !== "opacity"
    ) {
      return;
    }
    // A cancelled fade that had not started leaves nothing to wait for.
    if (
      event.type === "transitioncancel" &&
      getComputedStyle(event.currentTarget).opacity !== "0"
    ) {
      return;
    }
    onClosed();
  };

  // The focus timer stays out of the way until it runs or the learner opens it from Adjust.
  const showsFocusTab = overlay.focusTimer.running || tab === "focus";
  const allTabs: ReadonlyArray<{
    readonly id: DesktopLearnNotchTab;
    readonly label: string;
    readonly icon: ReactNode;
    readonly dot: string | null;
  }> = [
    { id: "step", label: gt("Step"), icon: <FlagIcon />, dot: null },
    {
      id: "check",
      label: gt("Check", { $context: "notch tab showing the last verification" }),
      icon: <CircleCheckIcon />,
      dot: failing ? "bg-destructive" : null,
    },
    { id: "hints", label: gt("Hints"), icon: <LightbulbIcon />, dot: null },
    {
      id: "focus",
      label: gt("Focus", { $context: "notch tab with the pomodoro timer" }),
      icon: <TimerIcon />,
      dot: overlay.focusTimer.running ? "bg-warning" : null,
    },
  ];
  const tabs = showsFocusTab ? allTabs : allTabs.filter((entry) => entry.id !== "focus");

  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    wheelDelta.current += event.deltaY;
    if (Math.abs(wheelDelta.current) < WHEEL_STEP) return;
    const next = nextLearnNotchTab(tab, wheelDelta.current);
    wheelDelta.current = 0;
    if (next !== tab) void desktopLearnOverlay.updateNotch({ tab: next });
  };

  const appName = overlay.targetLock?.appName ?? node?.targetApp ?? null;
  const toggleHandsOnShortcut = useLearnShortcutLabel("toggle-hands-on");

  return (
    <div
      data-testid="learn-notch-expanded"
      data-layer={layerState}
      inert={layerState === "closing"}
      className="learn-notch-layer learn-notch-expanded-panel flex flex-col"
      onTransitionEnd={settle}
      onTransitionCancel={settle}
    >
      <div
        data-testid="learn-notch-header"
        className="flex h-11 shrink-0 cursor-grab items-center gap-1 border-b border-border px-3 active:cursor-grabbing"
        onWheel={handleWheel}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        <div role="tablist" aria-label={gt("Notch tabs")} className="flex items-center gap-0.5">
          {tabs.map((entry) => {
            const selected = entry.id === tab;
            return (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-label={entry.label}
                onClick={() => void desktopLearnOverlay.updateNotch({ tab: entry.id })}
                className={cn(
                  "relative flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-sm outline-none transition-colors sm:h-7 [&_svg]:size-4",
                  selected
                    ? "bg-muted font-medium text-foreground"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {entry.icon}
                {selected ? <span>{entry.label}</span> : null}
                {entry.dot ? (
                  <span aria-hidden="true" className={cn("size-1.5 rounded-full", entry.dot)} />
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="flex-1" />
        {overlay.observationGrant ? (
          <LearnObservationShareDot grant={overlay.observationGrant} />
        ) : null}
        <LearnSnapButton overlay={overlay} size="icon-sm" />
        {hasDesktopLearnRegionSnap() && showsLearnObservationChrome(overlay) ? (
          <SharedTooltipTrigger
            label={gt("Snap region")}
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={gt("Snap region")}
                onClick={() => void desktopLearnOverlay.snapRegion()}
              />
            }
          >
            <CropIcon />
          </SharedTooltipTrigger>
        ) : null}
        <Button
          size="sm"
          variant={tutorOpen ? "default" : "outline"}
          aria-pressed={tutorOpen}
          onClick={() => void desktopLearnOverlay.setTutorMode(tutorOpen ? "closed" : "popup")}
        >
          <MessageSquareIcon />
          <T>Tutor</T>
        </Button>
        <Popover open={adjusting} onOpenChange={onAdjustingChange}>
          <SharedTooltipTrigger
            label={gt("Adjust notch")}
            render={
              <PopoverTrigger
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={gt("Adjust notch")}
                    aria-pressed={adjusting}
                  />
                }
              />
            }
          >
            <SlidersHorizontalIcon />
          </SharedTooltipTrigger>
          <PopoverPopup align="end" padding="compact">
            <LearnOverlaySettingsControls preferences={overlay} />
            {showsFocusTab ? null : (
              <Button
                size="xs"
                variant="ghost"
                className="mt-1 w-full justify-start"
                onClick={() => {
                  onAdjustingChange(false);
                  void desktopLearnOverlay.updateNotch({ tab: "focus" });
                }}
              >
                <TimerIcon />
                <T>Focus timer</T>
              </Button>
            )}
          </PopoverPopup>
        </Popover>
        <SharedTooltipTrigger
          label={overlay.notchPinned ? gt("Unpin notch") : gt("Pin notch open")}
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-pressed={overlay.notchPinned}
              aria-label={overlay.notchPinned ? gt("Unpin notch") : gt("Pin notch open")}
              onClick={() =>
                void desktopLearnOverlay.updateNotch({
                  pinned: !overlay.notchPinned,
                  expanded: true,
                })
              }
            />
          }
        >
          {overlay.notchPinned ? <PinOffIcon /> : <PinIcon />}
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          label={gt("Return to T3 Learn")}
          render={
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt("Return to T3 Learn")}
              onClick={onReturnToApp}
            />
          }
        >
          <ArrowUpLeftIcon />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          label={
            toggleHandsOnShortcut
              ? gt("End Hands-On ({shortcut})", { shortcut: toggleHandsOnShortcut })
              : gt("End Hands-On")
          }
          render={
            <Button
              size="icon-sm"
              variant="ghost-destructive"
              aria-label={gt("End Hands-On")}
              onClick={onEndHandsOn}
            />
          }
        >
          <SquareIcon />
        </SharedTooltipTrigger>
      </div>
      <div
        data-testid="learn-notch-context"
        className="flex h-8 shrink-0 items-center gap-2 px-1.5 pt-1"
      >
        <div className="flex min-w-0 flex-1">
          <LearnModuleSwitcher
            displayMode="panel"
            tree={session.tree}
            activeSlug={node?.slug ?? overlay.activeNodeSlug}
            title={node?.title ?? null}
            onMenuOpenChange={onModuleMenuOpenChange}
          />
        </div>
        <LearnQuickHelpPill quickHelp={session.quickHelp} />
        <div className="flex min-w-0 max-w-44 shrink-0">
          <LearnTargetLockPill
            displayMode="panel"
            lock={overlay.targetLock}
            onMenuOpenChange={onTargetMenuOpenChange}
          />
        </div>
      </div>
      {layerState === "open" && overlay.pendingObservationRequest ? (
        <div className="shrink-0 px-3 pt-2">
          <LearnObservationConsentChip request={overlay.pendingObservationRequest} />
        </div>
      ) : null}
      <div
        key={tab}
        role="tabpanel"
        data-direction={tabDirection}
        className="learn-notch-tabpanel flex min-h-0 flex-1 flex-col"
      >
        {tab === "step" ? (
          <LearnStepPanel
            session={session}
            density="notch"
            overlay={overlay}
            state={stepState}
            onStateChange={onStepStateChange}
            onOpenFullLesson={onOpenFullLesson}
          />
        ) : null}
        {tab === "check" ? (
          <LearnCheckPanel
            session={session}
            density="notch"
            verifierLabel={node?.verifierKind ?? null}
            away={overlay.away}
            observing={showsLearnObservationChrome(overlay)}
          />
        ) : null}
        {tab === "hints" ? (
          <LearnHintsPanel session={session} density="notch" appName={appName} />
        ) : null}
        {tab === "focus" ? <LearnFocusPanel overlay={overlay} node={node} density="notch" /> : null}
      </div>
    </div>
  );
}
