import { showsLearnObservationChrome } from "@heurel/contracts/ipc";
import { T, useGT, Var } from "gt-react";
import { AppWindowIcon, XIcon } from "lucide-react";
import { useEffect, useEffectEvent } from "react";

import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { desktopLearnOverlay, useDesktopLearnOverlayState } from "~/lib/desktopLearnOverlay";

import {
  learnShortcutLabel,
  matchLearnShortcut,
  useLearnShortcutOverrides,
} from "../learnShortcuts";
import { useLearnHandsOnSession } from "../useLearnHandsOnSession";
import { LearnCompanionView } from "./LearnCompanionView";
import { LearnNotchView } from "./LearnNotchView";
import { useLearnHandsOnShortcuts } from "./useLearnHandsOnShortcuts";

/**
 * Browsers cannot float windows over other apps, so the page stages the hands-on overlay over
 * itself: the same notch or Linux companion the desktop app draws, driven by the same state.
 */
export function LearnHandsOnPreview({
  background = false,
  onClose,
  onOpenLesson,
}: {
  readonly background?: boolean;
  readonly onClose: () => void;
  /** Leaves the preview for the session's module as a lesson; the session keeps running. */
  readonly onOpenLesson: (nodeSlug: string | null) => void;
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
  // The notch is staged only inside this preview, so a reading pin must not outlive it.
  const openLesson = () => {
    if (overlay.notchPinned) void desktopLearnOverlay.updateNotch({ pinned: false });
    onOpenLesson(overlay.activeNodeSlug);
  };

  const learnShortcuts = useLearnShortcutOverrides();
  const checkShortcut = learnShortcutLabel("check", navigator.platform, learnShortcuts);
  const hintShortcut = learnShortcutLabel("hint", navigator.platform, learnShortcuts);
  const tutorShortcut = learnShortcutLabel("toggle-tutor", navigator.platform, learnShortcuts);
  // Snap has nothing to look at until a window is attached.
  const snapShortcut = showsLearnObservationChrome(overlay)
    ? learnShortcutLabel("snap", navigator.platform, learnShortcuts)
    : null;

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (background) return;
    if (event.key === "Escape") {
      close();
      return;
    }
    const action = matchLearnShortcut(event, navigator.platform, learnShortcuts);
    if (!action) return;
    event.preventDefault();
    if (action === "toggle-hands-on") close();
    else desktopLearnOverlay.dispatchShortcut(action);
  });

  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- stands in for the desktop host's global hands-on shortcuts while the preview is open
  useEffect(() => {
    if (background) return;
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [background]);

  const appName = overlay.targetLock?.appName ?? session.node?.targetApp ?? null;
  const companion = overlay.presentationMode === "companion";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={gt`Hands-On preview`}
      data-testid="learn-hands-on-preview"
      className="fixed inset-0 z-40 flex bg-background/90 backdrop-blur-sm"
    >
      <div className="relative flex min-w-0 flex-1 flex-col items-center overflow-hidden">
        {companion ? null : (
          <LearnNotchView
            overlay={overlay}
            session={session}
            onReturnToApp={openLesson}
            onOpenFullLesson={openLesson}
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
            aria-label={gt`Hands-On layout`}
            value={[overlay.presentationMode]}
            onValueChange={(values) => {
              const next = values[0];
              if (next === "notch" || next === "companion") {
                desktopLearnOverlay.setPresentationMode(next);
              }
            }}
          >
            <ToggleGroupItem value="notch">
              <T>Notch</T>
            </ToggleGroupItem>
            <ToggleGroupItem value="companion">
              <T>Companion window</T>
            </ToggleGroupItem>
          </ToggleGroup>
          <Button size="sm" variant="ghost" onClick={close}>
            <XIcon />
            <T>End session</T>
          </Button>
        </div>
        <ul
          aria-label={gt`Hands-On shortcuts`}
          data-testid="learn-hands-on-preview-shortcuts"
          className="mb-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
        >
          {checkShortcut ? (
            <li className="flex items-center gap-1.5">
              <Kbd>{checkShortcut}</Kbd>
              {gt({ context: "button that runs the lesson check" })`Check`}
            </li>
          ) : null}
          {hintShortcut ? (
            <li className="flex items-center gap-1.5">
              <Kbd>{hintShortcut}</Kbd>
              <T>Hint</T>
            </li>
          ) : null}
          {tutorShortcut ? (
            <li className="flex items-center gap-1.5">
              <Kbd>{tutorShortcut}</Kbd>
              <T>Tutor</T>
            </li>
          ) : null}
          {snapShortcut ? (
            <li className="flex items-center gap-1.5">
              <Kbd>{snapShortcut}</Kbd>
              <T>Snap</T>
            </li>
          ) : null}
          <li className="flex items-center gap-1.5">
            <Kbd>Esc</Kbd>
            <T>End session</T>
          </li>
        </ul>
      </div>
      {companion || overlay.notchTutorOpen === true ? (
        <div
          className={
            companion
              ? "h-full w-[880px] max-w-[60%] shrink-0 border-l border-border"
              : "h-full w-[440px] max-w-[45%] shrink-0 border-l border-border"
          }
        >
          <LearnCompanionView
            overlay={overlay}
            session={session}
            onReturnToApp={openLesson}
            onEndHandsOn={close}
          />
        </div>
      ) : null}
    </div>
  );
}
