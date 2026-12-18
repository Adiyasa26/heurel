import type { LearnCourseIntake, LearnLearnerClass } from "@t3tools/contracts/learn";
import {
  buildAdaptiveIntakeProbes,
  LEARN_VERIFIED_BLUEPRINTS,
  matchVerifiedBlueprint,
  type LearnVerifiedBlueprint,
} from "@t3tools/shared/learnBlueprints";
import { cn } from "~/lib/utils";

import { LearnTierBadge } from "./LearnWagerCard";
import { focusOnMount, LearnDesignPractice, LearnDesignEntry } from "./LearnDesignPractice";
import type { DesktopLearnTargetLockInput, LearnDiscoveredApp } from "@t3tools/contracts";

import { T, useGT } from "gt-react";
import { ArrowLeftIcon, BotIcon, PlugIcon, RadarIcon, SkipForwardIcon } from "lucide-react";
import { useId, useState } from "react";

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
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import { discoverLearnApps, hasDesktopLearnDiscovery } from "~/lib/desktopLearnOverlay";

import {
  learnIntake,
  courseTargetsDiscoveredApp,
  deriveLearnerClass,
  type LearnDiscoveryResult,
  type LearnProviderStatus,
  type LearnStarterPlan,
  planFromDiscoveredApp,
  runLearnAppDiscovery,
} from "./learnOnboarding.logic";
import { loadLearnStarterHtml } from "./learnStarters";
import type {
  LearnCourseGenerateMode,
  LearnCourseSize,
  LearnGenerateCourseSpec,
} from "./learnTutor.logic";
import { type LearnWidgetCheck, LearnWidgetResultContext } from "./learnWidgetResult";

const SIZES: ReadonlyArray<LearnCourseSize> = ["quick", "standard", "deep"];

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

  readonly launchError?: string | null;
  readonly onLaunchBlueprint?:
    | ((blueprint: LearnVerifiedBlueprint, intake: LearnCourseIntake) => Promise<boolean>)
    | undefined;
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

export function LearnGenerateCourseDialog({
  open,
  onOpenChange,
  ...flow
}: LearnGenerateCourseDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-xl">
        {open ? <GenerateCourseFlow {...flow} onClose={() => onOpenChange(false)} /> : null}
      </DialogPopup>
    </Dialog>
  );
}

type FlowStep =
  | { readonly kind: "outcomes"; readonly fromDesign?: boolean }
  | { readonly kind: "design" }
  | {
      readonly kind: "starter";
      readonly plan: LearnStarterPlan;
      readonly label: string;
      readonly html: string | null;
      readonly failed: boolean;
    }
  | { readonly kind: "apps" }
  | { readonly kind: "custom" };

type DiscoveryState = { readonly kind: "scanning" } | LearnDiscoveryResult;

function GenerateCourseFlow({
  hasExistingCourse,
  canGenerate,
  onGenerate,
  launchError,
  onLaunchBlueprint,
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
  const [step, setStep] = useState<FlowStep>({ kind: "outcomes" });

  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null);
  const [lockWindow, setLockWindow] = useState(true);

  const [topic, setTopic] = useState("");
  const [background, setBackground] = useState("");
  const [weeklyHours, setWeeklyHours] = useState(5);
  const [launching, setLaunching] = useState(false);
  const [mode, setMode] = useState<LearnCourseGenerateMode | "folder">("folder");
  const [size, setSize] = useState<LearnCourseSize>("standard");
  const [includeExercises, setIncludeExercises] = useState(true);
  const [staged, setStaged] = useState(true);
  const id = useId();
  const intake = learnIntake(topic, background, weeklyHours);
  const matched = matchVerifiedBlueprint(intake);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const probes = step.kind === "custom" ? buildAdaptiveIntakeProbes(intake).slice(0, 3) : [];

  const startCourse = (
    plan: LearnStarterPlan,
    learnerClass: LearnLearnerClass | undefined,
  ): boolean => {
    if (providerStatus === "missing") {
      return false;
    }
    if (!canGenerate) return false;
    onGenerate(
      {
        topic: plan.topic,
        level: learnIntake(plan.topic, background, weeklyHours).inferredLevel,
        weeklyHours,
        background: background.trim(),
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
      startCourse(plan, undefined);
      return;
    }
    setStep({ kind: "starter", plan, label, html: null, failed: false });
    const settle = (html: string | null) =>
      setStep((current) =>
        current.kind === "starter" && current.plan === plan
          ? { ...current, html, failed: html === null }
          : current,
      );
    void loadLearnStarterHtml(starterId).then(settle, () => settle(null));
  };

  const scanApps = async () => {
    setStep({ kind: "apps" });
    setDiscovery({ kind: "scanning" });
    setDiscovery(await runLearnAppDiscovery(discoverApps));
  };

  const pickApp = (app: LearnDiscoveredApp) => {
    playPlan(planFromDiscoveredApp(app, { lockWindow }), app.displayName);
  };

  const providerCallout =
    providerStatus === "missing" || !canGenerate ? (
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
              <T>Start a course</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <LearnDesignEntry
              disabled={launching}
              autoFocus={step.fromDesign === true}
              onStart={() => setStep({ kind: "design" })}
            />
            <div className="flex flex-col gap-2">
              <Label htmlFor={id}>
                <T>What do you want to master or build?</T>
              </Label>
              <Input
                id={id}
                maxLength={1000}
                value={topic}
                placeholder={gt`A language, framework, or idea`}
                onChange={(event) => setTopic(event.currentTarget.value)}
              />
              <Label htmlFor={id + "-background"}>
                <T>What do you already know? (optional)</T>
              </Label>
              <Input
                id={id + "-background"}
                maxLength={1000}
                value={background}
                placeholder={gt`For example: comfortable with JavaScript, new to types`}
                onChange={(event) => setBackground(event.currentTarget.value)}
              />
              <div className="flex items-center justify-between gap-2">
                <Label>
                  <T>Weekly pace</T>
                </Label>
                <ToggleGroup
                  aria-label={gt`Weekly pace`}
                  value={[String(weeklyHours)]}
                  onValueChange={([value]) => {
                    if (value) setWeeklyHours(Number(value));
                  }}
                >
                  {[2, 5, 10].map((hours) => (
                    <ToggleGroupItem
                      key={hours}
                      value={String(hours)}
                    >{gt`${{ hours }}h`}</ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
            </div>
            {launchError ? (
              <p role="alert" className="text-sm text-destructive">
                {launchError}
              </p>
            ) : null}
            {onLaunchBlueprint ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {LEARN_VERIFIED_BLUEPRINTS.map((blueprint) => (
                  <section
                    key={blueprint.id}
                    className={cn(
                      "flex flex-col items-start gap-2 rounded-xl border bg-card p-3",
                      matched?.id === blueprint.id ? "border-primary" : "border-border",
                    )}
                  >
                    <LearnTierBadge tier={blueprint.verificationTier} />
                    <h3 className="text-sm font-semibold text-balance">{blueprint.title}</h3>
                    <p className="flex-1 text-xs text-muted-foreground">{blueprint.subtitle}</p>
                    <Button
                      size="sm"
                      disabled={launching}
                      aria-label={gt`Start ${{ title: blueprint.title }}`}
                      variant={matched && matched.id !== blueprint.id ? "outline" : "default"}
                      onClick={async () => {
                        setLaunching(true);
                        const ok = await onLaunchBlueprint(
                          blueprint,
                          learnIntake(intake.goal || blueprint.goal, background, weeklyHours),
                        );
                        setLaunching(false);
                        if (ok) onClose();
                      }}
                    >{gt`First win in ~${{ seconds: blueprint.estimatedFirstWinSec }}s`}</Button>
                  </section>
                ))}
              </div>
            ) : null}
            {providerCallout}
          </DialogPanel>
          <DialogFooter>
            {canDiscoverApps ? (
              <Button type="button" variant="outline" onClick={() => void scanApps()}>
                <RadarIcon />
                <T>Coach me on what's open</T>
              </Button>
            ) : null}

            <Button
              disabled={!intake.goal || !canGenerate || providerStatus === "missing" || launching}
              onClick={() => {
                setAnswers({});
                setStep({ kind: "custom" });
              }}
            >
              <BotIcon />
              <T>Custom course</T>
            </Button>
          </DialogFooter>
        </>
      );
    case "design":
      return (
        <LearnDesignPractice
          onBack={() => setStep({ kind: "outcomes", fromDesign: true })}
          onDone={onClose}
          // Connecting only helps when the provider is what's missing; otherwise Done ends practice.
          onConnect={
            providerStatus === "missing" && onConnectProvider
              ? () => {
                  onClose();
                  onConnectProvider();
                }
              : undefined
          }
          onCourse={
            providerCallout
              ? undefined
              : () => {
                  setTopic(gt`Beginner UI/UX in Figma (design a mobile checkout screen)`);
                  setBackground(
                    gt`Complete beginner. Start with guided button design, then give me a new task to try on my own.`,
                  );
                  setAnswers({});
                  setMode("folder");
                  setStep({ kind: "custom" });
                }
          }
        />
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
                  <Spinner size="sm" aria-label={gt`Loading warm-up`} />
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
            {providerCallout}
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

    case "custom": {
      const generateMode = !hasExistingCourse || mode === "folder" ? "create" : mode;
      const submit = (skip: boolean) => {
        if (!canGenerate || providerStatus === "missing" || !intake.goal) return;
        const summary = skip
          ? ""
          : probes
              .flatMap((p) => {
                const answer = p.options.find((o) => o.id === answers[p.id]);
                return answer ? [p.prompt + "\n" + answer.label] : [];
              })
              .join("\n");
        const newFolder = hasExistingCourse && mode === "folder";
        onGenerate(
          {
            topic: intake.goal,
            level: intake.inferredLevel,
            weeklyHours,
            size,
            includeExercises,
            mode: generateMode,
            ...(staged && generateMode === "create" ? { staged: true } : {}),
            ...(intake.priorBackground ? { background: intake.priorBackground } : {}),
            ...(summary ? { diagnosticSummary: summary } : {}),
          },
          newFolder ? { newFolder: true } : undefined,
        );
        onClose();
      };
      return (
        <>
          <DialogHeader>
            {/* The button that opened this step unmounted, so the title takes focus. */}
            <DialogTitle ref={focusOnMount} tabIndex={-1}>
              {intake.goal}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {probes.map((p) => (
              <fieldset key={p.id} className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium">{p.prompt}</legend>
                {p.codeSnippet ? (
                  <pre className="overflow-auto rounded-lg bg-muted p-2 text-xs">
                    <code>{p.codeSnippet}</code>
                  </pre>
                ) : null}
                {p.options.map((option) => (
                  <label key={option.id} className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name={p.id}
                      checked={answers[p.id] === option.id}
                      onChange={() => setAnswers({ ...answers, [p.id]: option.id })}
                    />
                    {option.label}
                  </label>
                ))}
              </fieldset>
            ))}
            <details>
              <summary className="cursor-pointer text-sm">
                <T>Course options</T>
              </summary>
              <div className="mt-3 grid gap-3">
                <div className="flex flex-col gap-1.5">
                  <Label>
                    <T context="how long and detailed the course is">Course length</T>
                  </Label>
                  <ToggleGroup
                    aria-label={gt({
                      context: "how long and detailed the course is",
                    })`Course length`}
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

                {generateMode === "create" ? (
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor={`${id}-staged`}>
                      <T>Start with the first part, then write the rest in stages</T>
                    </Label>
                    <Switch id={`${id}-staged`} checked={staged} onCheckedChange={setStaged} />
                  </div>
                ) : null}
              </div>
            </details>
            {hasExistingCourse ? (
              <div className="flex flex-col gap-1.5">
                <Label>
                  <T>This workspace already has a course</T>
                </Label>
                <ToggleGroup
                  aria-label={gt`What to do with the existing course`}
                  value={[mode]}
                  onValueChange={(values) => {
                    const next = values[0];
                    if (next === "folder" || next === "expand" || next === "create") setMode(next);
                  }}
                >
                  <ToggleGroupItem value="folder">
                    <T>New folder</T>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="expand">
                    <T>Expand existing course</T>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="create">
                    <T>Replace existing course</T>
                  </ToggleGroupItem>
                </ToggleGroup>
              </div>
            ) : null}

            {providerCallout}
          </DialogPanel>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setStep({ kind: "outcomes" })}>
              <T>Back</T>
            </Button>
            <Button variant="outline" disabled={!!providerCallout} onClick={() => submit(true)}>
              <T>Just start</T>
            </Button>
            <Button disabled={!!providerCallout} onClick={() => submit(false)}>
              <T>Generate Course</T>
            </Button>
          </DialogFooter>
        </>
      );
    }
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
          {gt`Try again`}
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
      <ul className="flex flex-col gap-1.5" aria-label={gt`Apps you can learn`}>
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
                  ? gt({ context: "an app window is open right now" })`Open`
                  : gt({ context: "an app is installed on this computer" })`Installed`}
              </Badge>
              {resumable && onResume ? (
                <Button type="button" size="xs" onClick={onResume}>
                  {gt`Resume ${{ course: existingCourse.title }}`}
                </Button>
              ) : null}
              <Button
                type="button"
                size="xs"
                variant={resumable ? "outline" : "default"}
                aria-label={gt`Learn ${{ app: app.displayName }}`}
                onClick={() => onPick(app)}
              >
                {gt({ context: "start learning an app" })`Learn`}
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
