import { LEARN_MASTERY_QUIZ_THRESHOLD, type LearnQuizSpec } from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { LearnQuizCanvas } from "./LearnQuizCanvas";

const quiz: LearnQuizSpec = {
  passThreshold: 0.8,
  questions: [1, 2, 3, 4, 5].map((number) => ({
    id: `q${number}`,
    kind: "single-choice" as const,
    prompt: `Question ${number}`,
    options: [`Right ${number}`, `Wrong ${number}`],
    correctIndices: [0],
    explanation: `Pick right ${number}.`,
    misconceptionTag: `trap-${number}`,
  })),
};

/** Answers one question at a time: picks, checks, and continues to the next. */
async function answer(picks: ReadonlyArray<string>) {
  for (const pick of picks) {
    await userEvent.click(page.getByText(pick, { exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Check answer" }));
    await userEvent.click(page.getByRole("button", { name: /^(Continue|See results)$/ }));
  }
}

const answerFourOfFive = () => answer(["Right 1", "Right 2", "Right 3", "Right 4", "Wrong 5"]);

describe("LearnQuizCanvas", () => {
  it("never passes a memory quiz below the 90% server gate, whatever the authored mark", async () => {
    const onSubmitQuizResult = vi.fn();
    await using _screen = await render(
      <LearnQuizCanvas
        quiz={quiz}
        cwd="/workspace"
        environmentId={null}
        minPassThreshold={LEARN_MASTERY_QUIZ_THRESHOLD}
        onSubmitQuizResult={onSubmitQuizResult}
      />,
    );
    await answerFourOfFive();

    const score = page.getByTestId("learn-quiz-score");
    await expect.element(score).toHaveAttribute("data-passed", "false");
    await expect.element(score).toHaveTextContent("Not yet · 80% (pass mark 90%)");
    expect(onSubmitQuizResult).toHaveBeenCalledWith(
      expect.objectContaining({ passed: false, score: 0.8 }),
    );
  });

  it("keeps the authored pass mark when no floor applies", async () => {
    await using _screen = await render(
      <LearnQuizCanvas quiz={quiz} cwd="/workspace" environmentId={null} />,
    );
    await answerFourOfFive();
    await expect
      .element(page.getByTestId("learn-quiz-score"))
      .toHaveTextContent("Passed · 80% (pass mark 80%)");
  });

  it("picks with number keys and checks and continues with Enter", async () => {
    await using _screen = await render(
      <LearnQuizCanvas quiz={quiz} cwd="/workspace" environmentId={null} />,
    );
    const progress = page.getByTestId("learn-quiz-progress");
    await expect.element(progress).toHaveTextContent("Question 1 of 5");
    // Clicking an option puts focus in the quiz; the keys take over from there.
    await userEvent.click(page.getByText("Wrong 1", { exact: true }));
    await userEvent.keyboard("1");
    await expect.element(page.getByRole("radio", { name: "Right 1" })).toBeChecked();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByTestId("learn-quiz-feedback"))
      .toHaveAttribute("data-correct", "true");
    await expect
      .element(page.getByTestId("learn-quiz-pill").first())
      .toHaveAttribute("data-state", "correct");
    await userEvent.keyboard("{Enter}");
    await expect.element(progress).toHaveTextContent("Question 2 of 5");

    await userEvent.keyboard("2");
    await expect.element(page.getByRole("radio", { name: "Wrong 2" })).toBeChecked();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByTestId("learn-quiz-feedback"))
      .toHaveAttribute("data-correct", "false");
  });

  it("explains a miss with its misconception and hands it to the Tutor", async () => {
    const onAskTutor = vi.fn();
    await using _screen = await render(
      <LearnQuizCanvas quiz={quiz} cwd="/workspace" environmentId={null} onAskTutor={onAskTutor} />,
    );
    await userEvent.click(page.getByText("Wrong 1", { exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Check answer" }));

    const feedback = page.getByTestId("learn-quiz-feedback");
    await expect.element(feedback.getByText("Misconception: trap-1")).toBeVisible();
    await expect.element(feedback.getByText("Pick right 1.")).toBeVisible();
    await userEvent.click(feedback.getByRole("button", { name: "Ask Tutor why" }));
    expect(onAskTutor).toHaveBeenCalledWith({ question: quiz.questions[0], answer: "Wrong 1" });
  });

  it("retries only the missed questions and grades the whole quiz again", async () => {
    const onSubmitQuizResult = vi.fn();
    await using _screen = await render(
      <LearnQuizCanvas
        quiz={quiz}
        cwd="/workspace"
        environmentId={null}
        onSubmitQuizResult={onSubmitQuizResult}
      />,
    );
    await answer(["Right 1", "Wrong 2", "Right 3", "Wrong 4", "Right 5"]);
    await expect
      .poll(() =>
        page
          .getByTestId("learn-quiz-receipt-dot")
          .elements()
          .map((dot) => dot.dataset.correct),
      )
      .toEqual(["true", "false", "true", "false", "true"]);

    await userEvent.click(page.getByRole("button", { name: "Retry missed questions" }));
    await expect
      .element(page.getByTestId("learn-quiz-progress"))
      .toHaveTextContent("Question 1 of 2");
    await expect.element(page.getByText("Question 2", { exact: true })).toBeVisible();
    await answer(["Right 2", "Right 4"]);

    await expect
      .element(page.getByTestId("learn-quiz-score"))
      .toHaveTextContent("Passed · 100% (pass mark 80%)");
    expect(onSubmitQuizResult).toHaveBeenCalledTimes(2);
    expect(onSubmitQuizResult).toHaveBeenLastCalledWith(
      expect.objectContaining({ passed: true, score: 1, total: 5 }),
    );
  });

  it("compares a short answer with the sample before the learner grades it", async () => {
    await using _screen = await render(
      <LearnQuizCanvas
        quiz={{
          questions: [
            {
              id: "why",
              kind: "short-answer",
              prompt: "Why borrow?",
              sampleAnswer: "To read without taking ownership.",
              explanation: "Borrowing leaves the owner in place.",
            },
          ],
        }}
        cwd="/workspace"
        environmentId={null}
      />,
    );
    const compare = page.getByRole("button", { name: "Compare" });
    await expect.element(compare).toBeDisabled();
    await userEvent.fill(page.getByRole("textbox"), "So the owner keeps it.");
    await userEvent.click(compare);
    await expect.element(page.getByText("To read without taking ownership.")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Not yet" }));
    await expect
      .element(page.getByTestId("learn-quiz-feedback"))
      .toHaveAttribute("data-correct", "false");
  });
});
