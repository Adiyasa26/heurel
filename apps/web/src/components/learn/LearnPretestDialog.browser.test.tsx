import "~/index.css";

import type {
  LearnDataFigureSpec,
  LearnGetPretestResult,
  LearnSubmitPretestResult,
  LearnTreeSnapshot,
} from "@heurel/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { LearnPretestDialog } from "./LearnPretestDialog";

const FIGURE: LearnDataFigureSpec = {
  kind: "data-figure",
  id: "fig-latency",
  chartType: "bars",
  title: "Latency by strategy",
  question: "Which strategy has the lowest latency?",
  unit: "ms",
  altText: "Bar chart comparing latency by strategy",
  readFirstPrompt: "Look at the chart first: which bar is shortest?",
  readFirstChoices: ["Cached", "Uncached"],
  takeaway: "Cached stays below 15 ms.",
  items: [
    { label: "Cached", value: 12 },
    { label: "Uncached", value: 84 },
  ],
};

const PRETEST_DATA: LearnGetPretestResult = {
  available: true,
  sampleRevision: "sample-1",
  eligibleNodeCount: 2,
  handsOnNodeCount: 1,
  questions: [
    {
      nodeSlug: "cache-basics",
      nodeTitle: "Cache Basics",
      questionId: "q-1",
      kind: "single-choice",
      prompt: "Which strategy gives the lowest latency in the figure?",
      options: ["Cached", "Uncached"],
      figure: FIGURE,
    },
    {
      nodeSlug: "eviction",
      nodeTitle: "Eviction Policies",
      questionId: "q-2",
      kind: "multi-choice",
      prompt: "Select common cache eviction strategies.",
      options: ["LRU", "Random walk", "LFU"],
    },
  ],
};

const TREE_AFTER_PRETEST: LearnTreeSnapshot = {
  courseId: "caching-course",
  title: "Caching Course",
  workspaceRoot: "/workspace/caching",
  courseDir: "/workspace/caching/course",
  nodes: [],
  updatedAt: "2026-12-30T00:00:00.000Z",
  mistakes: [],
  dueReviewSlugs: [],
  pretestAvailable: true,
  pretest: {
    status: "completed",
    at: "2026-12-30T00:00:00.000Z",
    score: 1,
    testedOutSlugs: ["cache-basics", "eviction"],
  },
};

describe("LearnPretestDialog (Step 5-3)", () => {
  it("renders one question at a time with linked 6-0 figure read-first gate, submits answers, and shows summary", async () => {
    const getPretest = vi.fn(async () => ({ ok: true as const, data: PRETEST_DATA }));
    const submitResult: LearnSubmitPretestResult = {
      score: 1,
      correctCount: 2,
      totalCount: 2,
      testedOutSlugs: ["cache-basics", "eviction"],
      handsOnSlugs: ["build-cache"],
      tree: TREE_AFTER_PRETEST,
    };
    const submitPretest = vi.fn(async () => ({ ok: true as const, data: submitResult }));
    const onCompleted = vi.fn();
    const onOpenChange = vi.fn();

    await using _screen = await render(
      <LearnPretestDialog
        open
        onOpenChange={onOpenChange}
        workspaceRoot="/workspace/caching"
        courseId="caching-course"
        resultsKey="rk-1"
        client={{ getPretest, submitPretest }}
        canSubmit
        onCompleted={onCompleted}
      />,
    );

    await expect
      .element(page.getByTestId("learn-pretest-progress"))
      .toHaveTextContent("Question 1 of 2");
    await expect
      .element(page.getByText("Hands-on exercises still need a real check."))
      .toBeVisible();

    // Linked 6-0 data figure renders with read-first takeaway gated initially.
    await expect.element(page.getByText("Which strategy has the lowest latency?")).toBeVisible();
    await expect
      .element(page.getByRole("img", { name: "Bar chart comparing latency by strategy" }))
      .toBeVisible();
    await expect
      .element(page.getByText("Look at the chart first: which bar is shortest?"))
      .toBeVisible();
    expect(document.body.textContent).not.toContain("Cached stays below 15 ms.");

    // Select single-choice answer on Q1 and move to Q2.
    await page
      .getByRole("group", { name: "Which strategy gives the lowest latency in the figure?" })
      .getByLabelText("Cached")
      .click();
    await page.getByTestId("learn-pretest-next").click();

    await expect
      .element(page.getByTestId("learn-pretest-progress"))
      .toHaveTextContent("Question 2 of 2");
    await expect.element(page.getByText("Select all that apply.")).toBeVisible();

    // Select two multi-choice checkboxes and submit.
    await page.getByLabelText("LRU").click();
    await page.getByLabelText("LFU").click();
    await page.getByTestId("learn-pretest-submit").click();

    expect(submitPretest).toHaveBeenCalledWith({
      workspaceRoot: "/workspace/caching",
      courseId: "caching-course",
      resultsKey: "rk-1",
      sampleRevision: "sample-1",
      answers: [
        { nodeSlug: "cache-basics", questionId: "q-1", selectedIndices: [0] },
        { nodeSlug: "eviction", questionId: "q-2", selectedIndices: [0, 2] },
      ],
    });
    expect(onCompleted).toHaveBeenCalledWith(submitResult);

    await expect.element(page.getByTestId("learn-pretest-summary")).toBeVisible();
    await expect
      .element(
        page.getByText(
          "Skipped 2 concept lessons. 1 hands-on exercise stays open for real practice.",
        ),
      )
      .toBeVisible();

    await page.getByTestId("learn-pretest-back-to-map").click();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("shows stale resultsKey submission error inline without losing selections", async () => {
    const getPretest = vi.fn(async () => ({
      ok: true as const,
      data: {
        ...PRETEST_DATA,
        questions: [PRETEST_DATA.questions[0]!],
      },
    }));
    const submitPretest = vi.fn(async () => ({
      ok: false as const,
      code: "conflict" as const,
      saveProblem: "results-changed" as const,
      message: "Results changed in another window.",
    }));

    await using _screen = await render(
      <LearnPretestDialog
        open
        onOpenChange={vi.fn()}
        workspaceRoot="/workspace/caching"
        courseId="caching-course"
        resultsKey="stale-key"
        client={{ getPretest, submitPretest }}
        canSubmit
        onCompleted={vi.fn()}
      />,
    );

    await expect
      .element(page.getByTestId("learn-pretest-progress"))
      .toHaveTextContent("Question 1 of 1");
    await page
      .getByRole("group", { name: "Which strategy gives the lowest latency in the figure?" })
      .getByLabelText("Cached")
      .click();
    await page.getByTestId("learn-pretest-submit").click();

    await expect.element(page.getByText("Results changed in another window.")).toBeVisible();
    expect(
      (document.querySelector('input[name="pretest-0"]') as HTMLInputElement | null)?.checked,
    ).toBe(true);
  });
});
