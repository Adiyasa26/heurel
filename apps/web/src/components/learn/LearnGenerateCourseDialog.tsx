import type { DesktopLearnTargetLockInput, LearnDiscoveredApp } from "@t3tools/contracts";
import type { LearnLearnerClass } from "@t3tools/contracts/learn";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  BotIcon,
  BriefcaseIcon,
  CoinsIcon,
  HammerIcon,
  LightbulbIcon,
  type LucideIcon,
  PlugIcon,
  RadarIcon,
  SkipForwardIcon,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { MarkdownInteractiveHtmlCodeBlock } from "~/components/chat/MarkdownInteractiveHtmlCodeBlock";
import { Alert, AlertDescription, AlertTitle } from "~/components/ui/alert";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Spinner } from "~/components/ui/spinner";
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { discoverLearnApps, hasDesktopLearnDiscovery } from "~/lib/desktopLearnOverlay";

import {
  courseTargetsDiscoveredApp,
  deriveLearnerClass,
  LEARN_OUTCOME_CHIPS,
  LEARN_OUTCOME_LENSES,
  type LearnDiscoveryResult,
  type LearnOutcomeChip,
  type LearnOutcomeChipId,
  type LearnOutcomeLens,
  type LearnProviderStatus,
  type LearnStarterPlan,
  planFromDiscoveredApp,
  planFromOutcomeChip,
  runLearnAppDiscovery,
} from "./learnOnboarding.logic";
import { loadLearnStarterHtml } from "./learnStarters";
import type {
  LearnCourseGenerateMode,
  LearnCourseLevel,
  LearnCourseSize,
  LearnGenerateCourseSpec,
} from "./learnTutor.logic";
import { type LearnWidgetCheck, LearnWidgetResultContext } from "./learnWidgetResult";

const LEVELS: ReadonlyArray<LearnCourseLevel> = ["beginner", "intermediate", "advanced"];
const SIZES: ReadonlyArray<LearnCourseSize> = ["quick", "standard", "deep"];

const LENS_ICONS = {
  earn: CoinsIcon,
  career: BriefcaseIcon,
  make: HammerIcon,
  understand: LightbulbIcon,
} satisfies Record<LearnOutcomeLens, LucideIcon>;

const isOneOf = <A extends string>(values: ReadonlyArray<A>, value: unknown): value is A =>
  typeof value === "string" && (values as ReadonlyArray<string>).includes(value);

/** Where and how the page should write the course, beyond the spec itself. */
export interface LearnGenerateCourseOptions {
  /** Write into a new managed folder instead of the open workspace, which already has a course. */
  readonly newFolder?: boolean | undefined;
  /** An open app window the learner picked; Hands-On locks onto it, and it never leaves the device. */
  readonly targetLock?: DesktopLearnTargetLockInput | undefined;
}

/** A course already in this workspace, offered for resuming when its app is picked. */
export interface LearnExistingCourseSummary {
  readonly title: string;
  readonly targetApp?: string | undefined;
}

export interface LearnGenerateCourseDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly hasExistingCourse: boolean;
  readonly canGenerate: boolean;
  readonly onGenerate: (
    spec: LearnGenerateCourseSpec,
    options?: LearnGenerateCourseOptions,
  ) => void;
  /** Whether an AI provider can write the course; `missing` swaps generation for a Settings link. */
  readonly providerStatus?: LearnProviderStatus | undefined;
  readonly onConnectProvider?: (() => void) | undefined;
  readonly existingCourse?: LearnExistingCourseSummary | null | undefined;
  readonly onResumeCourse?: (() => void) | undefined;
  /** Desktop only; defaults to the desktop bridge. Scans run only when the learner asks. */
  readonly canDiscoverApps?: boolean | undefined;
  readonly discoverApps?: (() => Promise<ReadonlyArray<LearnDiscoveredApp>>) | undefined;
}

/** Outcome first: pick a goal, play a one-minute starter, and the tutor writes the course. */
export function LearnGenerateCourseDialog({
  open,
  onOpenChange,
  ...flow
}: LearnGenerateCourseDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-xl">
        {/* Mounted only while open, so every visit starts from the outcome picker. */}
        {open ? <GenerateCourseFlow {...flow} onClose={() => onOpenChange(false)} /> : null}
      </DialogPopup>
    </Dialog>
  );
}

type FlowStep =
  | { readonly kind: "outcomes" }
  | {
      readonly kind: "starter";
      readonly plan: LearnStarterPlan;
      readonly label: string;
      readonly html: string | null;
      readonly failed: boolean;
    }
  | { readonly kind: "apps" }
  | { readonly kind: "custom"; readonly plan: LearnStarterPlan | null };

type DiscoveryState = { readonly kind: "scanning" } | LearnDiscoveryResult;

function GenerateCourseFlow({
  hasExistingCourse,
  canGenerate,
  onGenerate,
  providerStatus = "ready",
  onConnectProvider,
  existingCourse,
  onResumeCourse,
  canDiscoverApps = hasDesktopLearnDiscovery(),
  discoverApps = discoverLearnApps,
  onClose,
}: Omit<LearnGenerateCourseDialogProps, "open" | "onOpenChange"> & {
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [step, setStepState] = useState<FlowStep>({ kind: "outcomes" });
  const [needsProvider, setNeedsProvider] = useState(false);
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null);
  const [lockWindow, setLockWindow] = useState(true);

  const setStep = (next: FlowStep) => {
    setStepState(next);
    setNeedsProvider(false);
  };

  const lensLabels = {
    earn: gt("Earn on the side"),
    career: gt("Level up my career"),
    make: gt("Make something"),
    understand: gt("Understand a subject"),
  } satisfies Record<LearnOutcomeLens, string>;
  const chipLabels = {
    "freelance-bookkeeping": gt("Bookkeeping for clients"),
    "client-websites": gt("Websites for clients"),
    "sql-reporting": gt("Business reports with SQL"),
    "financial-models": gt("Financial models in spreadsheets"),
    "3d-models": gt("3D models in Blender"),
    "app-screens": gt("App screens in Figma"),
    "rates-of-change": gt("Slope and rates of change"),
    "3d-space": gt("3D coordinates and vectors"),
  } satisfies Record<LearnOutcomeChipId, string>;

  /** Starts the course, or shows the provider link when nothing can write it. */
  const startCourse = (
    plan: LearnStarterPlan,
    learnerClass: LearnLearnerClass | undefined,
  ): boolean => {
    if (providerStatus === "missing") {
      setNeedsProvider(true);
      return false;
    }
    if (!canGenerate) return false;
    onGenerate(
      {
        topic: plan.topic,
        level: "beginner",
        size: "standard",
        includeExercises: true,
        mode: "create",
        outcome: plan.outcome,
        ...(learnerClass === undefined ? {} : { learnerClass }),
        ...(plan.surface === undefined ? {} : { surface: plan.surface }),
        ...(plan.appId === undefined ? {} : { appId: plan.appId }),
        ...(plan.version === undefined ? {} : { version: plan.version }),
      },
      {
        newFolder: hasExistingCourse,
        ...(plan.targetLock === undefined ? {} : { targetLock: plan.targetLock }),
      },
    );
    onClose();
    return true;
  };

  const playPlan = (plan: LearnStarterPlan, label: string) => {
    const starterId = plan.starterId;
    if (starterId === undefined) {
      setStep({ kind: "custom", plan });
      return;
    }
    setStep({ kind: "starter", plan, label, html: null, failed: false });
    const settle = (html: string | null) =>
      setStepState((current) =>
        current.kind === "starter" && current.plan === plan
          ? { ...current, html, failed: html === null }
          : current,
      );
    void loadLearnStarterHtml(starterId).then(settle, () => settle(null));
  };

  const pickChip = (chip: LearnOutcomeChip) => {
    const label = chipLabels[chip.id];
    playPlan(planFromOutcomeChip(chip, label), label);
  };

  const scanApps = async () => {
    setStep({ kind: "apps" });
    setDiscovery({ kind: "scanning" });
    setDiscovery(await runLearnAppDiscovery(discoverApps));
  };

  const pickApp = (app: LearnDiscoveredApp) => {
    playPlan(planFromDiscoveredApp(app, { lockWindow }), app.displayName);
  };

  const providerCallout = needsProvider ? (
    <ConnectProviderCallout
      onConnect={
        onConnectProvider
          ? () => {
              onClose();
              onConnectProvider();
            }
          : undefined
      }
    />
  ) : null;

  switch (step.kind) {
    case "outcomes":
      return (
        <>
          <DialogHeader>
            <DialogTitle>
              <T>What do you want to be able to do?</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Pick an outcome and play a one-minute warm-up. Your course starts as you finish.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-3 sm:grid-cols-2">
              {LEARN_OUTCOME_LENSES.map((lens) => {
                const Icon = LENS_ICONS[lens];
                return (
                  <section
                    key={lens}
                    aria-label={lensLabels[lens]}
                    className="flex flex-col gap-2 rounded-lg border border-border/70 p-3"
                  >
                    <h3 className="flex items-center gap-1.5 text-sm font-medium">
                      <Icon aria-hidden="true" className="size-4 text-muted-foreground" />
                      {lensLabels[lens]}
                    </h3>
                    <div className="flex flex-wrap gap-1.5">
                      {LEARN_OUTCOME_CHIPS.filter((chip) => chip.lens === lens).map((chip) => (
                        <Button
                          key={chip.id}
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => pickChip(chip)}
                        >
                          {chipLabels[chip.id]}
                        </Button>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </DialogPanel>
          <DialogFooter>
            {canDiscoverApps ? (
              <Button type="button" variant="outline" onClick={() => void scanApps()}>
                <RadarIcon />
                <T>Coach me on what's open</T>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              onClick={() => setStep({ kind: "custom", plan: null })}
            >
              <T>I know what I want</T>
            </Button>
          </DialogFooter>
        </>
      );
    case "starter":
      return (
        <>
          <DialogHeader>
            <DialogTitle>{step.label}</DialogTitle>
            <DialogDescription>
              <T>Warm up for a minute. Record your result and the tutor writes your course.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {step.html === null ? (
              <div className="flex min-h-40 items-center justify-center text-sm text-muted-foreground">
                {step.failed ? (
                  <T>The warm-up did not load. Skip it to start your course.</T>
                ) : (
                  <Spinner size="sm" aria-label={gt("Loading warm-up")} />
                )}
              </div>
            ) : (
              <StarterFrame
                html={step.html}
                title={step.label}
                goal={step.plan.outcome}
                // Without a provider the result still counts, and the Settings link takes over.
                onResult={async (check) =>
                  startCourse(step.plan, deriveLearnerClass(check)) || providerStatus === "missing"
                }
              />
            )}
            {providerCallout}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setStep({ kind: "outcomes" })}>
              <ArrowLeftIcon />
              <T>Back</T>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => startCourse(step.plan, undefined)}
            >
              <SkipForwardIcon />
              <T>Skip warm-up</T>
            </Button>
          </DialogFooter>
        </>
      );
    case "apps":
      return (
        <>
          <DialogHeader>
            <DialogTitle>
              <T>Coach me on what's open</T>
            </DialogTitle>
            <DialogDescription>
              <T>Apps T3 Learn can teach on this computer. The list stays on this device.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <DiscoveredApps
              discovery={discovery}
              existingCourse={existingCourse ?? null}
              lockWindow={lockWindow}
              onLockWindowChange={setLockWindow}
              onPick={pickApp}
              onRetry={() => void scanApps()}
              onResume={
                onResumeCourse
                  ? () => {
                      onClose();
                      onResumeCourse();
                    }
                  : undefined
              }
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setStep({ kind: "outcomes" })}>
              <ArrowLeftIcon />
              <T>Back</T>
            </Button>
          </DialogFooter>
        </>
      );
    case "custom":
      return (
        <CustomCourseForm
          plan={step.plan}
          hasExistingCourse={hasExistingCourse}
          canGenerate={canGenerate}
          providerMissing={providerStatus === "missing"}
          providerCallout={
            providerStatus === "missing" ? (
              <ConnectProviderCallout
                onConnect={
                  onConnectProvider
                    ? () => {
                        onClose();
                        onConnectProvider();
                      }
                    : undefined
                }
              />
            ) : null
          }
          onBack={() => setStep({ kind: "outcomes" })}
          onSubmit={(spec) => {
            const plan = step.plan;
            onGenerate(
              {
                ...spec,
                ...(plan === null
                  ? {}
                  : {
                      outcome: plan.outcome,
                      ...(plan.surface === undefined ? {} : { surface: plan.surface }),
                      ...(plan.appId === undefined ? {} : { appId: plan.appId }),
                      ...(plan.version === undefined ? {} : { version: plan.version }),
                    }),
              },
              plan?.targetLock === undefined ? undefined : { targetLock: plan.targetLock },
            );
            onClose();
          }}
        />
      );
  }
}

function StarterFrame({
  html,
  title,
  goal,
  onResult,
}: {
  readonly html: string;
  readonly title: string;
  readonly goal: string;
  readonly onResult: (check: LearnWidgetCheck) => Promise<boolean>;
}) {
  return (
    <LearnWidgetResultContext value={onResult}>
      <div data-testid="learn-starter">
        <MarkdownInteractiveHtmlCodeBlock
          code={html}
          title={title}
          heightHint={null}
          seed={{ goal }}
        >
          <pre className="overflow-x-auto p-3 text-xs">
            <code>{html}</code>
          </pre>
        </MarkdownInteractiveHtmlCodeBlock>
      </div>
    </LearnWidgetResultContext>
  );
}

function ConnectProviderCallout({ onConnect }: { readonly onConnect: (() => void) | undefined }) {
  return (
    <Alert variant="warning" role="alert" data-testid="learn-connect-provider">
      <PlugIcon />
      <AlertTitle>
        <T>Connect an AI provider to generate your custom roadmap</T>
      </AlertTitle>
      <AlertDescription>
        <T>T3 Learn writes your course with an AI provider. Connect one, then come back.</T>
        {onConnect ? (
          <Button type="button" size="sm" className="mt-2" onClick={onConnect}>
            <T>Open provider settings</T>
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

function DiscoveredApps({
  discovery,
  existingCourse,
  lockWindow,
  onLockWindowChange,
  onPick,
  onRetry,
  onResume,
}: {
  readonly discovery: DiscoveryState | null;
  readonly existingCourse: LearnExistingCourseSummary | null;
  readonly lockWindow: boolean;
  readonly onLockWindowChange: (lock: boolean) => void;
  readonly onPick: (app: LearnDiscoveredApp) => void;
  readonly onRetry: () => void;
  readonly onResume: (() => void) | undefined;
}) {
  const gt = useGT();
  const id = useId();
  if (discovery === null || discovery.kind === "scanning") {
    return (
      <div className="flex min-h-32 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner size="sm" />
        <T>Looking for apps you can learn…</T>
      </div>
    );
  }
  if (discovery.kind === "failed") {
    return (
      <div className="flex min-h-32 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
        <p>
          <T>Could not look for apps on this computer.</T>
        </p>
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>
          {gt("Try again")}
        </Button>
      </div>
    );
  }
  if (discovery.apps.length === 0) {
    return (
      <div className="flex min-h-32 items-center justify-center text-sm text-muted-foreground">
        <T>No apps T3 Learn can teach were found.</T>
      </div>
    );
  }
  const anyOpen = discovery.apps.some((app) => app.windowId !== undefined);
  return (
    <div className="flex flex-col gap-2">
      {anyOpen ? (
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${id}-lock`}>
            <T>Coach me in the open window</T>
          </Label>
          <Switch id={`${id}-lock`} checked={lockWindow} onCheckedChange={onLockWindowChange} />
        </div>
      ) : null}
      <ul className="flex flex-col gap-1.5" aria-label={gt("Apps you can learn")}>
        {discovery.apps.map((app) => {
          const resumable =
            existingCourse !== null && courseTargetsDiscoveredApp(existingCourse.targetApp, app);
          return (
            <li
              key={app.appId}
              className="flex items-center gap-2 rounded-lg border border-border/70 px-2.5 py-2"
            >
              {app.iconDataUrl ? (
                <img src={app.iconDataUrl} alt="" className="size-5 shrink-0" />
              ) : (
                <span aria-hidden="true" className="size-5 shrink-0 rounded bg-muted" />
              )}
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">
                  {app.version ? `${app.displayName} ${app.version}` : app.displayName}
                </span>
                {app.open && app.windowTitle ? (
                  <span className="truncate text-xs text-muted-foreground">{app.windowTitle}</span>
                ) : null}
              </span>
              <Badge variant={app.open ? "success" : "secondary"} size="sm">
                {app.open
                  ? gt("Open", { $context: "an app window is open right now" })
                  : gt("Installed", { $context: "an app is installed on this computer" })}
              </Badge>
              {resumable && onResume ? (
                <Button type="button" size="xs" onClick={onResume}>
                  {gt("Resume {course}", { course: existingCourse.title })}
                </Button>
              ) : null}
              <Button
                type="button"
                size="xs"
                variant={resumable ? "outline" : "default"}
                aria-label={gt("Learn {app}", { app: app.displayName })}
                onClick={() => onPick(app)}
              >
                {gt("Learn", { $context: "start learning an app" })}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CustomCourseForm({
  plan,
  hasExistingCourse,
  canGenerate,
  providerMissing,
  providerCallout,
  onBack,
  onSubmit,
}: {
  readonly plan: LearnStarterPlan | null;
  readonly hasExistingCourse: boolean;
  readonly canGenerate: boolean;
  readonly providerMissing: boolean;
  readonly providerCallout: ReactNode;
  readonly onBack: () => void;
  readonly onSubmit: (spec: LearnGenerateCourseSpec) => void;
}) {
  const gt = useGT();
  const id = useId();
  const [topic, setTopic] = useState(plan?.topic ?? "");
  const [level, setLevel] = useState<LearnCourseLevel>(plan === null ? "intermediate" : "beginner");
  const [size, setSize] = useState<LearnCourseSize>("standard");
  const [background, setBackground] = useState("");
  const [includeExercises, setIncludeExercises] = useState(true);
  const [mode, setMode] = useState<LearnCourseGenerateMode>("expand");

  const canSubmit = canGenerate && !providerMissing && topic.trim().length > 0;

  const submit = () => {
    if (!canSubmit) return;
    const trimmedBackground = background.trim();
    onSubmit({
      topic: topic.trim(),
      level,
      size,
      ...(trimmedBackground.length > 0 ? { background: trimmedBackground } : {}),
      includeExercises,
      mode: hasExistingCourse ? mode : "create",
    });
  };

  return (
    <form
      className="flex min-h-0 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>
          <T>Generate a course</T>
        </DialogTitle>
        <DialogDescription>
          <T>
            The AI Tutor writes lessons, exercises, and checks into this workspace's{" "}
            <code>course/</code> folder. You can follow along in the tutor chat.
          </T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        {providerCallout}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-topic`}>
            <T>What do you want to learn?</T>
          </Label>
          <Input
            id={`${id}-topic`}
            value={topic}
            placeholder={gt("A language, framework, or idea")}
            autoComplete="off"
            onChange={(event) => setTopic(event.currentTarget.value)}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <Label>
            <T>Level</T>
          </Label>
          <ToggleGroup
            aria-label={gt("Level")}
            value={[level]}
            onValueChange={(values) => {
              const next = values[0];
              if (isOneOf(LEVELS, next)) setLevel(next);
            }}
          >
            <ToggleGroupItem value="beginner">
              <T>Beginner</T>
            </ToggleGroupItem>
            <ToggleGroupItem value="intermediate">
              <T>Intermediate</T>
            </ToggleGroupItem>
            <ToggleGroupItem value="advanced">
              <T>Advanced</T>
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label>
            <T context="how long and detailed the course is">Course length</T>
          </Label>
          <ToggleGroup
            aria-label={gt("Course length", {
              $context: "how long and detailed the course is",
            })}
            value={[size]}
            onValueChange={(values) => {
              const next = values[0];
              if (isOneOf(SIZES, next)) setSize(next);
            }}
          >
            <ToggleGroupItem value="quick">
              <T context="course depth">Quick</T>
            </ToggleGroupItem>
            <ToggleGroupItem value="standard">
              <T context="course depth">Standard</T>
            </ToggleGroupItem>
            <ToggleGroupItem value="deep">
              <T context="course depth">Deep</T>
            </ToggleGroupItem>
          </ToggleGroup>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-background`}>
            <T>What do you already know? (optional)</T>
          </Label>
          <Textarea
            id={`${id}-background`}
            size="sm"
            rows={2}
            value={background}
            placeholder={gt("For example: comfortable with JavaScript, new to types")}
            onChange={(event) => setBackground(event.currentTarget.value)}
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <Label htmlFor={`${id}-exercises`}>
            <T>Include hands-on exercises and automated checks</T>
          </Label>
          <Switch
            id={`${id}-exercises`}
            checked={includeExercises}
            onCheckedChange={setIncludeExercises}
          />
        </div>

        {hasExistingCourse ? (
          <div className="flex flex-col gap-1.5">
            <Label>
              <T>This workspace already has a course</T>
            </Label>
            <ToggleGroup
              aria-label={gt("What to do with the existing course")}
              value={[mode]}
              onValueChange={(values) => {
                const next = values[0];
                if (next === "expand" || next === "create") setMode(next);
              }}
            >
              <ToggleGroupItem value="expand">
                <T>Expand existing course</T>
              </ToggleGroupItem>
              <ToggleGroupItem value="create">
                <T>Replace existing course</T>
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onBack}>
          <ArrowLeftIcon />
          <T>Back</T>
        </Button>
        <Button type="submit" disabled={!canSubmit}>
          <BotIcon />
          <T>Generate Course</T>
        </Button>
      </DialogFooter>
    </form>
  );
}
