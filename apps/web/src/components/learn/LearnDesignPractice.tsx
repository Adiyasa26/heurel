import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BusIcon,
  MousePointer2Icon,
  PlugIcon,
  RotateCcwIcon,
  SoupIcon,
} from "lucide-react";
import { useId, useState } from "react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Switch } from "~/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";
import {
  readLocalStorageValue,
  removeLocalStorageItem,
  setLocalStorageItem,
} from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";
import { designButtonSwatches, LearnFigmaHandoff } from "./LearnFigmaHandoff";

const draft = Schema.Struct({
  label: Schema.NullOr(Schema.String),
  roomy: Schema.Boolean,
  strong: Schema.Boolean,
});
const progress = Schema.Struct({
  scenario: Schema.Literals(["food", "bus"]),
  handoff: Schema.Boolean,
  food: draft,
  bus: draft,
});
type Draft = typeof draft.Type;
type Progress = typeof progress.Type;
const key = "heurel.learn.designPractice.v1";
const initial: Draft = { label: null, roomy: false, strong: false };

function isUntouchedDraft(value: Draft) {
  return value.label === null && !value.roomy && !value.strong;
}

function isUntouchedProgress(value: Progress) {
  return !value.handoff && isUntouchedDraft(value.food) && isUntouchedDraft(value.bus);
}

function readProgress() {
  return readLocalStorageValue<Progress | null, Progress | null>(
    key,
    null,
    Schema.NullOr(progress),
  );
}

export function LearnDesignEntry({
  onStart,
  disabled,
  autoFocus,
}: {
  onStart: () => void;
  disabled: boolean;
  /** Set when returning from practice, so focus lands where the learner left. */
  autoFocus: boolean;
}) {
  const gt = useGT();
  const [resume] = useState(() => {
    const saved = readProgress();
    return saved !== null && !isUntouchedProgress(saved);
  });
  return (
    <button
      type="button"
      disabled={disabled}
      autoFocus={autoFocus}
      onClick={onStart}
      className="group flex w-full items-center gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3 text-left hover:border-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <span
        aria-hidden="true"
        className="relative grid size-12 shrink-0 place-items-center rounded-lg bg-primary"
      >
        <span className="h-3 w-7 -rotate-12 rounded bg-card" />
        <MousePointer2Icon className="absolute right-0 bottom-0 size-5 fill-warning text-foreground" />
      </span>
      <span className="grid flex-1 gap-1">
        <span className="text-sm font-semibold">
          {resume ? gt`Resume UI/UX practice · Figma` : gt`New to UI/UX or Figma?`}
        </span>
        <span className="text-xs text-muted-foreground">
          <T>Design a button here. No AI or Figma account needed for practice.</T>
        </span>
      </span>
      <ArrowRightIcon className="size-4 shrink-0" />
    </button>
  );
}

/** Without `onCourse` (no AI can write a course) the last step ends with Done instead. */
export function LearnDesignPractice({
  onBack,
  onDone,
  onCourse,
  onConnect,
}: {
  onBack: () => void;
  onDone: () => void;
  onCourse: (() => void) | undefined;
  onConnect: (() => void) | undefined;
}) {
  const gt = useGT();
  const price = new Intl.NumberFormat(useFormattingLocale(), {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
  const [state, setState] = useState<Progress>(
    () => readProgress() ?? { scenario: "food", handoff: false, food: initial, bus: initial },
  );
  const [saved, setSaved] = useState<boolean | null>(null);
  function update(change: Partial<Progress>) {
    const next = { ...state, ...change };
    setState(next);
    try {
      if (isUntouchedProgress(next)) {
        removeLocalStorageItem(key);
        setSaved(null);
      } else {
        setLocalStorageItem(key, next, progress);
        setSaved(true);
      }
    } catch {
      setSaved(false);
    }
  }
  const food = state.scenario === "food";
  const current = state[state.scenario];
  const defaultLabel = gt`OK`;
  const label = current.label ?? defaultLabel;
  const item = food ? gt`Noodle bowl` : gt`Airport express`;
  const example = food ? gt`Place order` : gt`Buy ticket`;
  const Icon = food ? SoupIcon : BusIcon;
  const id = useId();
  function edit(change: Partial<typeof current>) {
    update({ [state.scenario]: { ...current, ...change } });
  }
  const words = label.trim();
  // Words that only confirm or advance; they never say what the tap does. Heurel can't judge others.
  // Literal "OK" stays vague even where a catalog translates gt`OK` as a status word.
  const vague = [
    "OK",
    gt`OK`,
    gt`Yes`,
    gt`Go`,
    gt`Next`,
    gt`Continue`,
    gt`Submit`,
    gt`Confirm`,
    gt`Done`,
    gt`Click here`,
    gt`Tap here`,
  ].map(normalize);
  const feedback = !words
    ? gt`The button has no words yet. Name the action, for example “${{ example }}”.`
    : vague.includes(normalize(words))
      ? gt`“${{ words }}” doesn’t say what a tap will do. Name the action, for example “${{ example }}”.`
      : !current.roomy
        ? gt`Read your words aloud. Do they say what happens next? Add space above and below to make the button easier to tap.`
        : !current.strong
          ? gt`There’s more room for a thumb now. Make the main action stand out from the details.`
          : gt`The larger, high-contrast button draws the eye. Would someone know they’re spending money from your words alone?`;
  return (
    <>
      <header>
        {/* Keyed so each step mounts its title, which takes focus from the button that left. */}
        <h1
          className="text-2xl font-semibold"
          key={state.handoff ? "handoff" : "edit"}
          ref={focusOnMount}
          tabIndex={-1}
        >
          {state.handoff ? gt`Try your design in Figma` : gt`Design your first button`}
        </h1>
      </header>
      <section className="flex flex-col gap-4" key={state.handoff ? "handoff" : "edit"}>
        {state.handoff ? (
          <LearnFigmaHandoff
            label={words || example}
            item={item}
            roomy={current.roomy}
            strong={current.strong}
          />
        ) : (
          <>
            <p className="text-sm">
              <T>
                The screen you see is the interface (UI). How easy it feels to use is part of the
                experience (UX). Help someone spot the final step and know what a tap will do.
              </T>
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <ToggleGroup
                aria-label={gt`Practice scenario`}
                value={[state.scenario]}
                onValueChange={([scenario]) => {
                  if (scenario === "food" || scenario === "bus") update({ scenario });
                }}
              >
                <ToggleGroupItem value="food">
                  <T>Food delivery</T>
                </ToggleGroupItem>
                <ToggleGroupItem value="bus">
                  <T>Bus ticket</T>
                </ToggleGroupItem>
              </ToggleGroup>
              <Button variant="ghost" size="sm" onClick={() => edit(initial)}>
                <RotateCcwIcon />
                <T>Reset</T>
              </Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid place-items-center rounded-2xl bg-linear-to-br from-primary/25 via-guest/10 to-info/25 p-4">
                <div className="w-full min-w-0 max-w-60 rounded-2xl bg-card p-3 text-sm text-card-foreground shadow-lg shadow-foreground/10">
                  <div className="flex flex-wrap items-center gap-2">
                    <Icon
                      className={cn(
                        "size-10 rounded-xl p-2",
                        food
                          ? "bg-warning/15 text-warning-foreground"
                          : "bg-info/15 text-info-foreground",
                      )}
                    />
                    <div>
                      <strong>{item}</strong>
                      <p className="text-xs text-muted-foreground">
                        {food ? gt`Delivery in 25 min` : gt`One way · 10 AM`}
                      </p>
                    </div>
                  </div>
                  <div className="my-3 flex justify-between border-t border-border pt-3">
                    <T>Total</T>
                    <strong>{price.format(food ? 12 : 8)}</strong>
                  </div>
                  <div
                    className={cn(
                      "rounded-lg px-2 text-center font-semibold wrap-anywhere",
                      current.roomy ? "py-3" : "py-0.5",
                      designButtonSwatches[current.strong ? "strong" : "plain"].className,
                    )}
                  >
                    {words || " "}
                  </div>
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor={id}>
                  <T>Words on the button</T>
                </Label>
                <Input
                  id={id}
                  value={label}
                  maxLength={40}
                  onChange={(e) =>
                    edit({
                      label: e.currentTarget.value === defaultLabel ? null : e.currentTarget.value,
                    })
                  }
                />
                <div className="flex min-h-10 items-center justify-between gap-3">
                  <Label htmlFor={id + "-space"}>
                    <T>Add space inside</T>
                  </Label>
                  <Switch
                    id={id + "-space"}
                    checked={current.roomy}
                    onCheckedChange={(roomy) => edit({ roomy })}
                  />
                </div>
                <div className="flex min-h-10 items-center justify-between gap-3">
                  <Label htmlFor={id + "-strong"}>
                    <T>Emphasize action</T>
                  </Label>
                  <Switch
                    id={id + "-strong"}
                    checked={current.strong}
                    onCheckedChange={(strong) => edit({ strong })}
                  />
                </div>
              </div>
            </div>
            <p role="status" className="rounded-lg bg-muted p-3 text-sm">
              {feedback}
            </p>
            <p className="text-xs text-muted-foreground">
              <T>
                This is guided practice. To check your skill, design a different checkout without
                hints and explain your choices.
              </T>
            </p>
          </>
        )}
        {saved === false ? (
          <p role="alert" className="text-xs">
            <T>Storage is unavailable. Keep this open or take a screenshot before leaving.</T>
          </p>
        ) : saved ? (
          <p className="text-xs text-muted-foreground">
            <T>Draft saved on this device only.</T>
          </p>
        ) : null}
        {state.handoff && !onCourse && onConnect ? (
          <p className="text-xs text-muted-foreground">
            <T>
              A custom course needs a connected AI provider. Practice and the Figma check work
              without one.
            </T>
          </p>
        ) : null}
      </section>
      <footer className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="ghost" onClick={state.handoff ? () => update({ handoff: false }) : onBack}>
          <ArrowLeftIcon />
          {state.handoff ? gt`Back to practice` : gt`All courses`}
        </Button>
        {!state.handoff ? (
          <Button onClick={() => update({ handoff: true })}>
            <T>Explore Figma</T>
            <ArrowRightIcon />
          </Button>
        ) : onCourse ? (
          <Button onClick={onCourse}>
            <T>Plan a custom course</T>
          </Button>
        ) : (
          <>
            {onConnect ? (
              <Button variant="outline" onClick={onConnect}>
                <PlugIcon />
                <T>Connect an AI provider</T>
              </Button>
            ) : null}
            <Button onClick={onDone}>
              <T>Done</T>
            </Button>
          </>
        )}
      </footer>
    </>
  );
}

export function focusOnMount(node: HTMLElement | null) {
  node?.focus();
}

function normalize(text: string) {
  return text
    .trim()
    .toLocaleLowerCase()
    .replace(/[\s\p{P}]+/gu, " ")
    .trim();
}
