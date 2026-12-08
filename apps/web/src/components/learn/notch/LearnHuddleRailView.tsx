import {
  type DesktopLearnOverlayState,
  type DesktopLearnRailTab,
  showsLearnObservationChrome,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import {
  ArrowUpLeftIcon,
  CircleCheckIcon,
  CropIcon,
  EyeIcon,
  EyeOffIcon,
  FlagIcon,
  LightbulbIcon,
  Maximize2Icon,
  MessageSquareIcon,
  Minimize2Icon,
  PauseIcon,
  PlayIcon,
  SquareIcon,
  TimerIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { T3Wordmark } from "~/components/T3Wordmark";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { desktopLearnOverlay, hasDesktopLearnRegionSnap } from "~/lib/desktopLearnOverlay";
import { cn } from "~/lib/utils";

import { ComposerModelPickerSheetContext } from "../../chat/composerModelPickerPresentation";
import { learnFocusProgress } from "../learnFocusTimer";
import { learnStepProgress, learnTwinRepStage } from "../learnHandsOn.logic";
import { useLearnShortcutLabel } from "../learnShortcuts";
import {
  LearnCheckPanel,
  LearnFocusClockLabel,
  LearnFocusPanel,
  LearnFocusRing,
  LearnHintsPanel,
  type LearnHandsOnSessionView,
  LearnModuleSwitcher,
  LearnStepDots,
  LearnStepPanel,
  LearnSnapButton,
  LearnQuickHelpPill,
  LearnTargetLockPill,
  useLearnSecondClock,
  useLearnStepPanelState,
} from "./LearnHandsOnParts";
import { LearnObservationConsentChip, LearnObservationShareDot } from "./LearnObservationConsent";
import { LearnOverlayTutor } from "./LearnOverlayTutor";

export interface LearnHuddleRailViewProps {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: LearnHandsOnSessionView;
  readonly onReturnToApp: () => void;
  readonly onEndHandsOn: () => void;
}

/** Linux tiling compositors get a docked rail with all five tabs instead of a floating notch. */
export function LearnHuddleRailView({
  overlay,
  session,
  onReturnToApp,
  onEndHandsOn,
}: LearnHuddleRailViewProps) {
  const gt = useGT();
  const learnHideFromRecordings = useClientSettings((settings) => settings.learnHideFromRecordings);
  const toggleHandsOnShortcut = useLearnShortcutLabel("toggle-hands-on");
  const { node, tree } = session;
  const tab = overlay.railTab;
  const failing = node?.lastCheck?.passed === false;
  const progress = node ? learnStepProgress(node) : null;
  const appName = overlay.targetLock?.appName ?? node?.targetApp ?? null;
  // A narrow rail has no room for the model popover, so the picker covers the tab instead.
  const [panelElement, setPanelElement] = useState<HTMLElement | null>(null);
  const [stepState, setStepState] = useLearnStepPanelState({
    shown: tab === "step",
    density: "rail",
    notchPinned: overlay.notchPinned,
    node,
  });

  const tabs: ReadonlyArray<{
    readonly id: DesktopLearnRailTab;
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
    { id: "tutor", label: gt("Tutor"), icon: <MessageSquareIcon />, dot: null },
    {
      id: "focus",
      label: gt("Focus", { $context: "notch tab with the pomodoro timer" }),
      icon: <TimerIcon />,
      dot: overlay.focusTimer.running ? "bg-warning" : null,
    },
  ];

  return (
    <div
      data-testid="learn-huddle-rail"
      className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
    >
      <header className="flex h-12 shrink-0 items-center gap-1.5 px-3">
        <T3Wordmark aria-hidden="true" className="h-3.5 w-auto shrink-0" />
        <span className="text-sm font-semibold text-primary">
          <T>Learn</T>
        </span>
        <span className="min-w-0 truncate text-sm text-muted-foreground">{tree?.title}</span>
        <div className="flex-1" />
        <LearnQuickHelpPill quickHelp={session.quickHelp} />
        <LearnTargetLockPill
          lock={overlay.targetLock}
          suffix={
            overlay.railDocked ? (
              <span className="text-muted-foreground">
                <T>· Tiled</T>
              </span>
            ) : null
          }
        />
        {overlay.observationGrant ? (
          <LearnObservationShareDot grant={overlay.observationGrant} />
        ) : null}
        <LearnSnapButton overlay={overlay} size="icon-xs" />
        {hasDesktopLearnRegionSnap() && showsLearnObservationChrome(overlay) ? (
          <SharedTooltipTrigger
            label={gt("Snap region")}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt("Snap region")}
                onClick={() => void desktopLearnOverlay.snapRegion()}
              />
            }
          >
            <CropIcon />
          </SharedTooltipTrigger>
        ) : null}
        <SharedTooltipTrigger
          label={learnHideFromRecordings ? gt("Show in recordings") : gt("Hide from recordings")}
          render={
            <Button
              size="icon-xs"
              variant={learnHideFromRecordings ? "secondary" : "ghost"}
              aria-label={gt("Hide from recordings")}
              aria-pressed={learnHideFromRecordings}
              onClick={() =>
                void updateClientSettings({ learnHideFromRecordings: !learnHideFromRecordings })
              }
            />
          }
        >
          {learnHideFromRecordings ? <EyeOffIcon /> : <EyeIcon />}
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          label={overlay.railDocked ? gt("Undock rail") : gt("Dock rail beside target")}
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={overlay.railDocked ? gt("Undock rail") : gt("Dock rail beside target")}
              onClick={() =>
                void (overlay.railDocked
                  ? desktopLearnOverlay.restoreHuddleRail()
                  : desktopLearnOverlay.dockHuddleRail())
              }
            />
          }
        >
          {overlay.railDocked ? <Minimize2Icon /> : <Maximize2Icon />}
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          label={gt("Return to T3 Learn")}
          render={
            <Button
              size="icon-xs"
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
              size="icon-xs"
              variant="ghost-destructive"
              aria-label={gt("End Hands-On")}
              onClick={onEndHandsOn}
            />
          }
        >
          <SquareIcon />
        </SharedTooltipTrigger>
      </header>
      {overlay.pendingObservationRequest ? (
        <div className="shrink-0 px-3 pb-2">
          <LearnObservationConsentChip request={overlay.pendingObservationRequest} />
        </div>
      ) : null}
      <div
        role="tablist"
        aria-label={gt("Rail tabs")}
        className="flex shrink-0 items-center gap-0.5 border-b border-border px-2 pb-1.5"
      >
        {tabs.map((entry) => {
          const selected = entry.id === tab;
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => void desktopLearnOverlay.updateNotch({ railTab: entry.id })}
              className={cn(
                "flex h-8 flex-1 items-center justify-center gap-1.5 rounded-md text-sm outline-none [&_svg]:size-3.5",
                selected
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {entry.icon}
              <span>{entry.label}</span>
              {entry.dot ? (
                <span aria-hidden="true" className={cn("size-1.5 rounded-full", entry.dot)} />
              ) : null}
            </button>
          );
        })}
      </div>
      {node ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-border py-2 pr-4 pl-2">
          <div className="flex min-w-0 flex-1">
            <LearnModuleSwitcher tree={tree} activeSlug={node.slug} title={node.title} />
          </div>
          <LearnStepDots node={node} />
          {progress && progress.total > 0 ? (
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {gt("Step {current}/{total}", { current: progress.current, total: progress.total })}
            </span>
          ) : null}
        </div>
      ) : null}
      <div ref={setPanelElement} role="tabpanel" className="relative flex min-h-0 flex-1 flex-col">
        {tab === "step" ? (
          <LearnStepPanel
            session={session}
            density="rail"
            overlay={overlay}
            state={stepState}
            onStateChange={setStepState}
          />
        ) : null}
        {tab === "check" ? (
          <LearnCheckPanel
            session={session}
            density="rail"
            verifierLabel={node?.verifierKind ?? null}
            away={overlay.away}
            observing={showsLearnObservationChrome(overlay)}
          />
        ) : null}
        {tab === "hints" ? (
          <LearnHintsPanel session={session} density="rail" appName={appName} />
        ) : null}
        {tab === "tutor" ? (
          <ComposerModelPickerSheetContext value={{ mode: "sheet", portalContainer: panelElement }}>
            <LearnOverlayTutor overlay={overlay} session={session} />
          </ComposerModelPickerSheetContext>
        ) : null}
        {tab === "focus" ? <LearnFocusPanel overlay={overlay} node={node} density="rail" /> : null}
      </div>
      <RailFocusBar overlay={overlay} session={session} />
    </div>
  );
}

function RailFocusBar({
  overlay,
  session,
}: {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: LearnHandsOnSessionView;
}) {
  const gt = useGT();
  const timer = overlay.focusTimer;
  const nowMs = useLearnSecondClock(timer.running && !overlay.away);
  const stage = session.node ? learnTwinRepStage(session.node) : null;
  return (
    <div className="flex h-12 shrink-0 items-center gap-2.5 border-t border-border px-4">
      <LearnFocusRing progress={learnFocusProgress(timer, nowMs)} size={20} stroke={3} />
      <span className="text-sm font-semibold tabular-nums">
        <LearnFocusClockLabel timer={timer} away={overlay.away} />
      </span>
      <span className="text-sm text-muted-foreground">
        <T>Focus</T>
      </span>
      {stage && stage !== "owned" ? (
        <Badge variant="warning">
          {stage === "rep-2" ? <T>Twin-Rep 2/2</T> : <T>Twin-Rep 1/2</T>}
        </Badge>
      ) : null}
      <div className="flex-1" />
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={timer.running ? gt("Pause focus timer") : gt("Start focus timer")}
        onClick={() =>
          void desktopLearnOverlay.updateFocusTimer({ action: timer.running ? "pause" : "start" })
        }
      >
        {timer.running ? <PauseIcon /> : <PlayIcon />}
      </Button>
    </div>
  );
}
