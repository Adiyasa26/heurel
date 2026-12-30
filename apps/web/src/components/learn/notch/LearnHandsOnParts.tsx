import { useLearnCourseMaterials } from "../useLearnCourseMaterials";
import { LearnMaterialDialogs } from "../LearnCourseMaterials";
import { LearnSources } from "../LearnSourceLink";
import { useAtomValue } from "@effect/atom-react";
import { minuteTick, secondTick } from "@heurel/client-runtime/clock";
import { thrownErrorMessage } from "@heurel/client-runtime/errors";
import { squashAtomCommandFailure } from "@heurel/client-runtime/state/runtime";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { type DesktopLearnOverlayState, showsLearnObservationChrome } from "@heurel/contracts/ipc";
import type {
  LearnNodeDocument,
  LearnStepItem,
  LearnTreeNodeSummary,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { isLearnCheckTimedOut } from "@heurel/shared/learnTree";
import { msg, part, plural, T, useGT, useMessages, Var } from "gt-react";
import {
  AppWindowIcon,
  ArrowUpRightIcon,
  BookOpenIcon,
  CameraIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleDotIcon,
  CircleHelpIcon,
  CircleIcon,
  FileCodeIcon,
  KeyboardIcon,
  LifeBuoyIcon,
  LightbulbIcon,
  ListChecksIcon,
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
import {
  lazy,
  type ReactNode,
  Suspense,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

import { ThreadDetailsControl } from "~/components/chat/ThreadDetailsControl";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_LABEL_CLASS,
  THREAD_DETAILS_PANEL_LOCKED_ROW_CLASS,
} from "~/components/chat/threadDetailsPanelStyles";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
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
import { type MessageResolver } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { serverEnvironment } from "~/state/server";
import { formatRelativeTimeLabel } from "@heurel/client-runtime/relative-time";
import { formatShortTimestamp } from "~/timestampFormat";
import type { LearnCallResult } from "~/rpc/learn";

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
  ungradedCheck,
  latestLearnCheck,
  latestMainCheck,
  isFigmaSvgExportExercise,
  isLearnNativeAppExercise,
  joinLearnWorkspacePath,
  type LearnHintRung,
  learnCheckCriteria,
  learnNativeAppName,
  learnStepCue,
  learnStepInPlay,
  learnStepProgress,
  learnStepShortcut,
  learnTargetLockInputFromWindow,
  type LearnTwinRepCheck,
  learnTwinRepCheckCriteria,
  learnTwinRepStage,
  tallyLearnCheck,
} from "../learnHandsOn.logic";
import { LearnFailureHelp } from "../LearnFailureHelp";
import { LearnFileCheckControl } from "../LearnFileCheckControl";
import type { LearnQuickHelpControl } from "../learnQuickHelpStore";
import { useLearnShortcutLabel } from "../learnShortcuts";
import { LearnTargetWindowMenu, TargetAppIcon } from "../LearnTargetWindowMenu";
import { LearnUngradedLabel } from "../LearnUngradedLabel";

// The lesson's Markdown renders only once a learner opens it, so the notch window starts light.
const LessonMarkdown = lazy(() =>
  import("../LearnMarkdown").then((module) => ({ default: module.LearnMarkdown })),
);

/** What every hands-on surface reads and does; `useLearnHandsOnSession` supplies it. */
export interface LearnHandsOnSessionView {
  readonly environmentId: EnvironmentId | null;
  readonly tree: LearnTreeSnapshot | null;
  readonly node: LearnNodeDocument | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly checking: boolean;
  readonly requestingHint: boolean;
  readonly startingTwinRep: boolean;
  readonly canRunCheck: boolean;
  readonly canRequestHint: boolean;
  readonly canStartTwinRep: boolean;
  readonly refresh: () => Promise<void>;
  readonly runCheck: () => Promise<void>;
  /** Grades an uploaded copy of a file-check node's file; absent where uploads are not wired. */
  readonly runUploadedFileCheck?: (
    attachmentId: string,
  ) => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly requestHint: () => Promise<void>;
  /** Hides the help offered after repeated failures; absent without permission to save. */
  readonly dismissFailureHelp?: (() => Promise<void>) | undefined;
  readonly startTwinRep: () => Promise<void>;
  /** The step's Quick Help; absent where a surface does not offer it. */
  readonly quickHelp?: LearnQuickHelpControl | undefined;
}

/** The amber "Quick Help" pill and its way back, shown while direct help is on for the step. */
export function LearnQuickHelpPill({
  quickHelp,
}: {
  readonly quickHelp: LearnQuickHelpControl | undefined;
}) {
  const gt = useGT();
  if (quickHelp?.active !== true) return null;
  return (
    <span className="flex shrink-0 items-center gap-1" data-testid="learn-quick-help-pill">
      <Badge size="sm" variant="warning">
        <LifeBuoyIcon />
        <T>Quick Help</T>
      </Badge>
      <SharedTooltipTrigger
        label={gt`The tutor answers directly; this step counts as Assisted, and a solo lap earns Mastery.`}
        render={
          <Button size="xs" variant="ghost" onClick={quickHelp.stop}>
            <T>Back to Mastery</T>
          </Button>
        }
      />
    </span>
  );
}

export type LearnHandsOnDensity = "notch" | "companion";

const neverSubscribe = () => () => {};
const frozenClock = () => 0;
const frozenMinute = () => null;

/** Wall-clock ms, advancing once a second only while `live`, so an idle timer never repaints. */
export function useLearnSecondClock(live: boolean): number {
  return useSyncExternalStore(
    live ? secondTick.subscribe : neverSubscribe,
    live ? secondTick.getSnapshot : frozenClock,
    live ? secondTick.getSnapshot : frozenClock,
  );
}

/**
 * Wall-clock ms at the start of the current minute, for "5 minutes ago" labels, advancing only
 * while `live`.
 */
function useLearnMinuteClock(live: boolean): number {
  const minute = useSyncExternalStore(
    live ? minuteTick.subscribe : neverSubscribe,
    live ? minuteTick.getSnapshot : frozenMinute,
    live ? minuteTick.getSnapshot : frozenMinute,
  );
  return minute === null ? 0 : Date.parse(`${minute}:00.000Z`);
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

/**
 * Offers the open windows to attach while the session follows none (a concept course, or after
 * Detach), so a session never shows observation chrome until the learner picks a window.
 */
function LearnAttachWindowButton({
  onMenuOpenChange,
  displayMode,
}: {
  readonly onMenuOpenChange?: ((open: boolean) => void) | undefined;
  readonly displayMode: LearnSwitcherDisplayMode;
}) {
  const gt = useGT();
  const label = gt`Attach a window…`;
  return (
    <LearnTargetWindowMenu
      align="end"
      trigger={
        displayMode === "panel" ? (
          <ThreadDetailsControl
            part="select"
            aria-label={label}
            className="min-w-0 max-w-full active:scale-100"
          />
        ) : (
          <Button size="xs" variant="ghost" aria-label={label} />
        )
      }
      selected={null}
      onPick={(window) =>
        void desktopLearnOverlay.setTargetLock(learnTargetLockInputFromWindow(window))
      }
      reset={null}
      {...(onMenuOpenChange ? { onOpenChange: onMenuOpenChange } : {})}
    >
      <AppWindowIcon
        aria-hidden="true"
        className={displayMode === "panel" ? THREAD_DETAILS_PANEL_ICON_CLASS : undefined}
      />
      <span
        className={cn(
          "min-w-0 truncate",
          displayMode === "panel" ? THREAD_DETAILS_PANEL_LABEL_CLASS : "max-w-28",
        )}
      >
        {label}
      </span>
    </LearnTargetWindowMenu>
  );
}

/** The window the session follows; picking another re-locks to it, and Detach lets it go. */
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
  if (lock === null || !showsLearnObservationChrome({ targetLock: lock })) {
    return (
      <LearnAttachWindowButton onMenuOpenChange={onMenuOpenChange} displayMode={displayMode} />
    );
  }
  return (
    <LearnTargetWindowMenu
      align="end"
      trigger={
        panel ? (
          <ThreadDetailsControl
            part="select"
            aria-label={gt`Change target app`}
            className="min-w-0 max-w-full active:scale-100"
          />
        ) : (
          <Button size="xs" variant="outline" aria-label={gt`Change target app`} />
        )
      }
      selected={lock}
      onPick={(window) =>
        void desktopLearnOverlay.setTargetLock(learnTargetLockInputFromWindow(window))
      }
      reset={{
        label: <T>Detach window</T>,
        onSelect: () => void desktopLearnOverlay.setTargetLock(null),
      }}
      {...(onMenuOpenChange ? { onOpenChange: onMenuOpenChange } : {})}
    >
      {panel ? (
        <>
          {lock.iconDataUrl ? (
            <TargetAppIcon
              iconDataUrl={lock.iconDataUrl}
              className={THREAD_DETAILS_PANEL_ICON_CLASS}
            />
          ) : (
            <LockIcon
              aria-hidden="true"
              className={cn(
                THREAD_DETAILS_PANEL_ICON_CLASS,
                lock.connected ? "text-success" : "text-warning",
              )}
            />
          )}
          <span className={cn("min-w-0 truncate", THREAD_DETAILS_PANEL_LABEL_CLASS)}>
            {lock.appName}
          </span>
          {suffix}
        </>
      ) : (
        <>
          <span
            aria-hidden="true"
            className={cn("size-1.5 rounded-full", lock.connected ? "bg-success" : "bg-warning")}
          />
          <span className="max-w-28 truncate">{lock.appName}</span>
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
  const ariaLabel = gt`Module: ${{ module: active.title }}`;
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
          "max-h-[min(16rem,calc(var(--available-height,16rem)-0.5rem))] max-w-[calc(100vw-2rem)]",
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
                  gt`Locked`
                ) : node.status === "owned" ? (
                  gt`Mastered`
                ) : null}
              </span>
            ) : node.slug === activeSlug ? (
              <CircleDotIcon aria-label={gt`Current module`} className="size-3.5" />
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
          ? "items-center border-t border-border px-3.5 py-2.5"
          : "flex-col px-3 pt-2 pb-3",
      )}
    >
      {children}
    </div>
  );
}

function PanelBody({
  density,
  children,
}: {
  readonly density: LearnHandsOnDensity;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-y-auto",
        density === "notch" ? "gap-2 px-3.5 py-2.5" : "gap-3 px-4 py-3",
      )}
    >
      {children}
    </div>
  );
}

/** A pending Twin-Rep's task: the step can pass while this second, unassisted rep still waits. */
export function LearnTwinRepPrompt({
  node,
  session,
  compact = false,
}: {
  readonly node: Pick<LearnNodeDocument, "twinRep">;
  readonly compact?: boolean;
  readonly session: Pick<
    LearnHandsOnSessionView,
    "canStartTwinRep" | "startingTwinRep" | "startTwinRep"
  >;
}) {
  if (node.twinRep?.status !== "pending") return null;
  const title = <T>Solo lap for mastery · about 30 seconds</T>;
  const Status = compact ? "span" : "p";
  const action =
    node.twinRep.startedAt !== undefined ? (
      <Status className={cn("font-medium", compact && "max-w-1/2 shrink-0")}>
        <T>Solo lap running · redo it from memory, then Check</T>
      </Status>
    ) : node.twinRep.assistedPassAt !== undefined ? (
      <Button
        className={compact ? "shrink-0" : "self-start"}
        disabled={!session.canStartTwinRep || session.startingTwinRep}
        size="xs"
        variant="outline"
        onClick={() => void session.startTwinRep()}
      >
        <RepeatIcon />
        <T>Start solo lap</T>
      </Button>
    ) : null;
  if (compact) {
    return (
      <div
        role="alert"
        data-testid="learn-twin-rep-prompt"
        className="flex items-center gap-2.5 rounded-lg border border-warning/32 bg-warning-surface px-2.5 py-1.5 text-xs text-warning-foreground"
      >
        <RefreshCwIcon aria-hidden="true" className="size-3.5 shrink-0 text-warning" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{title}</span>
          <SharedTooltipTrigger
            label={node.twinRep.prompt}
            render={<span className="truncate text-warning-foreground/85" />}
          >
            {node.twinRep.prompt}
          </SharedTooltipTrigger>
        </div>
        {action}
      </div>
    );
  }
  return (
    <Alert variant="warning" data-testid="learn-twin-rep-prompt">
      <RepeatIcon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <p>{node.twinRep.prompt}</p>
        {action}
      </AlertDescription>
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
          <T>Mastered</T>
        </span>
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" size="lg" className="min-w-0 shrink">
      <CircleDotIcon />
      <span className="truncate">
        {stage === "rep-2" ? <T>Assisted · solo lap to master</T> : <T>First attempt</T>}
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
  onCheck,
}: {
  readonly session: LearnHandsOnSessionView;
  readonly label: ReactNode;
  readonly icon?: ReactNode;
  readonly className?: string | undefined;
  /** Runs instead of the plain check, for a button that also changes tab. */
  readonly onCheck?: (() => void) | undefined;
}) {
  const checkShortcut = useLearnShortcutLabel("check");
  return (
    <SharedTooltipTrigger
      render={
        <Button
          size="sm"
          className={className}
          disabled={!session.canRunCheck || session.checking}
          onClick={onCheck ?? (() => void session.runCheck())}
        />
      }
      label={
        checkShortcut ? <ShortcutTooltipLabel label={label} shortcut={checkShortcut} /> : label
      }
    >
      {icon}
      {label}
    </SharedTooltipTrigger>
  );
}

/** A failed check, hint, or reload, shown over the module it was for. */
function SessionErrorAlert({ session }: { readonly session: LearnHandsOnSessionView }) {
  if (session.error === null) return null;
  return (
    <Alert variant="error" data-testid="learn-session-error">
      <XCircleIcon />
      <AlertDescription>{session.error}</AlertDescription>
    </Alert>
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
  glossary,
  workspaceRoot,
  environmentId,
}: {
  readonly text: string;
  readonly glossary: LearnNodeDocument["glossary"];
  readonly workspaceRoot: string | null;
  readonly environmentId: EnvironmentId | null;
}) {
  return (
    <Suspense fallback={<Spinner size="xs" />}>
      <LessonMarkdown
        glossary={glossary}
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
  const m = useMessages();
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
      native ? { editorOverride: "file-manager" } : undefined,
    );
    if (result._tag === "Success") return;
    setError(
      thrownErrorMessage(squashAtomCommandFailure(result), m) ??
        gt`Couldn't open the exercise file.`,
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

/** One click to the exercise file, shared by the notch, the rail, and the lesson's Hands-On card. */
export function LearnOpenExerciseButton({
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

  if (isFigmaSvgExportExercise(targetApp, exercisePath)) {
    const destination = `${workspaceRoot.replace(/[\\/]$/, "")}/${exercisePath}`;
    return (
      <p className="break-all text-xs text-muted-foreground">
        <T>
          In Figma, select your frame and export it as SVG. Save it to{" "}
          <code>
            <Var>{destination}</Var>
          </code>{" "}
          before checking.
        </T>
      </p>
    );
  }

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

/** The latest check at a glance in the Step tab; it opens the Check tab. */
function StepCheckStatus({ node }: { readonly node: LearnNodeDocument }) {
  const gt = useGT();
  const lastCheck = latestMainCheck(node);
  if (!lastCheck) return null;
  const tally = tallyLearnCheck(node);
  const passed = isLearnCheckPassing(node);
  const pending = ungradedCheck(node);
  if (pending)
    return (
      <Badge variant="warning">
        <LearnUngradedLabel status={pending} />
      </Badge>
    );
  const label = passed ? gt`Check passed` : gt`Check failed`;
  return (
    <Button
      size="xs"
      variant={passed ? "outline" : "destructive-outline"}
      data-testid="learn-step-check-status"
      data-state={passed ? "passed" : "failed"}
      className="self-start"
      aria-label={gt`${{ status: label }}, open the Check tab`}
      onClick={() => void desktopLearnOverlay.updateNotch({ tab: "check" })}
    >
      {passed ? <CheckCircle2Icon className="text-success" /> : <XCircleIcon />}
      <span>{label}</span>
      {tally ? <span className="tabular-nums">{`${tally.passed}/${tally.total}`}</span> : null}
      <ChevronRightIcon />
    </Button>
  );
}

interface StepScratch {
  /** The module the scratch state belongs to; another module starts fresh. */
  readonly slug: string | null;
  /** Null keeps the depth's default of which step shows its detail. */
  readonly focusedStepId: string | null;
  readonly focusTouched: boolean;
  readonly checkedStepIds: ReadonlyArray<string>;
}

const EMPTY_STEP_SCRATCH: Omit<StepScratch, "slug"> = {
  focusedStepId: null,
  focusTouched: false,
  checkedStepIds: [],
};

/** What the step panel shows; its owner keeps it so a tab switch or collapse never drops it. */
export interface LearnStepPanelState {
  readonly scratch: StepScratch;
  readonly sheetOpen: boolean;
  readonly lessonOpen: boolean;
  /** The Quick reference pinned the notch open, so leaving the panel must unpin it. */
  readonly pinnedForReading: boolean;
}

const INITIAL_STEP_PANEL_STATE: LearnStepPanelState = {
  scratch: { slug: null, ...EMPTY_STEP_SCRATCH },
  sheetOpen: false,
  lessonOpen: false,
  pinnedForReading: false,
};

/** A step-less module's task, and the Quick reference left beside it when the sheet adds more. */
function learnStepTexts(node: LearnNodeDocument, density: LearnHandsOnDensity) {
  const material = node.zoomContent.material.trim();
  const sheet = node.zoomContent.sheet.trim();
  // Courses without steps, such as generated ones, still show the task instead of a blank panel;
  // the notch is too short for the whole material, so it shows only the sheet there.
  const taskText =
    (node.steps ?? []).length > 0 ? "" : density === "notch" ? sheet : sheet || material;
  return { material, taskText, quickReference: sheet === taskText ? "" : sheet };
}

/**
 * Keeps step ticks and open sections while the step panel is unmounted by a tab switch, and
 * releases the notch pin the Quick reference took once the panel is no longer shown. Only the
 * notch pins for reading and closes the sheet on leaving; the rail keeps it across tabs.
 */
export function useLearnStepPanelState({
  shown,
  density,
  notchPinned,
  node,
}: {
  readonly shown: boolean;
  readonly density: LearnHandsOnDensity;
  readonly notchPinned: boolean;
  readonly node: LearnNodeDocument | null;
}) {
  const [state, setState] = useState(INITIAL_STEP_PANEL_STATE);
  const [lastNotchPinned, setLastNotchPinned] = useState(notchPinned);
  // An unpin, by the learner or by the release below, leaves nothing for leaving Step to undo.
  const unpinned = lastNotchPinned && !notchPinned;
  if (lastNotchPinned !== notchPinned) setLastNotchPinned(notchPinned);
  const lostQuickReference = node !== null && learnStepTexts(node, density).quickReference === "";
  const closeSheet = state.sheetOpen && ((density === "notch" && !shown) || lostQuickReference);
  const dropPin = state.pinnedForReading && (unpinned || (!shown && !notchPinned));
  if (closeSheet || dropPin) {
    setState({
      ...state,
      sheetOpen: state.sheetOpen && !closeSheet,
      pinnedForReading: state.pinnedForReading && !dropPin,
    });
  }
  const releasePin =
    state.pinnedForReading && notchPinned && (!shown || !state.sheetOpen || lostQuickReference);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- unpins the desktop notch the Quick reference pinned once the step panel is left
  useEffect(() => {
    if (releasePin) void desktopLearnOverlay.updateNotch({ pinned: false });
  }, [releasePin]);
  return [state, setState] as const;
}

/** One-tap help for the step in play: show its shortcut, or open why the last check failed. */
function LearnRescueChips({
  node,
  step,
}: {
  readonly node: LearnNodeDocument;
  readonly step: LearnStepItem | null;
}) {
  const [shortcutFor, setShortcutFor] = useState<string | null>(null);
  if (step === null) return null;
  const shortcut =
    typeof navigator === "undefined" ? null : learnStepShortcut(step, navigator.platform);
  const keys = shortcut ?? step.command ?? null;
  const failed = !ungradedCheck(node) && latestMainCheck(node)?.passed === false;
  if (keys === null && !failed) return null;

  return (
    <div data-testid="learn-rescue-chips" className="flex min-w-0 flex-wrap items-center gap-1">
      {keys !== null ? (
        <Button
          size="xs"
          variant="outline"
          aria-expanded={shortcutFor === step.id}
          onClick={() => setShortcutFor(shortcutFor === step.id ? null : step.id)}
        >
          <KeyboardIcon />
          <T>Show shortcut</T>
        </Button>
      ) : null}
      {failed ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() => void desktopLearnOverlay.updateNotch({ tab: "check" })}
        >
          <CircleHelpIcon />
          <T>Why did this fail?</T>
        </Button>
      ) : null}
      {keys !== null && shortcutFor === step.id ? (
        <span data-testid="learn-step-shortcut" className="flex items-center gap-1 text-xs">
          <Kbd>{keys}</Kbd>
        </span>
      ) : null}
    </div>
  );
}

export function LearnStepPanel({
  session,
  density,
  overlay,
  state,
  onStateChange,
  onOpenFullLesson,
}: {
  readonly session: LearnHandsOnSessionView;
  readonly density: LearnHandsOnDensity;
  readonly overlay: Pick<DesktopLearnOverlayState, "workspaceRoot" | "notchPinned">;
  readonly state: LearnStepPanelState;
  readonly onStateChange: (next: LearnStepPanelState) => void;
  /** The notch keeps long reading in the main window; this takes the learner there. */
  readonly onOpenFullLesson?: (() => void) | undefined;
}) {
  const gt = useGT();
  const hintShortcut = useLearnShortcutLabel("hint");
  const parent = use(LearnSources);
  const shared =
    parent &&
    parent.environmentId === session.environmentId &&
    parent.courseUid === session.tree?.courseUid
      ? parent
      : null;
  const materials = useLearnCourseMaterials(session.environmentId, shared ? null : session.tree);
  const { sheetOpen, lessonOpen, pinnedForReading } = state;
  const { node } = session;
  if (!node) return <EmptyNode session={session} />;
  const scratch =
    state.scratch.slug === node.slug ? state.scratch : { slug: node.slug, ...EMPTY_STEP_SCRATCH };
  const stepInPlay = learnStepInPlay(node, scratch);
  const setScratch = (next: StepScratch) => onStateChange({ ...state, scratch: next });
  const steps = node.steps ?? [];
  const progress = learnStepProgress(node);
  const cue = learnStepCue(node);
  const presentation = resolveLearnDepthPresentation(session.tree?.depth);
  const firstUnticked = steps.findIndex(
    (step) => !step.done && !scratch.checkedStepIds.includes(step.id),
  );
  const activeIndex = firstUnticked === -1 ? progress.current - 1 : firstUnticked;
  const notch = density === "notch";
  const headlineInSteps = notch && steps.some((step) => step.title.trim() === cue.headline.trim());
  const { material, taskText, quickReference } = learnStepTexts(node, density);
  const lessonText = notch || material === taskText ? "" : material;
  const hintLabel = presentation.hintAsksFirst ? (
    <T>Need a hint?</T>
  ) : node.hintLevel > 0 ? (
    <T>Next hint</T>
  ) : (
    <T>Show a hint</T>
  );

  const toggleStepFocus = (stepId: string, shown: boolean) =>
    setScratch({ ...scratch, focusedStepId: shown ? null : stepId, focusTouched: true });

  const toggleStepChecked = (stepId: string, checked: boolean) => {
    const checkedStepIds = checked
      ? [...scratch.checkedStepIds, stepId]
      : scratch.checkedStepIds.filter((id) => id !== stepId);
    // Ticking the step in focus hands focus to the next open one, so help follows the learner.
    const focusedStepId =
      checked && scratch.focusedStepId === stepId
        ? (steps.find((step) => !step.done && !checkedStepIds.includes(step.id))?.id ?? null)
        : scratch.focusedStepId;
    setScratch({ ...scratch, checkedStepIds, focusedStepId });
  };

  // Reading holds the notch open; the pointer drifting off it would otherwise close the text.
  const toggleSheet = () => {
    const next = !sheetOpen;
    let pinned = pinnedForReading;
    if (notch && next && !overlay.notchPinned) {
      pinned = true;
      void desktopLearnOverlay.updateNotch({ pinned: true, expanded: true });
    } else if (notch && !next && pinnedForReading) {
      pinned = false;
      if (overlay.notchPinned) void desktopLearnOverlay.updateNotch({ pinned: false });
    }
    onStateChange({ ...state, sheetOpen: next, pinnedForReading: pinned });
  };

  const checkMyWork = () => {
    void session.runCheck();
    void desktopLearnOverlay.updateNotch({ tab: "check" });
  };

  return (
    <LearnSources value={shared ?? materials}>
      <LearnMaterialDialogs state={materials} />
      <PanelBody density={density}>
        <SessionErrorAlert session={session} />
        {density === "companion" || progress.total > 0 ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {density === "companion" ? (
              <span className="min-w-0 truncate">{node.title}</span>
            ) : null}
            <LearnStepDots node={node} />
            {progress.total > 0 ? (
              <span className="shrink-0 tabular-nums">
                <T>
                  Step <Var>{activeIndex + 1}</Var> of <Var>{progress.total}</Var>
                </T>
              </span>
            ) : null}
          </div>
        ) : null}
        <LearnTwinRepPrompt node={node} session={session} compact={notch} />
        <StepCheckStatus node={node} />
        {headlineInSteps ? null : (
          <p className="text-sm font-semibold text-foreground">{cue.headline}</p>
        )}
        {steps.length > 0 ? (
          <ol data-testid="learn-step-list" className="flex flex-col gap-0.5">
            {steps.map((step, index) => {
              const detailShown =
                step.detail !== undefined &&
                (scratch.focusTouched
                  ? scratch.focusedStepId === step.id
                  : showLearnStepDetail(presentation.stepDetail, index, activeIndex));
              const scratchChecked = scratch.checkedStepIds.includes(step.id);
              const crossed = step.done || scratchChecked;
              return (
                <li
                  key={step.id}
                  aria-current={index === activeIndex ? "step" : undefined}
                  data-testid="learn-step-item"
                  data-focused={detailShown || undefined}
                  className="group/step flex items-start gap-1 rounded-md data-focused:bg-muted/60"
                >
                  <button
                    type="button"
                    aria-expanded={step.detail === undefined ? undefined : detailShown}
                    onClick={() => toggleStepFocus(step.id, detailShown)}
                    className="flex min-w-0 flex-1 cursor-pointer items-start gap-2.5 rounded-md px-1.5 py-1 text-left text-sm outline-none hover:bg-control-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  >
                    <span
                      className={cn(
                        "flex size-5 shrink-0 items-center justify-center rounded-sm text-xs tabular-nums",
                        step.done ? "bg-success/16 text-success" : "bg-muted text-muted-foreground",
                      )}
                    >
                      {step.done ? <CheckCircle2Icon className="size-3" /> : index + 1}
                    </span>
                    <span
                      className={cn(
                        "min-w-0",
                        crossed && "text-muted-foreground line-through",
                        notch &&
                          index === activeIndex &&
                          !crossed &&
                          "font-semibold text-foreground",
                      )}
                    >
                      {step.title}
                      {detailShown ? (
                        <span className="block text-xs font-normal text-muted-foreground no-underline">
                          {step.detail}
                        </span>
                      ) : null}
                    </span>
                  </button>
                  <span className="flex h-7 shrink-0 items-center pe-1.5">
                    <Checkbox
                      aria-label={gt`Mark step ${{ number: index + 1 }} done for now`}
                      checked={crossed}
                      disabled={step.done}
                      onCheckedChange={(checked) => toggleStepChecked(step.id, checked === true)}
                    />
                  </span>
                </li>
              );
            })}
          </ol>
        ) : null}
        <LearnRescueChips node={node} step={stepInPlay} />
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
              glossary={node.glossary}
              workspaceRoot={overlay.workspaceRoot}
              environmentId={session.environmentId}
            />
          </div>
        ) : null}
        {node.exercisePath && overlay.workspaceRoot ? (
          <LearnOpenExerciseButton
            environmentId={session.environmentId}
            workspaceRoot={overlay.workspaceRoot}
            exercisePath={node.exercisePath}
            targetApp={node.targetApp ?? session.tree?.targetApp}
          />
        ) : null}
        {quickReference || lessonText || (notch && onOpenFullLesson && material) ? (
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            {quickReference ? (
              <Button size="xs" variant="ghost" aria-expanded={sheetOpen} onClick={toggleSheet}>
                <ListChecksIcon />
                <T>Quick reference</T>
                <ChevronDownIcon className={cn(sheetOpen && "rotate-180")} />
              </Button>
            ) : null}
            {lessonText ? (
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={lessonOpen}
                onClick={() => onStateChange({ ...state, lessonOpen: !lessonOpen })}
              >
                <BookOpenIcon />
                <T>Read lesson</T>
                <ChevronDownIcon className={cn(lessonOpen && "rotate-180")} />
              </Button>
            ) : null}
            {notch && onOpenFullLesson && material ? (
              <Button size="xs" variant="ghost" onClick={onOpenFullLesson}>
                <BookOpenIcon />
                <T>Open full lesson</T>
                <ArrowUpRightIcon />
              </Button>
            ) : null}
          </div>
        ) : null}
        {quickReference && sheetOpen ? (
          <div
            data-testid="learn-step-quick-reference"
            className="min-w-0 rounded-lg border border-border px-3 py-2"
          >
            <LessonText
              text={quickReference}
              glossary={node.glossary}
              workspaceRoot={overlay.workspaceRoot}
              environmentId={session.environmentId}
            />
          </div>
        ) : null}
        {lessonText && lessonOpen ? (
          <div
            data-testid="learn-step-lesson"
            className="min-w-0 rounded-lg border border-border px-3 py-2"
          >
            <LessonText
              text={lessonText}
              glossary={node.glossary}
              workspaceRoot={overlay.workspaceRoot}
              environmentId={session.environmentId}
            />
          </div>
        ) : null}
      </PanelBody>
      <PanelFooter density={density}>
        <TwinRepBadge node={node} />
        {notch ? <div className="flex-1" /> : null}
        <SharedTooltipTrigger
          render={
            <Button
              size="sm"
              variant={presentation.hintEmphasis}
              disabled={!session.canRequestHint || session.requestingHint}
              onClick={() => {
                void session.requestHint();
                void desktopLearnOverlay.updateNotch({ tab: "hints" });
              }}
            />
          }
          label={
            hintShortcut ? (
              <ShortcutTooltipLabel label={hintLabel} shortcut={hintShortcut} />
            ) : (
              hintLabel
            )
          }
        >
          <LightbulbIcon />
          {hintLabel}
        </SharedTooltipTrigger>
        <CheckButton session={session} label={<T>Check My Work</T>} onCheck={checkMyWork} />
      </PanelFooter>
    </LearnSources>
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
          aria-label={gt`Passed`}
          className="mt-0.5 size-3.5 shrink-0 text-success"
        />
      ) : (
        <XCircleIcon
          aria-label={gt`Failed`}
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
            aria-label={gt`Passed`}
            className="mt-0.5 size-3.5 shrink-0 text-success"
          />
        ) : twin.state === "failed" ? (
          <XCircleIcon
            aria-label={gt`Failed`}
            className="mt-0.5 size-3.5 shrink-0 text-destructive"
          />
        ) : (
          <CircleDotIcon
            aria-label={gt`Not passed yet`}
            className="mt-0.5 size-3.5 shrink-0 text-warning"
          />
        )}
        <span className="min-w-0">
          <span className="font-medium">
            <T>Solo lap to master</T>
          </span>
          <span className="block text-xs text-muted-foreground">{twin.prompt}</span>
          {twin.state === "pending" ? (
            <span className="block text-xs text-warning">
              <T>Not checked yet: a solo lap marks this Assisted step Mastered.</T>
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
  /** Undefined when the run was not graded. */
  readonly passed: boolean | undefined;
}) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 font-mono text-xs">
      <TerminalIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-muted-foreground">{command}</div>
        <pre
          className={cn(
            "whitespace-pre-wrap break-words",
            passed === undefined
              ? "text-muted-foreground"
              : passed
                ? "text-success"
                : "text-destructive",
          )}
        >
          {output.trim().split("\n").slice(-3).join("\n")}
        </pre>
      </div>
    </div>
  );
}

/** Snap as a button, for desktops where the Snap shortcut cannot be watched (Wayland). */
export function LearnSnapButton({
  overlay,
  size,
}: {
  readonly overlay: Pick<DesktopLearnOverlayState, "targetLock">;
  readonly size: "icon-sm" | "icon-xs";
}) {
  const gt = useGT();
  const snapShortcut = useLearnShortcutLabel("snap");
  if (!showsLearnObservationChrome(overlay)) return null;
  const label = gt`Snap target window`;
  return (
    <SharedTooltipTrigger
      label={snapShortcut ? <ShortcutTooltipLabel label={label} shortcut={snapShortcut} /> : label}
      render={
        <Button
          size={size}
          variant="ghost"
          aria-label={label}
          onClick={() => void desktopLearnOverlay.snapToTutor()}
        />
      }
    >
      <CameraIcon />
    </SharedTooltipTrigger>
  );
}

/** The overlay switches only to unlocked modules. */
const isOpenPrerequisite = ({ node, tree }: LearnHandsOnSessionView) => {
  const slug = node?.failureEscalation?.recommendedPrerequisite?.slug;
  const status = tree?.nodes.find((candidate) => candidate.slug === slug)?.status;
  return status !== undefined && status !== "locked";
};

export function LearnCheckPanel({
  session,
  density,
  verifierLabel,
  away,
}: {
  readonly session: LearnHandsOnSessionView;
  readonly density: LearnHandsOnDensity;
  readonly verifierLabel: string | null;
  readonly away: boolean;
}) {
  const gt = useGT();
  const resolve = useMessages();
  // Only a "checked 5 minutes ago" label reads the clock.
  const nowMs = useLearnMinuteClock(session.node?.lastCheck !== undefined && !away);
  const { node } = session;
  if (!node) return <EmptyNode session={session} />;
  const tally = tallyLearnCheck(node);
  const lastCheck = latestMainCheck(node);
  const criteria = learnCheckCriteria(node);
  const twin = learnTwinRepCheckCriteria(node);
  const passed = isLearnCheckPassing(node);
  const pending = ungradedCheck(node);
  const ownPassed = lastCheck?.passed === true;
  const ownTimedOut = isLearnCheckTimedOut(lastCheck);
  // Rep 1 passing with Rep 2 still to run is unfinished, not failed.
  const rep2Pending = ownPassed && twin?.state === "pending";
  const feedback =
    lastCheck?.feedback || (twin?.state === "failed" ? twin.lastCheck?.feedback : undefined);
  const twinOutput =
    twin?.state === "failed" && node.twinRep?.checkSpec ? twin.lastCheck?.output : undefined;

  return (
    <>
      <PanelBody density={density}>
        <SessionErrorAlert session={session} />
        {pending ? (
          <div
            role="status"
            className={
              pending === "timeout"
                ? "rounded-lg bg-warning/16 px-3 py-2 text-sm font-medium text-warning"
                : undefined
            }
          >
            <LearnUngradedLabel status={pending} />
            {/* A timeout's partial output is below, with the command. */}
            {pending === "timeout" ? null : (
              <p>{latestLearnCheck(node)?.feedback ?? latestLearnCheck(node)?.output}</p>
            )}
          </div>
        ) : lastCheck && tally ? (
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
              {gt`${{ passed: tally.passed }} / ${{ total: tally.total }} criteria passed`}
              {feedback ? ` · ${feedback}` : ""}
            </span>
            <span className="shrink-0 text-xs font-normal text-muted-foreground">
              {gt`Last check · ${{ time: formatRelativeTimeLabel(lastCheck.ranAt, resolve, nowMs) }}`}
              {verifierLabel ? ` · ${verifierLabel}` : ""}
            </span>
          </div>
        ) : (
          <div className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            <T>No check has run for this step yet.</T>
          </div>
        )}
        <LearnFailureHelp
          node={node}
          busy={session.requestingHint}
          onHint={
            session.canRequestHint
              ? () => {
                  void session.requestHint();
                  void desktopLearnOverlay.updateNotch({ tab: "hints" });
                }
              : undefined
          }
          onExplain={() => void desktopLearnOverlay.returnToApp({ openLesson: true })}
          explainInApp
          onReview={
            isOpenPrerequisite(session)
              ? (slug) =>
                  void desktopLearnOverlay.updateNotch({ activeNodeSlug: slug, tab: "step" })
              : undefined
          }
          onDismiss={
            session.dismissFailureHelp ? () => void session.dismissFailureHelp?.() : undefined
          }
          className="rounded-lg border border-border px-3 py-2"
        />
        <div className={cn("flex gap-3", ownTimedOut && !twin && "hidden")}>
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
            ) : lastCheck && !ownTimedOut ? (
              <CheckCriterionItem
                passed={ownPassed}
                label={ownPassed ? <T>Check passed</T> : <T>Check failed</T>}
                detail={lastCheck.misconceptionTag || lastCheck.feedback}
              />
            ) : ownTimedOut ? null : (
              <li className="text-xs text-muted-foreground">
                <T>Criteria appear after the first check.</T>
              </li>
            )}
            {twin ? <TwinRepCheckItem twin={twin} /> : null}
          </ul>
        </div>
        {session.runUploadedFileCheck ? (
          <LearnFileCheckControl
            environmentId={session.environmentId}
            node={node}
            disabled={!session.canRunCheck || session.checking}
            check={session.runUploadedFileCheck}
          />
        ) : null}
        {lastCheck && lastCheck.output.trim() && (node.checkSpec ?? node.fileCheck) ? (
          <CheckOutput
            command={
              lastCheck.sandboxed || node.assessmentCapability
                ? ""
                : (node.checkSpec?.command ?? node.fileCheck?.path ?? "")
            }
            output={lastCheck.output}
            passed={ownTimedOut ? undefined : ownPassed}
          />
        ) : null}
        {twinOutput?.trim() && node.twinRep?.checkSpec ? (
          <CheckOutput
            command={
              node.assessmentCapability || node.twinRep.lastCheck?.sandboxed
                ? ""
                : node.twinRep.checkSpec.command
            }
            output={twinOutput}
            passed={false}
          />
        ) : null}
      </PanelBody>
      <PanelFooter density={density}>
        <CheckButton
          session={session}
          icon={<RefreshCwIcon />}
          label={density === "companion" ? <T>Re-Run Check</T> : <T>Re-Check</T>}
          className={density === "notch" ? "order-last" : undefined}
        />
        <div className={cn("flex gap-2", density === "notch" ? "flex-1" : "*:flex-1")}>
          {/* The companion always shows its tutor beside the steps. */}
          {density === "notch" ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void desktopLearnOverlay.updateNotch({
                  tutorOpen: true,
                  expanded: false,
                })
              }
            >
              <MessageSquareIcon />
              <T>Ask Tutor why</T>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            onClick={() => void desktopLearnOverlay.updateNotch({ tab: "hints" })}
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
      return resolve(msg({ context: "hint rung that explains the idea" })`Concept`);
    case "fragment":
      return resolve(msg("Fragment"));
    case "reveal":
      return resolve(msg({ context: "hint rung that shows the answer" })`Reveal`);
  }
}

function rungCost(level: LearnHintRung["level"], resolve: MessageResolver) {
  if (level <= 2) return resolve(msg("Free · no penalty"));
  return level === 3
    ? resolve(msg("Still counts as Assisted and opens what is next"))
    : resolve(msg("Shows the answer · we will revisit it later"));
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
      <PanelBody density={density}>
        <SessionErrorAlert session={session} />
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
                    {gt`${{ level: rung.level }} ${{ kind: rungLabel(rung.kind, resolve) }}`}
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
                {gt`Rung ${{ level: viewed.level }} · ${{ kind: rungLabel(viewed.kind, resolve) }}`}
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
                <T>Hints 1 and 2 are free, so take them</T>
              </Badge>
            ) : (
              <Badge variant="warning" className="self-start">
                <T>Assisted so far · a solo lap earns Mastery</T>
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
              {gt`Rung ${{ level: next.level }} · ${{ kind: rungLabel(next.kind, resolve) }}`}
            </span>
            {next.marksAssisted ? (
              <span className="shrink-0 text-warning">
                <T>still counts as Assisted</T>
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
            <T>Adds a quick solo lap</T>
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
            {gt`Unlock Rung ${{ level: next.level }}`}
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
      return resolve(msg`Focus ${{ minutes }}m`);
    case "short":
      return resolve(msg`Short ${{ minutes }}m`);
    case "long":
      return resolve(msg`Long ${{ minutes }}m`);
  }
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
  const nowMs = useLearnSecondClock(timer.running && !overlay.away);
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
      <PanelBody density={density}>
        <div
          className={cn(
            "flex gap-5",
            density === "companion" ? "flex-col items-center" : "items-center",
          )}
        >
          <LearnFocusRing progress={learnFocusProgress(timer, nowMs)} size={112}>
            <span className="text-2xl font-semibold tabular-nums">
              {formatLearnFocusClock(remaining)}
            </span>
            {untilLabel ? (
              <span className="text-2xs text-muted-foreground">
                {gt`until ${{ time: untilLabel }}`}
              </span>
            ) : null}
          </LearnFocusRing>
          <div className="flex min-w-0 flex-col gap-2.5">
            <ToggleGroup
              aria-label={gt`Focus timer mode`}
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
                {gt`${plural({ count: timer.sessionsCompleted }, { one: part`${{ count: timer.sessionsCompleted }} focus session today`, other: part`${{ count: timer.sessionsCompleted }} focus sessions today` })}`}
              </span>
            </div>
          </div>
        </div>
        {node && stage ? (
          <div className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2.5">
            <div className="text-sm font-medium">
              <T>
                <Var>{node.title}</Var> · Assisted to Mastered
              </T>
            </div>
            <ol className="flex flex-wrap items-center gap-1.5 text-xs">
              <TwinRepStep state={stage === "rep-1" ? "current" : "done"}>
                <T>Assisted · passed with help</T>
              </TwinRepStep>
              <ChevronRightIcon aria-hidden="true" className="size-3 text-muted-foreground" />
              <TwinRepStep
                state={stage === "rep-2" ? "current" : stage === "owned" ? "done" : "todo"}
              >
                <T>Mastered · solo lap</T>
              </TwinRepStep>
              <ChevronRightIcon aria-hidden="true" className="size-3 text-muted-foreground" />
              <TwinRepStep state={stage === "owned" ? "done" : "todo"}>
                <T>Mastered</T>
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
            {gt`Step ${{ current: progress.current }}/${{ total: progress.total }}`}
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
