import type { LearnNodeDocument } from "@heurel/contracts/learn";
import { parseLearnBeats } from "@heurel/shared/learnBeats";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { act, render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  getClientSettings,
  updateClientSettings,
} from "../../hooks/useSettings";
import { useLearnStudioStore } from "../../learnStudioStore";
import { lessonLayout } from "./useLessonLayout";
import { LearnBeatLesson } from "./LearnBeatLesson";
import { celebrateLearnCheck } from "./learnRewards";
import { LearnWidgetResultContext, type LearnWidgetResultHandler } from "./learnWidgetResult";

const audio = vi.hoisted(() => ({ contexts: 0, started: 0, currentTime: 0 }));
const confetti = vi.hoisted(() => ({
  burst: Promise.withResolvers<void>(),
  imports: 0,
  calls: [] as Array<{ readonly particleCount?: number; readonly colors?: string[] }>,
}));

vi.mock("canvas-confetti", () => {
  confetti.imports += 1;
  return {
    default: (options: { readonly particleCount?: number; readonly colors?: string[] }) => {
      confetti.calls.push(options);
      confetti.burst.resolve();
      return Promise.resolve();
    },
  };
});

class FakeAudioContext {
  state = "running";
  destination = {};
  constructor() {
    audio.contexts += 1;
  }
  get currentTime() {
    return audio.currentTime;
  }
  resume() {
    return Promise.resolve();
  }
  decodeAudioData() {
    return Promise.resolve({ duration: 0.5 });
  }
  createGain() {
    return { gain: { value: 1 }, connect() {} };
  }
  createBufferSource() {
    return {
      buffer: null,
      connect() {},
      start() {
        audio.started += 1;
      },
    };
  }
}
vi.stubGlobal("AudioContext", FakeAudioContext);

it.each([
  [1600, 0, 0, 1152],
  [1365, 0, 0, 1039],
  [1365, 360, 0, 965],
  [1024, 0, 0, 984],
  [900, 360, 0, 860],
  [400, 0, 0, 400],
])("sizes a beats page at %i with sidebar %i and pane %i", (width, sidebar, pane, expected) => {
  expect(lessonLayout(width, sidebar, pane, 160, 16, 1152).width).toBe(expected);
});

const LESSON = `## Capture

A [[closure|closures]] keeps its state. So does a [[thunk]].

\`\`\`stage code ts focus="L2" dim
function counter() {
  let count = 0;
  return () => ++count;
}
\`\`\`
+++
Each call bumps \`count\`.
+++
## Formula

The area of a circle.

\`\`\`stage formula focus="radius"
A = \\pi \\htmlClass{radius}{r}^2
\`\`\`
+++
That is the whole lesson.
`;

const node: LearnNodeDocument = {
  courseId: "closures",
  slug: "capture",
  title: "Capture",
  childrenSlugs: [],
  status: "active",
  hasCheck: true,
  zoomContent: { material: LESSON, sheet: "", cue: "" },
  baseMaterial: LESSON,
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 0,
  hints: [],
  format: "beats",
  glossary: [{ term: "Closure", definition: "A function plus the variables it captured." }],
};

function setReducedMotion(reduced: boolean) {
  return vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: reduced && query.includes("prefers-reduced-motion: reduce"),
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

function beatLesson() {
  return (
    <LearnBeatLesson
      node={node}
      lesson={parseLearnBeats(LESSON)}
      cwd="/workspace/closures"
      environmentId={null}
    />
  );
}

async function pressInLesson(key: string) {
  await userEvent.keyboard(key);
}

async function setup(
  options: { readonly sounds?: boolean; readonly reducedMotion?: boolean } = {},
) {
  __resetClientSettingsPersistenceForTests();
  await updateClientSettings({ learnSoundsEnabled: options.sounds ?? false });
  audio.started = 0;
  // Past any earlier test's playback slot, so coalescing never hides a play.
  audio.currentTime += 100;
  const matchMedia = setReducedMotion(options.reducedMotion ?? false);
  return {
    [Symbol.dispose]: () => {
      matchMedia.mockRestore();
      __resetClientSettingsPersistenceForTests();
    },
  };
}

describe("LearnBeatLesson", () => {
  // Runs first: the shared audio context is created at most once per page.
  it("is silent by default and never creates an AudioContext (W-B1)", async () => {
    using _env = await setup();
    expect(getClientSettings().learnSoundsEnabled).toBe(false);
    await using screen = await render(beatLesson());
    const region = screen.getByTestId("learn-beat-lesson");
    await expect.element(region).toBeVisible();
    region.element().focus();
    for (let step = 0; step < 4; step += 1) await pressInLesson(" ");
    await expect.element(page.getByText("Lesson complete")).toBeVisible();
    expect(audio.contexts).toBe(0);
    expect(audio.started).toBe(0);
    await expect
      .element(page.getByRole("button", { name: "Lesson sounds" }))
      .toHaveAttribute("aria-pressed", "false");
  });

  it("chimes once per completed section and never on a beat step (W-B2)", async () => {
    using _env = await setup({ sounds: true });
    await using screen = await render(beatLesson());
    const region = screen.getByTestId("learn-beat-lesson");
    await expect.element(region).toBeVisible();
    region.element().focus();

    await pressInLesson("{ArrowDown}");
    await expect.element(page.getByText("Beat 2 of 4")).toBeVisible();
    // The first keydown unlocked the shared context; a step inside a section stays silent.
    expect(audio.contexts).toBe(1);
    expect(audio.started).toBe(0);

    await pressInLesson(" ");
    await expect.element(page.getByText("Beat 3 of 4")).toBeVisible();
    await expect.poll(() => audio.started).toBe(1);

    // Going back and forward again over seen beats completes nothing new.
    await pressInLesson("{ArrowUp}");
    await pressInLesson("{ArrowDown}");
    await pressInLesson("{ArrowDown}");
    await expect.element(page.getByText("Beat 4 of 4")).toBeVisible();
    expect(audio.started).toBe(1);

    // Same-sound plays inside one chime's length coalesce, so let the first one finish.
    audio.currentTime += 1;
    await pressInLesson(" ");
    await expect.element(page.getByText("Lesson complete")).toBeVisible();
    await expect.poll(() => audio.started).toBe(2);
  });

  it("turns sounds on from the header with one soft confirmation tick", async () => {
    using _env = await setup();
    await using screen = await render(beatLesson());
    await expect.element(screen.getByTestId("learn-beat-lesson")).toBeVisible();
    const toggle = page.getByRole("button", { name: "Lesson sounds" });
    await userEvent.click(toggle);
    await expect.element(toggle).toHaveAttribute("aria-pressed", "true");
    expect(getClientSettings().learnSoundsEnabled).toBe(true);
    await expect.poll(() => audio.started).toBe(1);
  });

  it("never fetches confetti under reduced motion (W-B3)", async () => {
    using _env = await setup({ sounds: true, reducedMotion: true });
    await using screen = await render(beatLesson());
    await expect.element(screen.getByTestId("learn-beat-lesson")).toBeVisible();
    celebrateLearnCheck("assisted", "owned");
    await expect.poll(() => audio.started).toBe(1);
    expect(confetti.imports).toBe(0);
    expect(confetti.calls).toHaveLength(0);
  });

  it("gives an assisted pass no sound and no confetti (W-B4)", async () => {
    using _env = await setup({ sounds: true });
    await using screen = await render(beatLesson());
    await expect.element(screen.getByTestId("learn-beat-lesson")).toBeVisible();
    celebrateLearnCheck("active", "assisted");
    celebrateLearnCheck("owned", "owned");
    await act(async () => {
      await Promise.resolve();
    });
    expect(audio.started).toBe(0);
    expect(confetti.imports).toBe(0);
  });

  it("typesets formula stages with MathML and focus marks, even with chat math off (W-B5)", async () => {
    using _env = await setup();
    expect(getClientSettings().mathRenderingEnabled).toBe(false);
    await using screen = await render(beatLesson());
    const region = screen.getByTestId("learn-beat-lesson");
    await expect.element(region).toBeVisible();
    await expect
      .element(page.getByTestId("learn-beat-stage"))
      .toHaveAttribute("data-stage-kind", "code");
    region.element().focus();
    await pressInLesson(" ");
    await pressInLesson(" ");
    const formula = page.getByTestId("learn-beat-formula");
    await expect.element(formula).toBeVisible();
    expect(formula.element().querySelector("math")).not.toBeNull();
    expect(formula.element().querySelector(".learn-stage-focus")).not.toBeNull();
    // The formula stays on stage for the next beat, which declares none.
    await pressInLesson(" ");
    await expect.element(page.getByText("Beat 4 of 4")).toBeVisible();
    await expect.element(page.getByTestId("learn-beat-formula")).toBeVisible();
  });

  it("reveals a formula's marked symbols beat by beat", async () => {
    using _env = await setup();
    const lesson = [
      "## Area",
      "",
      '```stage formula reveal="radius"',
      "A = \\htmlClass{pi}{\\pi} \\htmlClass{radius}{r}^2",
      "```",
      "Start from the radius.",
      "+++",
      '```stage reveal="pi,radius"',
      "```",
      "Now bring in pi.",
    ].join("\n");
    await using _screen = await render(
      <LearnBeatLesson
        node={node}
        lesson={parseLearnBeats(lesson)}
        cwd="/workspace/closures"
        environmentId={null}
      />,
    );
    const region = page.getByTestId("learn-beat-lesson");
    await expect.element(region).toBeVisible();
    const formula = page.getByTestId("learn-beat-formula");
    await expect.element(formula).toBeVisible();
    const hidden = () => formula.element().querySelectorAll(".learn-stage-hidden");
    expect(hidden()).toHaveLength(1);
    expect(hidden()[0]?.textContent).toBe("π");
    expect(getComputedStyle(hidden()[0]!).opacity).toBe("0");

    region.element().focus();
    await pressInLesson(" ");
    await expect.element(page.getByText("Now bring in pi.")).toBeVisible();
    await expect.poll(() => hidden().length).toBe(0);
  });

  it("focuses and dims code lines, and defines glossary terms without a model call", async () => {
    using _env = await setup();
    await using screen = await render(beatLesson());
    await expect.element(screen.getByTestId("learn-beat-lesson")).toBeVisible();
    const lines = page.getByTestId("learn-beat-stage").element().querySelectorAll("[data-focused]");
    expect([...lines].map((line) => line.getAttribute("data-focused"))).toEqual([
      "false",
      "true",
      "false",
      "false",
    ]);

    const term = page.getByText("closures", { exact: true });
    await expect.element(term).toHaveAttribute("data-learn-glossary-term", "");
    await userEvent.hover(term);
    await expect
      .element(page.getByText("A function plus the variables it captured.", { exact: false }))
      .toBeVisible();
    // A term the glossary lacks renders as plain text.
    const lesson = screen.getByTestId("learn-beat-lesson");
    await expect.element(lesson).toMatchTextContent(/So does a thunk\./);
    expect(lesson.element().querySelectorAll("[data-learn-glossary-term]")).toHaveLength(1);
  });

  it("defines glossary terms in an image stage's caption and keeps them out of its alt text", async () => {
    using _env = await setup();
    const lesson = [
      "```stage image",
      "https://example.com/closure.png",
      "How [[Closure|closures]] keep state",
      "```",
      "Look at the picture.",
    ].join("\n");
    await using _screen = await render(
      <LearnBeatLesson
        node={node}
        lesson={parseLearnBeats(lesson)}
        cwd="/workspace/closures"
        environmentId={null}
      />,
    );
    const stage = page.getByTestId("learn-beat-stage");
    await expect.element(stage).toHaveAttribute("data-stage-kind", "image");
    await expect
      .element(stage.getByText("closures", { exact: true }))
      .toHaveAttribute("data-learn-glossary-term", "");
    expect(stage.element().textContent).not.toContain("[[");
    expect(stage.element().querySelector("img")?.getAttribute("alt")).toBe(
      "How closures keep state",
    );
  });

  it("registers Next beat for the command palette while mounted", async () => {
    using _env = await setup();
    {
      await using screen = await render(beatLesson());
      await expect.element(screen.getByTestId("learn-beat-lesson")).toBeVisible();
      const actions = useLearnStudioStore.getState().beatLesson;
      expect(actions).not.toBeNull();
      await act(() => actions?.nextBeat());
      await expect.element(page.getByText("Beat 2 of 4")).toBeVisible();
    }
    expect(useLearnStudioStore.getState().beatLesson).toBeNull();
  });

  it("stages an html-interactive stage's result and records it only once confirmed", async () => {
    using _env = await setup();
    const widgetLesson = [
      "Balance the budget on the right.",
      "",
      "```stage html-interactive",
      "<p>Budget grid</p>",
      "```",
    ].join("\n");
    const confirm = vi.fn<LearnWidgetResultHandler>(async () => true);
    await using _screen = await render(
      <LearnWidgetResultContext value={confirm}>
        <LearnBeatLesson
          node={{ ...node, zoomContent: { ...node.zoomContent, material: widgetLesson } }}
          lesson={parseLearnBeats(widgetLesson)}
          cwd="/workspace/budget"
          environmentId={null}
        />
      </LearnWidgetResultContext>,
    );
    const stage = page.getByTestId("learn-beat-stage");
    await expect.element(stage).toHaveAttribute("data-stage-kind", "html-interactive");
    const frame = stage.getByTestId("learn-interactive-html-frame");
    await expect.element(frame).toBeInTheDocument();
    const frameElement = frame.element() as HTMLIFrameElement;

    await userEvent.click(frameElement);
    await act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: frameElement.contentWindow,
          data: { type: "heurel-learn:result", passed: true, summary: "Budget balances." },
        }),
      );
    });
    const chip = stage.getByTestId("learn-widget-result");
    await expect.element(chip).toBeVisible();
    expect(confirm).not.toHaveBeenCalled();

    await userEvent.click(stage.getByRole("button", { name: "Record result" }));
    await expect.poll(() => confirm.mock.calls.length).toBe(1);
    expect(confirm).toHaveBeenCalledWith({
      passed: true,
      summary: "Budget balances.",
      verifier: "widget",
    });
    await expect.element(chip).toHaveAttribute("data-phase", "recorded");
  });

  // Last: the first confetti import runs the module mock's factory once for the whole file.
  it("bursts 48 theme-colored particles once on mastery", async () => {
    using _env = await setup();
    await using screen = await render(beatLesson());
    await expect.element(screen.getByTestId("learn-beat-lesson")).toBeVisible();
    using _visible = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    celebrateLearnCheck("assisted", "owned");
    await confetti.burst.promise;
    expect(confetti.calls).toHaveLength(1);
    expect(confetti.imports).toBe(1);
    expect(confetti.calls[0]?.particleCount).toBe(48);
    for (const color of confetti.calls[0]?.colors ?? []) expect(color).toMatch(/^#[0-9a-f]{6}$/);
  });
});
