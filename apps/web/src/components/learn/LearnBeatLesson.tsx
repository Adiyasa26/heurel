import { LearnVisualPrimitives } from "./LearnVisualPrimitives";
import { buildLearnShownLesson } from "@heurel/client-runtime/learn-simplified";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type {
  LearnGlossaryEntry,
  LearnNodeDocument,
  LearnSelectionAnchor,
} from "@heurel/contracts/learn";
import {
  type LearnBeatLesson as LearnBeatLessonModel,
  type LearnBeatStage,
  type LearnStageSelector,
  parseLearnBeats,
} from "@heurel/shared/learnBeats";
import { stripLearnGlossaryRefs } from "@heurel/shared/learnGlossaryRefs";
import { resolveLearnSelectionAnchor } from "@heurel/shared/learnTree";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CircleCheckIcon,
  CrosshairIcon,
  MessageSquareTextIcon,
  Volume2Icon,
  VolumeOffIcon,
} from "lucide-react";
import { Suspense, use, useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Button } from "~/components/ui/button";
import { Spinner } from "~/components/ui/spinner";
import { useClientSettings } from "~/hooks/useSettings";
import { useStableCallback } from "~/hooks/useStableCallback";
import { isEditableFocused } from "~/lib/editableFocus";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import { useLearnStudioStore } from "~/learnStudioStore";
import { unlockNotificationAudio } from "~/threadNotifications";

import {
  LearnMarginNotes,
  LearnNoteComposer,
  type LearnNoteDraft,
  learnNoteDraftOf,
  LearnReattachBanner,
} from "./LearnMarginNotes";
import { LearnMarkdown } from "./LearnMarkdown";
import { LEARN_SOURCE_ATTRIBUTE } from "./learnMaterialSelection";
import {
  playLearnChime,
  readLearnRewardContext,
  rewardFor,
  setLearnSoundsEnabled,
} from "./learnRewards";
import { LearnSelectionToolbar, useLearnSelectionToolbar } from "./LearnSelectionToolbar";
import { LearnSimplerButton, renderLearnSimplifiedReference } from "./LearnSimplified";
import type { LearnNotes } from "./useLearnNotes";
import type { LearnSimplifier } from "./useLearnSimplifications";

const BEAT_TRANSITION = "transition-[opacity,transform] duration-200 motion-reduce:transition-none";

export interface LearnBeatLessonProps {
  readonly node: LearnNodeDocument;
  readonly lesson: LearnBeatLessonModel;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
  /** The learner's cards on this lesson, or null where a lesson cannot have any. */
  readonly notes?: LearnNotes | null;
  /** The simpler parts of this lesson, or null where a lesson cannot have any. */
  readonly simplifier?: LearnSimplifier | null;
}

/** A `format: beats` lesson: beats step down the left while the latest stage stays pinned right. */
export function LearnBeatLesson({
  node,
  lesson,
  cwd,
  environmentId,
  notes = null,
  simplifier = null,
}: LearnBeatLessonProps) {
  const gt = useGT();
  const view = useOwnerWindow();
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [noteDraft, setNoteDraft] = useState<LearnNoteDraft | null>(null);
  const soundsEnabled = useClientSettings((settings) => settings.learnSoundsEnabled);
  const [active, setActive] = useState(0);
  const [furthest, setFurthest] = useState(0);
  const [finished, setFinished] = useState(false);
  const audioUnlocked = useRef(false);
  const { beats, sections } = lesson;
  const lastIndex = beats.length - 1;
  const stage = beats[active]?.stage ?? null;
  const { material } = node.zoomContent;
  const shownLesson = simplifier?.lesson ?? buildLearnShownLesson(material, []);
  // Simplified text holds no beat separator, so all three texts have the same beats.
  const hasParts = shownLesson.parts.length > 0;
  const shownBeats = hasParts ? parseLearnBeats(shownLesson.shown).beats : beats;
  const markedBeats = hasParts ? parseLearnBeats(shownLesson.marked).beats : beats;
  const partOf = (source: HTMLElement) =>
    shownBeats[Number(source.closest<HTMLElement>("[data-beat-index]")?.dataset.beatIndex)];
  const toolbar = useLearnSelectionToolbar({
    viewport: root,
    enabled: notes !== null || simplifier?.canSimplify === true,
    lesson: shownLesson,
    partOf,
    scopeKey: `${node.courseId}:${node.slug}`,
  });
  const openNote = () => {
    const draft = toolbar.selection === null ? null : learnNoteDraftOf(toolbar.selection);
    if (draft === null || notes === null) return;
    view.getSelection()?.removeAllRanges();
    toolbar.dismiss();
    if (notes.reattachId === null) setNoteDraft(draft);
    else void notes.reattach(notes.reattachId, draft.anchor);
  };
  const revealPassage = (anchor: LearnSelectionAnchor) => {
    const start = resolveLearnSelectionAnchor(material, anchor)?.start;
    const beat = beats.find((candidate) => start !== undefined && start < candidate.end);
    if (beat === undefined) return;
    setFurthest((current) => Math.max(current, beat.index));
    setActive(beat.index);
  };

  const completeSection = () => {
    if (rewardFor({ kind: "section-complete" }, readLearnRewardContext()).sound) playLearnChime();
  };

  const nextBeat = () => {
    if (active < furthest) {
      setActive(active + 1);
      return;
    }
    const sectionIndex = beats[furthest]?.sectionIndex;
    const endsSection = sectionIndex !== undefined && sections[sectionIndex]?.lastBeat === furthest;
    if (furthest >= lastIndex) {
      if (finished) return;
      setFinished(true);
      if (endsSection) completeSection();
      return;
    }
    setFurthest(furthest + 1);
    setActive(furthest + 1);
    if (endsSection) completeSection();
  };
  const previousBeat = () => setActive(Math.max(0, active - 1));

  // The first gesture inside the lesson unlocks audio when sounds were already on.
  const unlockAudioOnGesture = () => {
    if (!soundsEnabled || audioUnlocked.current) return;
    audioUnlocked.current = true;
    void unlockNotificationAudio();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    // The sheet with the cards is a child here, but not a part of the lesson on the page.
    if (!(target instanceof Node) || !event.currentTarget.contains(target)) return;
    if (
      isEditableFocused(target) ||
      (target instanceof Element && target.closest("button, a, iframe, [role='button']") !== null)
    ) {
      return;
    }
    if (event.key === " " || event.key === "ArrowDown") {
      event.preventDefault();
      unlockAudioOnGesture();
      nextBeat();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      unlockAudioOnGesture();
      previousBeat();
    }
  };

  const stableNextBeat = useStableCallback(nextBeat);
  // oxlint-disable-next-line heurel/no-unreasoned-state-sync -- registers this lesson's Next beat with the command palette while mounted
  useEffect(() => {
    useLearnStudioStore.getState().setBeatLesson({ nextBeat: stableNextBeat });
    return () => useLearnStudioStore.getState().setBeatLesson(null);
  }, [stableNextBeat]);

  const sectionDone = (lastBeat: number) => finished || furthest > lastBeat;

  return (
    <section
      ref={setRoot}
      aria-label={gt`Beat lesson`}
      data-testid="learn-beat-lesson"
      // Focusable so Space and the arrow keys step beats once the learner is in the lesson.
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onPointerDown={unlockAudioOnGesture}
      className="flex min-w-0 flex-col gap-4 outline-none focus-visible:rounded-xl focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
    >
      <header className="flex items-center gap-3">
        <ol aria-label={gt`Lesson progress`} className="flex flex-wrap items-center gap-1">
          {sections.map((section) => {
            const name = section.title ?? gt`Section ${{ index: section.index + 1 }}`;
            const done = sectionDone(section.lastBeat);
            const current = beats[active]?.sectionIndex === section.index;
            return (
              <li
                key={section.index}
                aria-label={done ? gt`${{ section: name }}, complete` : name}
                data-complete={done}
                className={cn(
                  "size-2.5 rounded-xs border transition-colors duration-200 motion-reduce:transition-none",
                  done
                    ? "border-primary bg-primary"
                    : current
                      ? "border-primary/70 bg-primary/15"
                      : "border-border bg-transparent",
                )}
              />
            );
          })}
          <li
            data-learn-completion-square=""
            data-status={node.status}
            aria-label={
              node.status === "owned"
                ? gt`Owned: mastered independently`
                : node.status === "verified"
                  ? gt`Verified: passed with assistance`
                  : node.status === "assisted"
                    ? gt`Assisted: complete Twin Rep to own`
                    : gt`Not mastered yet`
            }
            className={cn(
              "ms-1.5 size-3 rounded-sm border transition-colors duration-200 motion-reduce:transition-none",
              node.status === "owned"
                ? "border-success bg-success"
                : node.status === "verified" || node.status === "assisted"
                  ? "border-foreground/45 bg-foreground/25"
                  : "border-border",
            )}
          />
        </ol>
        <span className="text-xs text-muted-foreground tabular-nums">
          {gt`Beat ${{ current: active + 1 }} of ${{ total: beats.length }}`}
        </span>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="ms-auto"
          aria-pressed={soundsEnabled}
          aria-label={gt`Lesson sounds`}
          data-testid="learn-beat-sounds-toggle"
          onClick={() => {
            audioUnlocked.current = !soundsEnabled;
            void setLearnSoundsEnabled(!soundsEnabled);
          }}
        >
          {soundsEnabled ? <Volume2Icon /> : <VolumeOffIcon />}
        </Button>
      </header>

      {notes?.reattachId ? <LearnReattachBanner notes={notes} /> : null}
      <div className="grid min-w-0 grid-cols-1 gap-6 md:grid-cols-2">
        {stage !== null ? (
          <aside
            aria-label={gt`Lesson stage`}
            data-testid="learn-beat-stage"
            data-stage-kind={stage.kind}
            className="sticky top-0 z-10 max-h-[45dvh] min-w-0 overflow-auto rounded-xl border border-border bg-card p-3 md:order-2 md:top-4 md:max-h-[calc(100dvh-10rem)] md:self-start"
          >
            <LearnBeatStageView
              stage={stage}
              glossary={node.glossary}
              cwd={cwd}
              environmentId={environmentId}
            />
          </aside>
        ) : null}

        <ol className={cn("flex min-w-0 flex-col gap-3", stage === null && "md:col-span-2")}>
          {beats.slice(0, furthest + 1).map((beat) => (
            <li
              key={beat.index}
              ref={beat.index === active ? scrollIntoViewIfNeeded : undefined}
              aria-current={beat.index === active ? "step" : undefined}
              data-beat-index={beat.index}
              onClick={() => setActive(beat.index)}
              className={cn(
                "min-w-0 rounded-xl border px-4 py-3 starting:translate-y-1 starting:opacity-0",
                BEAT_TRANSITION,
                beat.index === active
                  ? "border-border bg-card opacity-100"
                  : "border-transparent opacity-60 hover:opacity-90",
              )}
            >
              {beat.markdown === "" ? null : (
                <div {...{ [LEARN_SOURCE_ATTRIBUTE]: node.slug }}>
                  <LearnMarkdown
                    text={markedBeats[beat.index]?.markdown ?? beat.markdown}
                    renderReference={
                      simplifier === null ? undefined : renderLearnSimplifiedReference(simplifier)
                    }
                    glossary={node.glossary}
                    cwd={cwd}
                    environmentId={environmentId ?? undefined}
                    className="learn-lesson-markdown"
                  />
                </div>
              )}
            </li>
          ))}
          <li className="flex items-center gap-2 pt-1">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={active === 0}
              onClick={previousBeat}
            >
              <ChevronUpIcon />
              <T>Previous beat</T>
            </Button>
            {finished && active === lastIndex ? (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <CircleCheckIcon aria-hidden="true" className="size-3.5 text-success" />
                <T>Lesson complete</T>
              </span>
            ) : (
              <Button
                type="button"
                size="xs"
                variant="outline"
                data-testid="learn-beat-next"
                onClick={nextBeat}
              >
                <ChevronDownIcon />
                {active === lastIndex ? gt`Finish lesson` : gt`Next beat`}
              </Button>
            )}
          </li>
        </ol>
        {active === lastIndex ? (
          <LearnVisualPrimitives
            specs={node.visualPrimitives ?? node.assessmentCapability?.visualPrimitives}
          />
        ) : null}
      </div>
      {notes !== null ? (
        <LearnMarginNotes
          root={root}
          notes={notes}
          lesson={shownLesson}
          partOf={partOf}
          onReveal={revealPassage}
          // The stage already stands beside the beats, so a third column would crowd them.
          rail={null}
          cwd={cwd}
          environmentId={environmentId}
        />
      ) : null}
      {notes !== null && noteDraft !== null ? (
        <LearnNoteComposer
          draft={noteDraft}
          notes={notes}
          hasMargin={false}
          onClose={() => setNoteDraft(null)}
        />
      ) : null}
      {toolbar.selection !== null && noteDraft === null ? (
        <LearnSelectionToolbar toolbar={toolbar}>
          {notes !== null ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={toolbar.selection.noteAnchor === null}
              onClick={openNote}
            >
              {notes.reattachId === null ? (
                <MessageSquareTextIcon aria-hidden="true" />
              ) : (
                <CrosshairIcon aria-hidden="true" />
              )}
              {notes.reattachId !== null ? (
                <T>Attach here</T>
              ) : notes.canAsk ? (
                <T>Ask beside the text</T>
              ) : (
                <T>Add a note</T>
              )}
            </Button>
          ) : null}
          {simplifier?.canSimplify && !notes?.reattachId ? (
            <LearnSimplerButton
              simplifier={simplifier}
              target={toolbar.selection.simplify}
              onDone={() => {
                view.getSelection()?.removeAllRanges();
                toolbar.dismiss();
              }}
            />
          ) : null}
        </LearnSelectionToolbar>
      ) : null}
    </section>
  );
}

function scrollIntoViewIfNeeded(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "nearest" });
}

function LearnBeatStageView({
  stage,
  glossary,
  cwd,
  environmentId,
}: {
  readonly stage: LearnBeatStage;
  readonly glossary: ReadonlyArray<LearnGlossaryEntry> | undefined;
  readonly cwd: string;
  readonly environmentId: EnvironmentId | null;
}) {
  switch (stage.kind) {
    case "code":
      return <CodeStage stage={stage} />;
    case "formula":
      return (
        <Suspense fallback={<Spinner size="sm" />}>
          <FormulaStage stage={stage} />
        </Suspense>
      );
    default:
      return (
        // html-interactive stages run through the same sandboxed widget as lesson markdown, so a
        // stage's result stages under it and records through the lesson's LearnWidgetResultContext.
        <LearnMarkdown
          key={stage.id}
          text={stageMarkdown(stage)}
          glossary={glossary}
          cwd={cwd}
          environmentId={environmentId ?? undefined}
          allowInteractiveHtml
          className={cn(
            "learn-lesson-markdown",
            BEAT_TRANSITION,
            stage.dim && stage.focus.length === 0 && "opacity-60",
          )}
        />
      );
  }
}

const fenceFor = (source: string) =>
  "`".repeat(Math.max(3, ...[...source.matchAll(/`+/g)].map((run) => run[0].length + 1)));

function stageMarkdown(stage: LearnBeatStage): string {
  if (stage.kind === "image") {
    const [src = "", ...caption] = stage.source.split("\n");
    const text = caption.join(" ").trim();
    const alt = stripLearnGlossaryRefs(text).replace(/[[\]]/g, "");
    return `![${alt}](<${src.trim()}>)${text ? `\n\n${text}` : ""}`;
  }
  const fence = fenceFor(stage.source);
  return `${fence}${stage.kind}\n${stage.source}\n${fence}`;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Compiles a stage's selectors once, so matching a line never builds a regex. */
function compileLineSelectors(
  selectors: ReadonlyArray<LearnStageSelector>,
): (lineNumber: number, text: string) => boolean {
  const ranges = selectors.flatMap((selector) => (selector.kind === "lines" ? [selector] : []));
  const symbols = selectors.flatMap((selector) =>
    selector.kind === "symbol" ? [escapeRegExp(selector.name)] : [],
  );
  const symbolPattern =
    symbols.length === 0 ? null : new RegExp(`(^|[^\\w$])(?:${symbols.join("|")})($|[^\\w$])`);
  return (lineNumber, text) =>
    ranges.some((range) => lineNumber >= range.start && lineNumber <= range.end) ||
    (symbolPattern?.test(text) ?? false);
}

function CodeStage({ stage }: { readonly stage: LearnBeatStage }) {
  const gt = useGT();
  const lines = stage.source.split("\n");
  const dims = stage.dim && stage.focus.length > 0;
  const isRevealed = compileLineSelectors(stage.reveal);
  const isFocused = compileLineSelectors(stage.focus);
  return (
    <pre
      aria-label={stage.lang ? gt`${{ language: stage.lang }} code` : undefined}
      className="m-0 overflow-x-auto font-mono text-xs leading-relaxed"
    >
      <code className="grid">
        {lines.map((text, index) => {
          const lineNumber = index + 1;
          const revealed = stage.reveal.length === 0 || isRevealed(lineNumber, text);
          const focused = isFocused(lineNumber, text);
          return (
            <span
              // Lines are positional; the stage's id keys the whole block.
              // oxlint-disable-next-line react/no-array-index-key
              key={index}
              aria-hidden={revealed ? undefined : true}
              data-focused={focused}
              data-revealed={revealed}
              className={cn(
                "flex gap-3 rounded-sm border-s-2 px-2",
                BEAT_TRANSITION,
                focused ? "border-primary bg-primary/10" : "border-transparent",
                !revealed ? "opacity-0" : dims && !focused ? "opacity-40" : "opacity-100",
              )}
            >
              <span
                aria-hidden="true"
                className="w-6 shrink-0 text-end text-muted-foreground/60 select-none"
              >
                {lineNumber}
              </span>
              <span className="min-w-0 whitespace-pre">{text || " "}</span>
            </span>
          );
        })}
      </code>
    </pre>
  );
}

type Katex = typeof import("katex").default;
let katexLoad: Promise<Katex | null> | null = null;

// Beat formulas load KaTeX on their own, whatever `mathRenderingEnabled` says about chat.
function loadKatex(): Promise<Katex | null> {
  katexLoad ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([module]) => module.default,
    () => {
      katexLoad = null;
      return null;
    },
  );
  return katexLoad;
}

const MARK_CLASS = "learn-stage-mark";
const FOCUS_CLASS = "learn-stage-focus";
const HIDDEN_CLASS = "learn-stage-hidden";
const STAGE_CLASSES: ReadonlySet<string> = new Set([MARK_CLASS, FOCUS_CLASS, HIDDEN_CLASS]);

const symbolNames = (selectors: ReadonlyArray<LearnStageSelector>) =>
  new Set(
    selectors.flatMap((selector) =>
      selector.kind === "symbol" ? [selector.name.toLowerCase()] : [],
    ),
  );

function renderFormula(katex: Katex, stage: LearnBeatStage): string | null {
  const focused = symbolNames(stage.focus);
  // A `reveal` naming symbols hides the other marked parts until a later beat reveals them.
  const revealed = symbolNames(stage.reveal);
  // Author class names are swapped for our own, so TeX can never apply arbitrary app classes.
  const tex = stage.source.replace(
    /\\htmlClass\{([A-Za-z][\w-]{0,39})\}/g,
    (_match, name: string) => {
      const key = name.toLowerCase();
      const classes = [
        MARK_CLASS,
        ...(focused.has(key) ? [FOCUS_CLASS] : []),
        ...(revealed.size > 0 && !revealed.has(key) ? [HIDDEN_CLASS] : []),
      ];
      return `\\htmlClass{${classes.join(" ")}}`;
    },
  );
  try {
    return katex.renderToString(tex, {
      displayMode: true,
      // MathML rides along for screen readers; the HTML half is what sighted learners see.
      output: "htmlAndMathml",
      throwOnError: true,
      trust: (context) =>
        context.command === "\\htmlClass" &&
        context.class.split(" ").every((name) => STAGE_CLASSES.has(name)),
      strict: "ignore",
      maxSize: 20,
      maxExpand: 1000,
    });
  } catch {
    return null;
  }
}

function FormulaStage({ stage }: { readonly stage: LearnBeatStage }) {
  const katex = use(loadKatex());
  const html = katex === null ? null : renderFormula(katex, stage);
  if (html === null) {
    return (
      <div className="flex flex-col gap-2">
        <p className="m-0 text-xs text-destructive">
          <T>This formula could not be rendered.</T>
        </p>
        <pre className="m-0 font-mono text-xs whitespace-pre-wrap">{stage.source}</pre>
      </div>
    );
  }
  return (
    <div
      data-testid="learn-beat-formula"
      data-dim={stage.dim && stage.focus.length > 0}
      className="overflow-x-auto py-2 text-lg data-[dim=true]:[&_.katex-html]:text-muted-foreground [&_.learn-stage-focus]:text-primary [&_.learn-stage-hidden]:opacity-0"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
