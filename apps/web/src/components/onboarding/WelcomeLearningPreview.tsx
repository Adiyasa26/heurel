import { msg, T, useMessages } from "gt-react";
import { ArrowRightIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { LearnCourseCover } from "../learn/LearnCourseCover";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";

const examples = [
  {
    seed: "sunset",
    goal: msg("Why are sunsets red?"),
    path: [
      msg("Follow a ray of sunlight"),
      msg("Compare noon with dusk"),
      msg("Predict the color of the sky"),
    ],
    opening: msg(
      "Sunlight looks white, but it contains a range of colors. As it travels through the atmosphere, it meets tiny molecules.",
    ),
    passage: msg("Air scatters blue light more strongly than red light."),
    note: msg(
      "Scattering changes the direction of light. When you look at the sky away from the sun, much of the light redirected toward you is blue.",
    ),
  },
  {
    seed: "stone-arch",
    goal: msg("How does a stone arch stay up?"),
    path: [msg("Trace the weight of a stone"), msg("Build a model arch"), msg("Test the supports")],
    opening: msg(
      "Imagine placing a wedge of stone at the top of a doorway. Gravity pulls it down, but its sloping sides press against the neighboring stones.",
    ),
    passage: msg("An arch carries its load through compression."),
    note: msg(
      "Compression means squeezing. Each stone pushes against the next until the force reaches the supports on either side of the opening.",
    ),
  },
] as const;

function PreviewContent() {
  const m = useMessages();
  const [example, setExample] = useState<(typeof examples)[number] | null>(null);
  const [lesson, setLesson] = useState(false);
  const [explained, setExplained] = useState(false);

  return (
    <>
      <DialogHeader>
        <div>
          <Badge variant="secondary">
            <T>Interface preview</T>
          </Badge>
        </div>
        <DialogTitle>
          {example === null ? <T>Pick an example goal</T> : m(example.goal)}
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>
        {example === null ? (
          <>
            <p className="text-sm text-muted-foreground">
              <T>Explore a sample lesson. Nothing will be saved or sent to a tutor.</T>
            </p>
            {examples.map((item) => (
              <button
                key={item.seed}
                type="button"
                onClick={() => setExample(item)}
                className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <LearnCourseCover seed={item.seed} variant="thumbnail" />
                <span className="flex-1 font-serif text-lg">{m(item.goal)}</span>
                <ChevronRightIcon className="size-4 text-muted-foreground" />
              </button>
            ))}
          </>
        ) : lesson ? (
          <>
            <article className="space-y-3">
              <h3 className="font-serif text-2xl">{m(example.path[0])}</h3>
              <p className="font-serif text-lg leading-relaxed">
                {m(example.opening)}{" "}
                <button
                  type="button"
                  aria-expanded={explained}
                  onClick={() => setExplained(!explained)}
                  className="inline rounded-sm bg-primary/15 px-1 text-left underline decoration-primary underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  {m(example.passage)}
                </button>
              </p>
              {explained ? (
                <aside className="ml-6 space-y-1 border-l-2 border-primary pl-4 text-sm leading-relaxed">
                  <h4 className="font-medium text-primary">
                    <T>In the margin</T>
                  </h4>
                  <p>{m(example.note)}</p>
                </aside>
              ) : (
                <p className="text-sm text-muted-foreground">
                  <T>Select the highlighted passage for an explanation.</T>
                </p>
              )}
            </article>
            <InlineButton
              tone="muted"
              onClick={() => {
                setLesson(false);
                setExplained(false);
              }}
            >
              <T>Back to the path</T>
            </InlineButton>
          </>
        ) : (
          <>
            <h3 className="text-sm font-medium text-muted-foreground">
              <T>Proposed path</T>
            </h3>
            <ol className="list-decimal space-y-2 pl-6 font-serif text-lg marker:text-primary">
              {example.path.map((title) => (
                <li key={title}>{m(title)}</li>
              ))}
            </ol>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
              <InlineButton tone="muted" onClick={() => setExample(null)}>
                <T>Change goal</T>
              </InlineButton>
              <Button onClick={() => setLesson(true)}>
                <T>Open lesson</T>
                <ArrowRightIcon />
              </Button>
            </div>
          </>
        )}
      </DialogPanel>
    </>
  );
}

export function WelcomeLearningPreview() {
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" size="lg" />}>
        <T>See how it works</T>
      </DialogTrigger>
      <DialogPopup>
        <PreviewContent />
      </DialogPopup>
    </Dialog>
  );
}
