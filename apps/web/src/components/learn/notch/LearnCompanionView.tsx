import { type DesktopLearnOverlayState, showsLearnObservationChrome } from "@heurel/contracts/ipc";
import { T, useGT } from "gt-react";
import { ArrowUpLeftIcon, CropIcon, EyeIcon, EyeOffIcon, SquareIcon, XIcon } from "lucide-react";

import { HeurelWordmark } from "~/components/HeurelWordmark";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { desktopLearnOverlay, hasDesktopLearnRegionSnap } from "~/lib/desktopLearnOverlay";
import { cn } from "~/lib/utils";

import { learnStepProgress } from "../learnHandsOn.logic";
import { useLearnShortcutLabel } from "../learnShortcuts";
import {
  type LearnHandsOnSessionView,
  LearnModuleSwitcher,
  LearnQuickHelpPill,
  LearnSnapButton,
  LearnStepDots,
  LearnTargetLockPill,
  useLearnStepPanelState,
} from "./LearnHandsOnParts";
import { LearnHandsOnTabList, LearnHandsOnTabPanel } from "./LearnNotchView";
import { LearnObservationConsentChip, LearnObservationShareDot } from "./LearnObservationConsent";
import { LearnTutorCard } from "./LearnTutorCard";

export interface LearnCompanionViewProps {
  readonly overlay: DesktopLearnOverlayState;
  readonly session: LearnHandsOnSessionView;
  readonly onReturnToApp: () => void;
  readonly onEndHandsOn: () => void;
}

export function LearnCompanionView({
  overlay,
  session,
  onReturnToApp,
  onEndHandsOn,
}: LearnCompanionViewProps) {
  const gt = useGT();
  const learnHideFromRecordings = useClientSettings((settings) => settings.learnHideFromRecordings);
  const toggleHandsOnShortcut = useLearnShortcutLabel("toggle-hands-on");
  const { node, tree } = session;
  const tutorOnly = overlay.presentationMode === "notch";
  const progress = node ? learnStepProgress(node) : null;
  const [stepState, setStepState] = useLearnStepPanelState({
    shown: !tutorOnly && overlay.notchTab === "step",
    density: "companion",
    notchPinned: overlay.notchPinned,
    node,
  });

  return (
    <div
      data-testid="learn-companion"
      className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
    >
      <header
        className={cn(
          "flex shrink-0 items-center gap-1.5 px-3",
          tutorOnly ? "min-h-12 flex-wrap py-2" : "h-12",
        )}
      >
        <HeurelWordmark aria-hidden="true" className="h-3.5 w-auto shrink-0" />
        <span className="text-sm font-semibold text-primary">
          {tutorOnly ? <T>Tutor</T> : <T>Learn</T>}
        </span>
        <span
          className={cn(
            "min-w-0 truncate text-sm text-muted-foreground",
            tutorOnly && "flex-1 basis-16",
          )}
        >
          {tutorOnly ? (node?.title ?? tree?.title) : tree?.title}
        </span>
        {tutorOnly ? null : <div className="flex-1" />}
        <LearnQuickHelpPill quickHelp={session.quickHelp} />
        <LearnTargetLockPill lock={overlay.targetLock} />
        <div className={tutorOnly ? "ms-auto flex items-center gap-1.5" : "contents"}>
          {overlay.observationGrant ? (
            <LearnObservationShareDot grant={overlay.observationGrant} />
          ) : null}
          <LearnSnapButton overlay={overlay} size="icon-xs" />
          {hasDesktopLearnRegionSnap() && showsLearnObservationChrome(overlay) ? (
            <SharedTooltipTrigger
              label={gt`Snap region`}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Snap region`}
                  onClick={() => void desktopLearnOverlay.snapRegion()}
                />
              }
            >
              <CropIcon />
            </SharedTooltipTrigger>
          ) : null}
          <SharedTooltipTrigger
            label={learnHideFromRecordings ? gt`Show in recordings` : gt`Hide from recordings`}
            render={
              <Button
                size="icon-xs"
                variant={learnHideFromRecordings ? "secondary" : "ghost"}
                aria-label={gt`Hide from recordings`}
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
            label={gt`Return to Heurel`}
            render={
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Return to Heurel`}
                onClick={onReturnToApp}
              />
            }
          >
            <ArrowUpLeftIcon />
          </SharedTooltipTrigger>
          {tutorOnly ? (
            <SharedTooltipTrigger
              label={gt`Close tutor`}
              render={
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Close tutor`}
                  onClick={() => void desktopLearnOverlay.updateNotch({ tutorOpen: false })}
                />
              }
            >
              <XIcon />
            </SharedTooltipTrigger>
          ) : (
            <SharedTooltipTrigger
              label={
                toggleHandsOnShortcut
                  ? gt`End Hands-On (${{ shortcut: toggleHandsOnShortcut }})`
                  : gt`End Hands-On`
              }
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  aria-label={gt`End Hands-On`}
                  onClick={onEndHandsOn}
                />
              }
            >
              <SquareIcon />
            </SharedTooltipTrigger>
          )}
        </div>
      </header>
      {!tutorOnly && overlay.pendingObservationRequest ? (
        <div className="shrink-0 px-3 pb-2">
          <LearnObservationConsentChip request={overlay.pendingObservationRequest} />
        </div>
      ) : null}
      <div
        data-testid="learn-companion-cards"
        className="flex min-h-0 flex-1 flex-col gap-2 px-2 pb-2 min-[760px]:flex-row"
      >
        {tutorOnly ? null : (
          <section
            aria-label={gt`Steps`}
            data-testid="learn-companion-steps"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border bg-card"
          >
            <LearnHandsOnTabList
              overlay={overlay}
              session={session}
              className="shrink-0 border-b border-border px-2 py-1.5"
            />
            {node ? (
              <div className="flex shrink-0 items-center gap-2 border-b border-border py-1.5 pr-3 pl-1.5">
                <div className="flex min-w-0 flex-1">
                  <LearnModuleSwitcher
                    displayMode="panel"
                    tree={tree}
                    activeSlug={node.slug}
                    title={node.title}
                  />
                </div>
                <LearnStepDots node={node} />
                {progress && progress.total > 0 ? (
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {gt`Step ${{ current: progress.current }}/${{ total: progress.total }}`}
                  </span>
                ) : null}
              </div>
            ) : null}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              <LearnHandsOnTabPanel
                overlay={overlay}
                session={session}
                density="companion"
                stepState={stepState}
                onStepStateChange={setStepState}
              />
            </div>
          </section>
        )}
        <LearnTutorCard overlay={overlay} session={session} className="flex-1" />
      </div>
    </div>
  );
}
