import { useAtomValue } from "@effect/atom-react";
import { minuteTick, secondTick } from "@t3tools/client-runtime/clock";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type {
  DesktopLearnCaptureTargetResult,
  DesktopLearnFocusTimerState,
  DesktopLearnOverlayState,
  EnvironmentId,
} from "@t3tools/contracts";
import type {
  LearnNodeDocument,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@t3tools/contracts/learn";
import { msg, T, useGT, useMessages, Var } from "gt-react";
import {
  BookOpenIcon,
  CameraIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleDotIcon,
  CircleIcon,
  FileCodeIcon,
  LightbulbIcon,
  LockIcon,
  MessageSquareIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  RepeatIcon,
  RotateCcwIcon,
  SkipForwardIcon,
  SquareArrowOutUpRightIcon,
  TerminalIcon,
  XCircleIcon,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useState, useSyncExternalStore } from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Kbd } from "~/components/ui/kbd";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { openInEditorMenuLabel } from "~/editorLabels";
import { useOpenInPreferredEditor, usePreferredEditor } from "~/editorPreferences";
import { useClientSettings } from "~/hooks/useSettings";
import { desktopLearnOverlay } from "~/lib/desktopLearnOverlay";
import { m, type MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { formatRelativeTimeLabel, formatShortTimestamp } from "~/timestampFormat";

import { resolveLearnDepthPresentation, showLearnStepDetail } from "../learnDepth.logic";
import {
  formatLearnFocusClock,
  LEARN_FOCUS_DURATION_SEC,
  type LearnFocusMode,
  learnFocusEndsAtMs,
  learnFocusProgress,
  learnFocusRemainingSec,
} from "../learnFocusTimer";
import {
  buildLearnHintRungs,
  isLearnCheckPassing,
  isLearnNativeAppExercise,
  isLearnShellCheck,
  joinLearnWorkspacePath,
  type LearnHintRung,
  learnCheckCriteria,
  learnNativeAppName,
  learnStepCue,
  learnStepProgress,
  type LearnTwinRepCheck,
  learnTwinRepCheckCriteria,
  learnTwinRepStage,
  tallyLearnCheck,
} from "../learnHandsOn.logic";
import { learnShortcutLabel } from "../learnShortcuts";
import { LearnTargetWindowMenu, TargetAppIcon } from "../LearnTargetWindowMenu";

// The lesson's Markdown renders only once a learner opens it, so the notch window starts light.
const LessonMarkdown = lazy(() => import("~/components/ChatMarkdown"));

/** What every hands-on surface reads and does; `useLearnHandsOnSession` supplies it. */
export interface LearnHandsOnSessionView {
  readonly environmentId: EnvironmentId | null;
  readonly tree: LearnTreeSnapshot | null;
  readonly node: LearnNodeDocument | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly checking: boolean;
  readonly requestingHint: boolean;
  readonly canRunCheck: boolean;
  readonly canRequestHint: boolean;
  readonly refresh: () => Promise<void>;
  readonly runCheck: () => Promise<void>;
  readonly requestHint: () => Promise<void>;
}

export type LearnHandsOnDensity = "notch" | "rail";

const neverSubscribe = () => () => {};
const frozenClock = () => 0;

/** Wall-clock ms, advancing once a second only while `live`, so an idle timer never repaints. */
export function useLearnSecondClock(live: boolean): number {
  return useSyncExternalStore(
    live ? secondTick.subscribe : neverSubscribe,
    live ? secondTick.getSnapshot : frozenClock,
    live ? secondTick.getSnapshot : frozenClock,
  );
}

/** Wall-clock ms at the start of the current minute, for "5 minutes ago" labels. */
function useLearnMinuteClock(): number {
  return Date.parse(
    `${useSyncExternalStore(minuteTick.subscribe, minuteTick.getSnapshot)}:00.000Z`,
  );
}

export function LearnFocusRing({
  progress,
  size,
  stroke = 6,
  children,
}: {
  readonly progress: number;
  readonly size: number;
  readonly stroke?: number;
  readonly children?: ReactNode;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg aria-hidden="true" viewBox={`0 0 ${size} ${size}`} className="size-full -rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="stroke-muted"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - progress)}
          className="stroke-warning"
        />
      </svg>
      {children ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div>
      ) : null}
    </div>
  );
}

export function LearnStepDots({ node }: { readonly node: Pick<LearnNodeDocument, "steps"> }) {
  const steps = node.steps ?? [];
  const progress = learnStepProgress(node);
  if (steps.length === 0) return null;
  return (
    <span aria-hidden="true" className="flex items-center gap-1">
      {steps.map((step, index) => (
        <span
          key={step.id}
          className={cn(
            "size-2 rounded-xs",
            step.done ? "bg-success" : index + 1 === progress.current ? "bg-primary" : "bg-muted",
          )}
        />
      ))}
    </span>
  );
}

/** `header` is a compact pill for toolbars; `panel` is a full-width select row like the branch picker. */
type LearnSwitcherDisplayMode = "header" | "panel";

/** The window the session follows; picking another re-locks to it. */
export function LearnTargetLockPill({
  lock,
  suffix,
  onMenuOpenChange,
  displayMode = "header",
}: {
  readonly lock: DesktopLearnOverlayState["targetLock"];
  readonly suffix?: ReactNode;
  readonly onMenuOpenChange?: (open: boolean) => void;
  readonly displayMode?: LearnSwitcherDisplayMode;
}) {
  const gt = useGT();
  const panel = displayMode === "panel";
  return (
    <LearnTargetWindowMenu
      align="end"
      trigger={
        panel ? (
          <ThreadDetailsControl
            part="select"
            aria-label={gt("Change target app")}
            className="min-w-0 max-w-full active:scale-100"
          />
        ) : (
          <Button size="xs" variant="outline" aria-label={gt("Change target app")} />
        )
      }
      selected={lock}
      onPick={(window) =>
        void desktopLearnOverlay.setTargetLock({
          windowId: window.id,
          appName: window.appName,
          windowTitleContains: window.title,
          ...(window.processId === undefined ? {} : { processId: window.processId }),
          ...(window.iconDataUrl ? { iconDataUrl: window.iconDataUrl } : {}),
        })
      }
      reset={
        lock
          ? { label: <T>Unlock</T>, onSelect: () => void desktopLearnOverlay.setTargetLock(null) }
          : null
      }
      {...(onMenuOpenChange ? { onOpenChange: onMenuOpenChange } : {})}
    >
      {panel ? (
        <>
          {lock?.iconDataUrl ? (
            <TargetAppIcon
              iconDataUrl={lock.iconDataUrl}
              className={THREAD_DETAILS_PANEL_ICON_CLASS}
            />
          ) : (
            <LockIcon
              aria-hidden="true"
              className={cn(
                THREAD_DETAILS_PANEL_ICON_CLASS,
                lock?.connected && "text-success",
                lock && !lock.connected && "text-warning",
              )}
            />
          )}
          <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {lock?.appName ?? gt("No target")}
          </span>
          {suffix}
        </>
      ) : (
        <>
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 rounded-full",
              lock === null ? "bg-muted-foreground" : lock.connected ? "bg-success" : "bg-warning",
            )}
          />
          <span className="max-w-28 truncate">{lock?.appName ?? gt("No target")}</span>
          {suffix}
          <ChevronDownIcon />
        </>
      )}
    </LearnTargetWindowMenu>
  );
}

function ModuleStatusIcon({ status }: { readonly status: LearnTreeNodeSummary["status"] }) {
  if (status === "locked") return <LockIcon />;
  if (status === "owned") return <CheckCircle2Icon className="text-success" />;
  return <CircleIcon />;
}

/** Switches the session to another unlocked module of the course without leaving the overlay. */
export function LearnModuleSwitcher({
  tree,
  activeSlug,
  title,
  onMenuOpenChange,
  displayMode = "header",
}: {
  readonly tree: LearnTreeSnapshot | null;
  readonly activeSlug: string | null;
  /** Shown on its own until the course tree loads. */
  readonly title: string | null;
  readonly onMenuOpenChange?: (open: boolean) => void;
  readonly displayMode?: LearnSwitcherDisplayMode;
}) {
  const gt = useGT();
  const panel = displayMode === "panel";
  const active = tree?.nodes.find((node) => node.slug === activeSlug) ?? null;
  if (tree === null || active === null) {
    if (!title) return null;
    return panel ? (
      <span className={cn(THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS, "flex items-center")}>
        <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>{title}</span>
      </span>
    ) : (
      <span className="min-w-0 truncate px-2 font-medium">{title}</span>
    );
  }
  const ariaLabel = gt("Module: {module}", { module: active.title });
  return (
    <Menu {...(onMenuOpenChange ? { onOpenChange: onMenuOpenChange } : {})}>
      {panel ? (
        <MenuTrigger
          render={
            <ThreadDetailsControl
              part="select"
              aria-label={ariaLabel}
              className="min-w-0 max-w-full active:scale-100"
            />
          }
        >
          {active.status === "owned" ? (
            <CheckCircle2Icon
              aria-hidden="true"
              className={cn(THREAD_DETAILS_PANEL_ICON_CLASS, "text-success")}
            />
          ) : active.status === "assisted" ? (
            <BookOpenIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          ) : (
            <CircleDotIcon aria-hidden="true" className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          )}
          <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {active.title}
          </span>
        </MenuTrigger>
      ) : (
        <MenuTrigger
          render={
            <Button
              size="xs"
              variant="ghost"
              aria-label={ariaLabel}
              className="min-w-0 max-w-full justify-start"
            />
          }
        >
          <span className="min-w-0 truncate font-medium">{active.title}</span>
          <ChevronDownIcon />
        </MenuTrigger>
      )}
      <MenuPopup
        align="start"
        className={cn(
          "max-h-80 max-w-[calc(100vw-2rem)]",
          panel ? "w-(--anchor-width) min-w-64" : "w-64",
        )}
      >
        {tree.nodes.map((node) => (
          <MenuItem
            key={node.slug}
            disabled={node.status === "locked"}
            onClick={() => {
              if (node.slug !== activeSlug) {
                void desktopLearnOverlay.updateNotch({ activeNodeSlug: node.slug });
              }
            }}
          >
            <ModuleStatusIcon status={node.status} />
            <MenuItemLabel className="flex-1">{node.title}</MenuItemLabel>
            {panel ? (
              <span className="shrink-0 text-xs text-muted-foreground">
                {node.slug === activeSlug ? (
                  <T>Current</T>
                ) : node.status === "locked" ? (
                  gt("Locked")
                ) : node.status === "owned" ? (
                  gt("Owned")
                ) : null}
              </span>
            ) : node.slug === activeSlug ? (
              <CircleDotIcon aria-label={gt("Current module")} className="size-3.5" />
            ) : null}
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function PanelFooter({
  density,
  children,
}: {
  readonly density: LearnHandsOnDensity;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 shrink-0 gap-2",
        density === "notch"
          ? "items-center border-t border-border px-4 py-2.5"
          : "flex-col px-3 pt-2 pb-3",
      )}
    >
      {children}
    </div>
  );
}

function PanelBody({ children }: { readonly children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-3">{children}</div>
  );
}

/** A pending Twin-Rep's task: the step can pass while this second, unassisted rep still waits. */
function LearnTwinRepPrompt({ node }: { readonly node: Pick<LearnNodeDocument, "twinRep"> }) {
  if (node.twinRep?.status !== "pending") return null;
  return (
    <Alert variant="warning" data-testid="learn-twin-rep-prompt">
      <RepeatIcon />
      <AlertTitle>
        <T>Rep 2 · Unassisted Twin-Rep</T>
      </AlertTitle>
      <AlertDescription>{node.twinRep.prompt}</AlertDescription>
    </Alert>
  );
}

function TwinRepBadge({ node }: { readonly node: LearnNodeDocument }) {
  const stage = learnTwinRepStage(node);
  if (stage === "owned") {
    return (
      <Badge variant="success" size="lg" className="min-w-0 shrink">
        <CheckCircle2Icon />
        <span className="truncate">
          <T>Owned</T>
        </span>
      </Badge>
    );
  }
  return (
    <Badge variant="warning" size="lg" className="min-w-0 shrink">
      <CircleDotIcon />
      <span className="truncate">
        {stage === "rep-2" ? <T>Rep 2 · Unassisted Twin-Rep</T> : <T>Rep 1 · First attempt</T>}
      </span>
    </Badge>
  );
}

function ShortcutTooltipLabel({
  label,
  shortcut,
}: {
  readonly label: ReactNode;
  readonly shortcut: string;
}) {
  return (
    <span className="flex items-center gap-1.5">
      <span>{label}</span>
      <Kbd>{shortcut}</Kbd>
    </span>
  );
}

function CheckButton({
  session,
  label,
  icon,
  className,
}: {
  readonly session: LearnHandsOnSessionView;
  readonly label: ReactNode;
  readonly icon?: ReactNode;
  readonly className?: string | undefined;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="sm"
          className={className}
          disabled={!session.canRunCheck || session.checking}
          onClick={() => void session.runCheck()}
        />
      }
      label={<ShortcutTooltipLabel label={label} shortcut={learnShortcutLabel("check")} />}
    >
      {icon}
      {label}
    </SharedTooltipTrigger>
  );
}

function EmptyNode({ session }: { readonly session: LearnHandsOnSessionView }) {
  return (
    <div className="flex flex-1 items-center justify-center px-4 text-center text-sm text-muted-foreground">
      {session.error ?? (session.loading ? <T>Loading lesson…</T> : <T>No lesson selected</T>)}
    </div>
  );
}

function LessonText({
  text,
  workspaceRoot,
  environmentId,
}: {
  readonly text: string;
  readonly workspaceRoot: string | null;
  readonly environmentId: EnvironmentId | null;
}) {
  return (
    <Suspense fallback={<Spinner size="xs" />}>
      <LessonMarkdown
        text={text}
        cwd={workspaceRoot ?? undefined}
        environmentId={environmentId ?? undefined}
        className="text-sm"
      />
    </Suspense>
  );
}

/** "Open in Blender", or the OS default app when the course names no native app. */
export function LearnNativeAppOpenLabel({ targetApp }: { readonly targetApp: string | undefined }) {
  const app = learnNativeAppName(targetApp);
  return app ? (
    <T>
      Open in <Var>{app}</Var>
    </T>
  ) : (
    <T>Open in default app</T>
  );
}

/**
 * Opens an exercise file so the work starts in one click: code in the learner's editor with the
 * workspace as its project, a native file such as a spreadsheet in the OS default app.
 */
export function useOpenLearnExercise(
  environmentId: EnvironmentId | null,
  workspaceRoot: string,
  exercisePath: string,
) {
  const gt = useGT();
  const availableEditors =
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.availableEditors ?? [];
  const [preferredEditor] = usePreferredEditor(availableEditors);
  const openInPreferredEditor = useOpenInPreferredEditor(
    environmentId,
    availableEditors,
    workspaceRoot,
  );
  const [error, setError] = useState<string | null>(null);
  const native = isLearnNativeAppExercise({ exercisePath });

  const open = async () => {
    setError(null);
    const result = await openInPreferredEditor(
      joinLearnWorkspacePath(workspaceRoot, exercisePath),
      native ? "file-manager" : undefined,
    );
    if (result._tag === "Success") return;
    setError(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt("Couldn't open the exercise file."),
    );
  };

  return {
    native,
    preferredEditor,
    error,
    open,
    canOpen:
      environmentId !== null &&
      (native ? availableEditors.includes("file-manager") : availableEditors.length > 0),
  };
}

function OpenExerciseButton({
  environmentId,
  workspaceRoot,
  exercisePath,
  targetApp,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly workspaceRoot: string;
  readonly exercisePath: string;
  readonly targetApp: string | undefined;
}) {
  const resolve = useMessages();
  const { native, preferredEditor, error, open, canOpen } = useOpenLearnExercise(
    environmentId,
    workspaceRoot,
    exercisePath,
  );

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Button
        size="xs"
        variant="outline"
        className="max-w-full self-start"
        disabled={!canOpen}
        onClick={() => void open()}
      >
        {native ? <SquareArrowOutUpRightIcon /> : <FileCodeIcon />}
        <span className="shrink-0">
          {native ? (
            <LearnNativeAppOpenLabel targetApp={targetApp} />
          ) : (
            openInEditorMenuLabel(preferredEditor, resolve)
          )}
        </span>
        <span className="min-w-0 truncate font-mono text-muted-foreground">{exercisePath}</span>
      </Button>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

export function LearnStepPanel({
  session,
  density,
  overlay,
}: {
  readonly session: LearnHandsOnSessionView;
  readonly density: LearnHandsOnDensity;
  readonly overlay: Pick<DesktopLearnOverlayState, "workspaceRoot" | "notchPinned">;
}) {
  const [lessonOpen, setLessonOpen] = useState(false);
  const [pinnedForLesson, setPinnedForLesson] = useState(false);
  const { node } = session;
  if (!node) return <EmptyNode session={session} />;
  const steps = node.steps ?? [];
  const progress = learnStepProgress(node);
  const cue = learnStepCue(node);
  const presentation = resolveLearnDepthPresentation(session.tree?.depth);
  const activeIndex = progress.current - 1;
  const material = node.zoomContent.material.trim();
  // Courses without steps, such as generated ones, still show the task instead of a blank panel.
  const taskText = steps.length > 0 ? "" : node.zoomContent.sheet.trim() || material;
  const lessonText = material === taskText ? "" : material;
  const hintLabel = presentation.hintAsksFirst ? (
    <T>Need a hint?</T>
  ) : node.hintLevel > 0 ? (
    <T>Next hint</T>
  ) : (
    <T>Show a hint</T>
  );

  const toggleLesson = () => {
    const next = !lessonOpen;
    setLessonOpen(next);
    if (density !== "notch") return;
    // Reading holds the notch open; the pointer drifting off it would otherwise close the lesson.
    if (next && !overlay.notchPinned) {
      setPinnedForLesson(true);
      void desktopLearnOverlay.updateNotch({ pinned: true, expanded: true });
    } else if (!next && pinnedForLesson) {
      setPinnedForLesson(false);
      if (overlay.notchPinned) void desktopLearnOverlay.updateNotch({ pinned: false });
    }
  };

  return (
    <>
      <PanelBody>
        {density === "rail" || progress.total > 0 ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {density === "rail" ? <span className="min-w-0 truncate">{node.title}</span> : null}
            <LearnStepDots node={node} />
            {progress.total > 0 ? (
              <span className="shrink-0 tabular-nums">
                <T>
                  Step <Var>{progress.current}</Var> of <Var>{progress.total}</Var>
                </T>
              </span>
            ) : null}
          </div>
        ) : null}
        <LearnTwinRepPrompt node={node} />
        <p className="text-sm font-semibold text-foreground">{cue.headline}</p>
        {steps.length > 0 ? (
          <ol
            className={cn(
              "flex flex-col",
              presentation.stepDetail === "none" ? "gap-1" : "gap-1.5",
            )}
          >
            {steps.map((step, index) => (
              <li
                key={step.id}
                aria-current={index === activeIndex ? "step" : undefined}
                className="flex items-start gap-2.5 text-sm"
              >
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-sm text-xs tabular-nums",
                    step.done ? "bg-success/16 text-success" : "bg-muted text-muted-foreground",
                  )}
                >
                  {step.done ? <CheckCircle2Icon className="size-3" /> : index + 1}
                </span>
                <span className={cn("min-w-0", step.done && "text-muted-foreground line-through")}>
                  {step.title}
                  {step.detail &&
                  showLearnStepDetail(presentation.stepDetail, index, activeIndex) ? (
                    <span className="block text-xs text-muted-foreground">{step.detail}</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ol>
        ) : null}
        {cue.expected ? (
          <div className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            <CircleIcon aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
            <span>
              <T>
                Expected: <Var>{cue.expected}</Var>
              </T>
            </span>
          </div>
        ) : null}
        {taskText ? (
          <div data-testid="learn-step-task" className="min-w-0">
            <LessonText
              text={taskText}
              workspaceRoot={overlay.workspaceRoot}
              environmentId={session.environmentId}
            />
          </div>
        ) : null}
        {node.exercisePath && overlay.workspaceRoot ? (
          <OpenExerciseButton
            environmentId={session.environmentId}
            workspaceRoot={overlay.workspaceRoot}
            exercisePath={node.exercisePath}
            targetApp={node.targetApp ?? session.tree?.targetApp}
          />
        ) : null}
        {lessonText ? (
          <div className="flex min-w-0 flex-col gap-2">
            <Button
              size="xs"
              variant="ghost"
              className="self-start"
              aria-expanded={lessonOpen}
              onClick={toggleLesson}
            >
              <BookOpenIcon />
              <T>Read lesson</T>
              <ChevronDownIcon className={cn(lessonOpen && "rotate-180")} />
            </Button>
            {lessonOpen ? (
              <div
                data-testid="learn-step-lesson"
                className="min-w-0 rounded-lg border border-border px-3 py-2"
              >
                <LessonText
                  text={lessonText}
                  workspaceRoot={overlay.workspaceRoot}
                  environmentId={session.environmentId}
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </PanelBody>
      <PanelFooter density={density}>
        <TwinRepBadge node={node} />
        {density === "notch" ? <div className="flex-1" /> : null}
        <SharedTooltipTrigger
          render={
            <Button
              size="sm"
              variant={presentation.hintEmphasis}
              disabled={!session.canRequestHint || session.requestingHint}
              onClick={() => {
                void session.requestHint();
                void desktopLearnOverlay.updateNotch({ tab: "hints", railTab: "hints" });
              }}
            />
          }
          label={<ShortcutTooltipLabel label={hintLabel} shortcut={learnShortcutLabel("hint")} />}
        >
          <LightbulbIcon />
          {hintLabel}
        </SharedTooltipTrigger>
        <CheckButton session={session} label={<T>Check My Work</T>} />
      </PanelFooter>
    </>
  );
}

function CheckCriterionItem({
  passed,
  label,
  detail,
}: {
  readonly passed: boolean;
  readonly label: ReactNode;
  readonly detail?: string | undefined;
}) {
  const gt = useGT();
  return (
    <li className="flex items-start gap-2 text-sm">
      {passed ? (
        <CheckCircle2Icon
          aria-label={gt("Passed")}
          className="mt-0.5 size-3.5 shrink-0 text-success"
        />
      ) : (
        <XCircleIcon
          aria-label={gt("Failed")}
          className="mt-0.5 size-3.5 shrink-0 text-destructive"
        />
      )}
      <span className="min-w-0">
        {label}
        {detail ? <span className="block text-xs text-muted-foreground">{detail}</span> : null}
      </span>
    </li>
  );
}

/** Rep 2 inside the check list: its task, its state, and the lines its own check printed. */
function TwinRepCheckItem({ twin }: { readonly twin: LearnTwinRepCheck }) {
  const gt = useGT();
  const failure = twin.state === "failed" ? twin.lastCheck : undefined;
  return (
    <li
      data-testid="learn-twin-rep-check"
      data-state={twin.state}
      className="flex flex-col gap-1.5 border-t border-border pt-1.5 text-sm"
    >
      <div className="flex items-start gap-2">
        {twin.state === "passed" ? (
          <CheckCircle2Icon
            aria-label={gt("Passed")}
            className="mt-0.5 size-3.5 shrink-0 text-success"
          />
        ) : twin.state === "failed" ? (
          <XCircleIcon
            aria-label={gt("Failed")}
            className="mt-0.5 size-3.5 shrink-0 text-destructive"
          />
        ) : (
          <CircleDotIcon
            aria-label={gt("Not passed yet")}
            className="mt-0.5 size-3.5 shrink-0 text-warning"
          />
        )}
        <span className="min-w-0">
          <span className="font-medium">
            <T>Rep 2 · Unassisted Twin-Rep</T>
          </span>
          <span className="block text-xs text-muted-foreground">{twin.prompt}</span>
          {twin.state === "pending" ? (
            <span className="block text-xs text-warning">
              <T>Not checked yet: the step is owned once Rep 2 passes too.</T>
            </span>
          ) : null}
          {failure && (failure.misconceptionTag || failure.feedback) ? (
            <span className="block text-xs text-destructive">
              {failure.feedback || failure.misconceptionTag}
            </span>
          ) : null}
        </span>
      </div>
      {twin.criteria.length > 0 ? (
        <ul className="flex flex-col gap-1 ps-5.5">
          {twin.criteria.map((criterion) => (
            <CheckCriterionItem
              key={criterion.label}
              passed={criterion.passed}
              label={criterion.label}
              detail={criterion.detail}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function CheckOutput({
  command,
  output,
  passed,
}: {
  readonly command: string;
  readonly output: string;
  readonly passed: boolean;
}) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 font-mono text-xs">
      <TerminalIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-muted-foreground">{command}</div>
        <pre
          className={cn(
            "whitespace-pre-wrap break-words",
            passed ? "text-success" : "text-destructive",
          )}
        >
          {output.trim().split("\n").slice(-3).join("\n")}
        </pre>
      </div>
    </div>
  );
}

export function LearnCheckPanel({
  session,
  density,
  verifierLabel,
}: {
  readonly session: LearnHandsOnSessionView;
  readonly density: LearnHandsOnDensity;
  readonly verifierLabel: string | null;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const nowMs = useLearnMinuteClock();
  const [capture, setCapture] = useState<DesktopLearnCaptureTargetResult | null>(null);
  const { node } = session;
  if (!node) return <EmptyNode session={session} />;
  const tally = tallyLearnCheck(node);
  const lastCheck = node.lastCheck;
  const criteria = learnCheckCriteria(node);
  const twin = learnTwinRepCheckCriteria(node);
  const passed = isLearnCheckPassing(node);
  const ownPassed = lastCheck?.passed === true;
  // Rep 1 passing with Rep 2 still to run is unfinished, not failed.
  const rep2Pending = ownPassed && twin?.state === "pending";
  const feedback =
    lastCheck?.feedback || (twin?.state === "failed" ? twin.lastCheck?.feedback : undefined);
  const showCapture = capture !== null || !isLearnShellCheck(node);
  const twinOutput =
    twin?.state === "failed" && node.twinRep?.checkSpec ? twin.lastCheck?.output : undefined;

  const snap = async () => setCapture(await desktopLearnOverlay.captureTargetContext());

  return (
    <>
      <PanelBody>
        {lastCheck && tally ? (
          <div
            data-testid="learn-check-summary"
            data-state={passed ? "passed" : rep2Pending ? "pending" : "failed"}
            className={cn(
              "flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium",
              passed
                ? "bg-success/16 text-success"
                : rep2Pending
                  ? "bg-warning/16 text-warning"
                  : "bg-destructive/16 text-destructive",
            )}
          >
            {passed ? (
              <CheckCircle2Icon aria-hidden="true" className="size-4 shrink-0" />
            ) : rep2Pending ? (
              <CircleDotIcon aria-hidden="true" className="size-4 shrink-0" />
            ) : (
              <XCircleIcon aria-hidden="true" className="size-4 shrink-0" />
            )}
            <span className="min-w-0 flex-1 truncate">
              {gt("{passed} / {total} criteria passed", {
                passed: tally.passed,
                total: tally.total,
              })}
              {feedback ? ` · ${feedback}` : ""}
            </span>
            <span className="shrink-0 text-xs font-normal text-muted-foreground">
              {gt("Last check · {time}", {
                time: formatRelativeTimeLabel(lastCheck.ranAt, nowMs, resolve),
              })}
              {verifierLabel ? ` · ${verifierLabel}` : ""}
            </span>
          </div>
        ) : (
          <div className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            <T>No check has run for this step yet.</T>
          </div>
        )}
        <div className="flex gap-3">
          {showCapture ? (
            <button
              type="button"
              aria-label={gt("Capture target window")}
              onClick={() => void snap()}
              className="relative flex h-24 w-32 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-lg border border-border bg-card text-muted-foreground transition-colors hover:bg-black/[0.035] hover:text-foreground dark:hover:bg-white/[0.08]"
            >
              {capture?.dataUrl ? (
                <img
                  src={capture.dataUrl}
                  alt={gt("Captured target window")}
                  className="size-full object-cover"
                />
              ) : (
                <CameraIcon aria-hidden="true" className="size-5" />
              )}
              {capture?.captured ? null : (
                <Badge variant="secondary" size="sm" className="absolute bottom-1.5 left-1.5">
                  <T>Not recorded</T>
                </Badge>
              )}
            </button>
          ) : null}
          <ul className="flex min-w-0 flex-1 flex-col gap-1.5 rounded-lg border border-border px-3 py-2">
            {criteria.length > 0 ? (
              criteria.map((criterion) => (
                <CheckCriterionItem
                  key={criterion.label}
                  passed={criterion.passed}
                  label={criterion.label}
                  detail={criterion.detail}
                />
              ))
            ) : lastCheck ? (
              <CheckCriterionItem
                passed={ownPassed}
                label={ownPassed ? <T>Check passed</T> : <T>Check failed</T>}
                detail={lastCheck.misconceptionTag || lastCheck.feedback}
              />
            ) : (
              <li className="text-xs text-muted-foreground">
                {capture?.error ?? <T>Criteria appear after the first check.</T>}
              </li>
            )}
            {twin ? <TwinRepCheckItem twin={twin} /> : null}
          </ul>
        </div>
        {lastCheck && lastCheck.output.trim() && node.checkSpec ? (
          <CheckOutput
            command={node.checkSpec.command}
            output={lastCheck.output}
            passed={ownPassed}
          />
        ) : null}
        {twinOutput?.trim() && node.twinRep?.checkSpec ? (
          <CheckOutput
            command={node.twinRep.checkSpec.command}
            output={twinOutput}
            passed={false}
          />
        ) : null}
      </PanelBody>
      <PanelFooter density={density}>
        <CheckButton
          session={session}
          icon={<RefreshCwIcon />}
          label={density === "rail" ? <T>Re-Run Check</T> : <T>Re-Check</T>}
          className={density === "notch" ? "order-last" : undefined}
        />
        <div className={cn("flex gap-2", density === "notch" ? "flex-1" : "*:flex-1")}>
          {showCapture ? null : (
            <Button
              size="sm"
              variant="ghost"
              aria-label={gt("Capture target window")}
              className="flex-none"
              onClick={() => void snap()}
            >
              <CameraIcon />
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void (density === "rail"
                ? desktopLearnOverlay.updateNotch({ railTab: "tutor" })
                : desktopLearnOverlay.setTutorMode("popup"))
            }
          >
            <MessageSquareIcon />
            {density === "rail" ? <T>Ask Tutor</T> : <T>Ask Tutor why</T>}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void desktopLearnOverlay.updateNotch({ tab: "hints", railTab: "hints" })}
          >
            <LightbulbIcon />
            {node.hintLevel === 0 ? <T>Open Hint 1</T> : <T>Open Hints</T>}
          </Button>
        </div>
      </PanelFooter>
    </>
  );
}

function rungLabel(kind: LearnHintRung["kind"], resolve: MessageResolver) {
  switch (kind) {
    case "nudge":
      return resolve(msg("Nudge"));
    case "concept":
      return resolve(msg("Concept", { $context: "hint rung that explains the idea" }));
    case "fragment":
      return resolve(msg("Fragment"));
    case "reveal":
      return resolve(msg("Reveal", { $context: "hint rung that shows the answer" }));
  }
}

function rungCost(level: LearnHintRung["level"], resolve: MessageResolver) {
  if (level <= 2) return resolve(msg("Free · no penalty"));
  return level === 3 ? resolve(msg("Pass counts as Assisted")) : resolve(msg("Logs mistake"));
}

function isUnlockedRung(rung: LearnHintRung): boolean {
  return rung.state === "revealed" || rung.state === "current";
}

/** The rung a learner steps back to, tied to the node and hint level it was picked on. */
interface ViewedRungSelection {
  readonly slug: string;
  readonly hintLevel: number;
  readonly level: LearnHintRung["level"];
}

export function LearnHintsPanel({
  session,
  density,
  appName,
}: {
  readonly session: LearnHandsOnSessionView;
  readonly density: LearnHandsOnDensity;
  readonly appName: string | null;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const [viewedSelection, setViewedSelection] = useState<ViewedRungSelection | null>(null);
  const { node } = session;
  if (!node) return <EmptyNode session={session} />;
  const rungs = buildLearnHintRungs(node);
  const unlockedRungs = rungs.filter(isUnlockedRung);
  const highestUnlocked = unlockedRungs.at(-1) ?? null;
  // A new rung or another module drops the pick, so the newest unlocked rung shows again.
  const viewed =
    viewedSelection !== null &&
    viewedSelection.slug === node.slug &&
    viewedSelection.hintLevel === node.hintLevel
      ? (unlockedRungs.find((rung) => rung.level === viewedSelection.level) ?? highestUnlocked)
      : highestUnlocked;
  const viewedIndex = viewed === null ? -1 : unlockedRungs.indexOf(viewed);
  const previousRung = viewedIndex > 0 ? (unlockedRungs[viewedIndex - 1] ?? null) : null;
  const nextRung = viewedIndex === -1 ? null : (unlockedRungs[viewedIndex + 1] ?? null);
  const viewRung = (rung: LearnHintRung) =>
    setViewedSelection({ slug: node.slug, hintLevel: node.hintLevel, level: rung.level });
  const next = rungs.find((rung) => rung.state === "next") ?? null;
  return (
    <>
      <PanelBody>
        <ol
          className={cn(
            "-mx-2.5 -my-1.5 grid gap-1",
            density === "notch" ? "grid-cols-4" : "grid-cols-2",
          )}
        >
          {rungs.map((rung) => {
            const step = (
              <>
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full border text-xs tabular-nums",
                    rung.state === "revealed" && "border-success bg-success/16 text-success",
                    rung.state === "current" && "border-warning text-warning",
                    (rung.state === "next" || rung.state === "locked") &&
                      "border-border text-muted-foreground",
                  )}
                >
                  {rung.state === "revealed" ? (
                    <CheckCircle2Icon className="size-3" />
                  ) : rung.state === "locked" || rung.state === "next" ? (
                    <LockIcon className="size-2.5" />
                  ) : (
                    rung.level
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium">
                    {gt("{level} {kind}", {
                      level: rung.level,
                      kind: rungLabel(rung.kind, resolve),
                    })}
                  </span>
                  <span className="block truncate text-2xs text-muted-foreground">
                    {rungCost(rung.level, resolve)}
                  </span>
                </span>
              </>
            );
            return isUnlockedRung(rung) ? (
              <li key={rung.level} className="flex min-w-0">
                <ThreadDetailsControl
                  multiline
                  tone={
                    unlockedRungs.length > 1 && viewed?.level === rung.level ? "primary" : "default"
                  }
                  aria-pressed={viewed?.level === rung.level}
                  className="min-w-0 flex-1 text-left"
                  onClick={() => viewRung(rung)}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2 text-foreground">
                    {step}
                  </span>
                </ThreadDetailsControl>
              </li>
            ) : (
              <li key={rung.level} className="flex min-w-0 items-center gap-2 px-2.5 py-1.5">
                {step}
              </li>
            );
          })}
        </ol>
        {viewed ? (
          <div className="flex flex-col gap-1.5 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-sm font-medium text-warning">
              <LightbulbIcon aria-hidden="true" className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">
                {gt("Rung {level} · {kind}", {
                  level: viewed.level,
                  kind: rungLabel(viewed.kind, resolve),
                })}
              </span>
              {unlockedRungs.length > 1 ? (
                <span className="-my-1 flex shrink-0 items-center gap-0.5">
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={previousRung === null}
                    onClick={() => {
                      if (previousRung) viewRung(previousRung);
                    }}
                  >
                    <ChevronLeftIcon aria-hidden="true" />
                    <span className="sr-only">
                      <T context="button, goes to the previous lesson">Previous</T>
                    </span>
                  </Button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    disabled={nextRung === null}
                    onClick={() => {
                      if (nextRung) viewRung(nextRung);
                    }}
                  >
                    <ChevronRightIcon aria-hidden="true" />
                    <span className="sr-only">
                      <T context="button, goes to the next lesson">Next</T>
                    </span>
                  </Button>
                </span>
              ) : null}
            </div>
            <p className="text-sm text-foreground">{viewed.text}</p>
            {viewed.level <= 2 ? (
              <Badge variant="success" className="self-start">
                <T>Twin-Rep intact · 0 penalty through Rung 2</T>
              </Badge>
            ) : (
              <Badge variant="warning" className="self-start">
                <T>Twin-Rep required to own this step</T>
              </Badge>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            <T>
              Hints are never revealed on their own. Unlock the first rung when you want a nudge.
            </T>
          </p>
        )}
        {next ? (
          <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
            <LockIcon aria-hidden="true" className="size-3" />
            <span className="min-w-0 flex-1 truncate">
              {gt("Rung {level} · {kind}", {
                level: next.level,
                kind: rungLabel(next.kind, resolve),
              })}
            </span>
            {next.marksAssisted ? (
              <span className="shrink-0 text-warning">
                <T>marks step Assisted</T>
              </span>
            ) : null}
          </div>
        ) : null}
      </PanelBody>
      <PanelFooter density={density}>
        <Button size="sm" variant="ghost" onClick={() => void session.refresh()}>
          <CameraIcon />
          {appName ? (
            <T>
              Refresh from <Var>{appName}</Var>
            </T>
          ) : (
            <T>Refresh</T>
          )}
        </Button>
        {density === "notch" ? <div className="flex-1" /> : null}
        {next?.marksAssisted ? (
          <span className="text-xs text-muted-foreground">
            <T>Triggers Twin-Rep</T>
          </span>
        ) : null}
        {next ? (
          <Button
            size="sm"
            variant="warning-outline"
            disabled={!session.canRequestHint || session.requestingHint}
            onClick={() => void session.requestHint()}
          >
            <LockIcon />
            {gt("Unlock Rung {level}", { level: next.level })}
          </Button>
        ) : null}
      </PanelFooter>
    </>
  );
}

const FOCUS_MODES: ReadonlyArray<LearnFocusMode> = ["focus", "short", "long"];

function focusModeLabel(mode: LearnFocusMode, resolve: MessageResolver) {
  const minutes = LEARN_FOCUS_DURATION_SEC[mode] / 60;
  switch (mode) {
    case "focus":
      return resolve(msg("Focus {minutes}m", { minutes }));
    case "short":
      return resolve(msg("Short {minutes}m", { minutes }));
    case "long":
      return resolve(msg("Long {minutes}m", { minutes }));
  }
}

export function LearnFocusClockLabel({ timer }: { readonly timer: DesktopLearnFocusTimerState }) {
  const nowMs = useLearnSecondClock(timer.running);
  return <>{formatLearnFocusClock(learnFocusRemainingSec(timer, nowMs))}</>;
}

export function LearnFocusPanel({
  overlay,
  node,
  density,
}: {
  readonly overlay: DesktopLearnOverlayState;
  readonly node: LearnNodeDocument | null;
  readonly density: LearnHandsOnDensity;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const timer = overlay.focusTimer;
  const nowMs = useLearnSecondClock(timer.running);
  const remaining = learnFocusRemainingSec(timer, nowMs);
  const filledSessionDots =
    timer.sessionsCompleted === 0 ? 0 : ((timer.sessionsCompleted - 1) % 4) + 1;
  const stage = node ? learnTwinRepStage(node) : null;
  const progress = node ? learnStepProgress(node) : null;
  const untilLabel =
    timer.running && nowMs > 0
      ? formatShortTimestamp(
          new Date(learnFocusEndsAtMs(timer, nowMs)).toISOString(),
          timestampFormat,
        )
      : null;
  return (
    <>
      <PanelBody>
        <div
          className={cn(
            "flex gap-5",
            density === "rail" ? "flex-col items-center" : "items-center",
          )}
        >
          <LearnFocusRing progress={learnFocusProgress(timer, nowMs)} size={112}>
            <span className="text-2xl font-semibold tabular-nums">
              {formatLearnFocusClock(remaining)}
            </span>
            {untilLabel ? (
              <span className="text-2xs text-muted-foreground">
                {gt("until {time}", { time: untilLabel })}
              </span>
            ) : null}
          </LearnFocusRing>
          <div className="flex min-w-0 flex-col gap-2.5">
            <ToggleGroup
              aria-label={gt("Focus timer mode")}
              value={[timer.mode]}
              onValueChange={(values) => {
                const mode = FOCUS_MODES.find((candidate) => candidate === values[0]);
                if (mode) void desktopLearnOverlay.updateFocusTimer({ action: "set-mode", mode });
              }}
            >
              {FOCUS_MODES.map((mode) => (
                <ToggleGroupItem key={mode} value={mode}>
                  {focusModeLabel(mode, resolve)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant={timer.running ? "warning-outline" : "default"}
                onClick={() =>
                  void desktopLearnOverlay.updateFocusTimer({
                    action: timer.running ? "pause" : "start",
                  })
                }
              >
                {timer.running ? <PauseIcon /> : <PlayIcon />}
                {timer.running ? <T>Pause</T> : <T>Start</T>}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void desktopLearnOverlay.updateFocusTimer({ action: "reset" })}
              >
                <RotateCcwIcon />
                <T>Reset</T>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void desktopLearnOverlay.updateFocusTimer({ action: "skip" })}
              >
                <SkipForwardIcon />
                <T>Skip</T>
              </Button>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {[0, 1, 2, 3].map((index) => (
                <span
                  key={index}
                  aria-hidden="true"
                  className={cn(
                    "size-2 rounded-full",
                    index < filledSessionDots ? "bg-warning" : "border border-border",
                  )}
                />
              ))}
              <span>
                {gt(
                  "{count, plural, one {{count} focus session today} other {{count} focus sessions today}}",
                  {
                    count: timer.sessionsCompleted,
                  },
                )}
              </span>
            </div>
          </div>
        </div>
        {node && stage ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5">
            <div className="text-sm font-medium">
              <T>
                <Var>{node.title}</Var> · Twin-Rep gate
              </T>
            </div>
            <ol className="flex flex-wrap items-center gap-1.5 text-xs">
              <TwinRepStep state={stage === "rep-1" ? "current" : "done"}>
                <T>Rep 1 · Assisted</T>
              </TwinRepStep>
              <ChevronRightIcon aria-hidden="true" className="size-3 text-muted-foreground" />
              <TwinRepStep
                state={stage === "rep-2" ? "current" : stage === "owned" ? "done" : "todo"}
              >
                <T>Rep 2 · Unassisted</T>
              </TwinRepStep>
              <ChevronRightIcon aria-hidden="true" className="size-3 text-muted-foreground" />
              <TwinRepStep state={stage === "owned" ? "done" : "todo"}>
                <T>Owned</T>
              </TwinRepStep>
            </ol>
          </div>
        ) : null}
      </PanelBody>
      <PanelFooter density={density}>
        <label className="flex items-center gap-2 text-sm">
          <Switch
            checked={timer.quietFocus}
            onCheckedChange={(quietFocus) =>
              void desktopLearnOverlay.updateFocusTimer({ action: "set-quiet", quietFocus })
            }
          />
          <T>Quiet Focus · mute notch toasts</T>
        </label>
        {density === "notch" && progress && progress.total > 0 ? (
          <span className="ml-auto text-xs text-muted-foreground tabular-nums">
            {gt("Step {current}/{total}", { current: progress.current, total: progress.total })}
          </span>
        ) : null}
      </PanelFooter>
    </>
  );
}

function TwinRepStep({
  state,
  children,
}: {
  readonly state: "done" | "current" | "todo";
  readonly children: ReactNode;
}) {
  return (
    <li
      className={cn(
        "flex items-center gap-1 rounded-md border px-2 py-1",
        state === "done" && "border-success/40 text-success",
        state === "current" && "border-warning/40 text-warning",
        state === "todo" && "border-border text-muted-foreground",
      )}
    >
      {state === "done" ? (
        <CheckCircle2Icon aria-hidden="true" className="size-3" />
      ) : state === "current" ? (
        <CircleDotIcon aria-hidden="true" className="size-3" />
      ) : (
        <CircleIcon aria-hidden="true" className="size-3" />
      )}
      {children}
    </li>
  );
}
