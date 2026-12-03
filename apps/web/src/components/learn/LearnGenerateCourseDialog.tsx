import { T, useGT } from "gt-react";
import { BotIcon } from "lucide-react";
import { useId, useState } from "react";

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
import { Switch } from "~/components/ui/switch";
import { Textarea } from "~/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "~/components/ui/toggle-group";

import type {
  LearnCourseGenerateMode,
  LearnCourseLevel,
  LearnCourseSize,
  LearnGenerateCourseSpec,
} from "./learnTutor.logic";

// Topics are the learner's own words sent to the agent, so the presets stay as written.
const PRESET_TOPICS = [
  "TypeScript from JavaScript",
  "React Server Components",
  "Effect-TS fundamentals",
] as const;

const LEVELS: ReadonlyArray<LearnCourseLevel> = ["beginner", "intermediate", "advanced"];
const SIZES: ReadonlyArray<LearnCourseSize> = ["quick", "standard", "deep"];

const isOneOf = <A extends string>(values: ReadonlyArray<A>, value: unknown): value is A =>
  typeof value === "string" && (values as ReadonlyArray<string>).includes(value);

export interface LearnGenerateCourseDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly hasExistingCourse: boolean;
  readonly canGenerate: boolean;
  readonly onGenerate: (spec: LearnGenerateCourseSpec) => void;
}

/** Asks what course to write; the tutor agent then authors it into the workspace's `course/`. */
export function LearnGenerateCourseDialog({
  open,
  onOpenChange,
  hasExistingCourse,
  canGenerate,
  onGenerate,
}: LearnGenerateCourseDialogProps) {
  const gt = useGT();
  const id = useId();
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState<LearnCourseLevel>("intermediate");
  const [size, setSize] = useState<LearnCourseSize>("standard");
  const [background, setBackground] = useState("");
  const [includeExercises, setIncludeExercises] = useState(true);
  const [mode, setMode] = useState<LearnCourseGenerateMode>("expand");

  const canSubmit = canGenerate && topic.trim().length > 0;

  const submit = () => {
    if (!canSubmit) return;
    const trimmedBackground = background.trim();
    onGenerate({
      topic: topic.trim(),
      level,
      size,
      ...(trimmedBackground.length > 0 ? { background: trimmedBackground } : {}),
      includeExercises,
      mode: hasExistingCourse ? mode : "create",
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-lg">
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
              <div className="flex flex-wrap gap-1.5">
                {PRESET_TOPICS.map((preset) => (
                  <Button
                    key={preset}
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-pressed={topic === preset}
                    onClick={() => setTopic(preset)}
                  >
                    {preset}
                  </Button>
                ))}
              </div>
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
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              <BotIcon />
              <T>Generate Course</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
