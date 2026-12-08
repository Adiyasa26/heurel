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
  })),
};

async function answerFourOfFive() {
  for (const number of [1, 2, 3, 4]) {
    await userEvent.click(page.getByText(`Right ${number}`, { exact: true }));
  }
  await userEvent.click(page.getByText("Wrong 5", { exact: true }));
  await userEvent.click(page.getByRole("button", { name: "Check answers" }));
}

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
});
