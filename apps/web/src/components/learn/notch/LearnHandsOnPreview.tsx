import { T, useGT, Var } from "gt-react";
import { AppWindowIcon, XIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import { Button } from "~/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "~/lib/desktopLearnOverlay";

import { matchLearnShortcut } from "../learnShortcuts";
import { useLearnHandsOnSession } from "../useLearnHandsOnSession";
import { LearnHuddleRailView } from "./LearnHuddleRailView";
import { LearnNotchView } from "./LearnNotchView";
import { LearnTutorOrbPopup } from "./LearnTutorOrbPopup";
import { useLearnHandsOnShortcuts } from "./useLearnHandsOnShortcuts";

/**
 * Browsers cannot float windows over other apps, so the page stages the hands-on overlay over
 * itself: the same notch, rail, and tutor the desktop app draws, driven by the same state.
 */
export function LearnHandsOnPreview({
  background = false,
  onClose,
}: {
  readonly background?: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const overlay = useDesktopLearnOverlayState();
  const session = useLearnHandsOnSession({
    environmentId: overlay.environmentId,
    workspaceRoot: overlay.workspaceRoot,
    courseId: overlay.courseId,
    nodeSlug: overlay.activeNodeSlug,
  });
  useLearnHandsOnShortcuts(overlay, session, "preview");

  const close = () => {
    void desktopLearnOverlay.endHandsOn();
    onClose();
  };

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (background) return;
    if (event.key === "Escape") {
      close();
      return;
    }
    const action = matchLearnShortcut(event);
    if (!action) return;
    event.preventDefault();
    if (action === "toggle-hands-on") close();
    else desktopLearnOverlay.dispatchShortcut(action);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stands in for the desktop host's global hands-on shortcuts while the preview is open
  useEffect(() => {
    if (background) return;
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [background]);

  const appName = overlay.targetLock?.appName ?? session.node?.targetApp ?? null;
  const rail = overlay.presentationMode === "huddle-rail";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={gt("Hands-On preview")}
      data-testid="learn-hands-on-preview"
      className="fixed inset-0 z-40 flex bg-background/90 backdrop-blur-sm"
    >
      <div className="relative flex min-w-0 flex-1 flex-col items-center overflow-hidden">
        {rail ? null : (
          <LearnNotchView
            overlay={overlay}
            session={session}
            onReturnToApp={close}
            onEndHandsOn={close}
          />
        )}
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted-foreground">
          <AppWindowIcon aria-hidden="true" className="size-8" />
          <p className="max-w-sm">
            {appName ? (
              <T>
                In the desktop app this floats over <Var>{appName}</Var>. Work there, then check
                from the notch.
              </T>
            ) : (
              <T>In the desktop app this floats over the app you are learning.</T>
            )}
          </p>
        </div>
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-border bg-card p-1.5">
          <ToggleGroup
            aria-label={gt("Hands-On layout")}
            value={[overlay.presentationMode]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === "notch" || next === "huddle-rail") {
                desktopLearnOverlay.setPresentationMode(next);
              }
            }}
          >
            <ToggleGroupItem value="notch">
              <T>Notch</T>
            </ToggleGroupItem>
            <ToggleGroupItem value="huddle-rail">
              <T>Huddle Rail</T>
            </ToggleGroupItem>
          </ToggleGroup>
          <Button size="sm" variant="ghost" onClick={close}>
            <XIcon />
            <T>End session</T>
          </Button>
        </div>
      </div>
      {rail ? (
        <div className="h-full w-[380px] max-w-full shrink-0 border-l border-border">
          <LearnHuddleRailView
            overlay={overlay}
            session={session}
            onReturnToApp={close}
            onEndHandsOn={close}
          />
        </div>
      ) : (
        <LearnTutorOrbPopup overlay={overlay} session={session} positionSpace="client" />
      )}
    </div>
  );
}
