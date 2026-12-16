import {
  LEARN_MASTERY_QUIZ_THRESHOLD,
  type LearnQuizAttempt,
  type LearnQuizSpec,
} from "@t3tools/contracts/learn";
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
    await expect.element(score).toHaveTextContent("One idea to revisit");
    await expect
      .element(page.getByTestId("learn-quiz-pass-mark"))
      .toHaveTextContent("Pass mark: 5 of 5");
    expect(onSubmitQuizResult).toHaveBeenCalledWith(
      expect.objectContaining({
        passed: false,
        score: 0.8,
        answers: [1, 2, 3, 4, 5].map((number) => ({
          questionId: `q${number}`,
          passed: number !== 5,
          answer: number === 5 ? "Wrong 5" : `Right ${number}`,
        })),
      }),
    );
  });

  it("keeps the authored pass mark when no floor applies", async () => {
    await using _screen = await render(
      <LearnQuizCanvas quiz={quiz} cwd="/workspace" environmentId={null} />,
    );
    await answerFourOfFive();
    await expect.element(page.getByTestId("learn-quiz-score")).toHaveTextContent("Passed");
    await expect
      .element(page.getByTestId("learn-quiz-pass-mark"))
      .toHaveTextContent("Pass mark: 4 of 5");
  });

  it("names Mastered only when the recorded status is owned on a first try", async () => {
    await using _screen = await render(
      <LearnQuizCanvas quiz={quiz} cwd="/workspace" environmentId={null} status="owned" />,
    );
    await answerFourOfFive();
    await expect
      .element(page.getByTestId("learn-quiz-score"))
      .toHaveTextContent("Mastered · first try");
  });

  it("calls a locked quiz a practice run", async () => {
    await using _screen = await render(
      <LearnQuizCanvas
        quiz={quiz}
        cwd="/workspace"
        environmentId={null}
        status="owned"
        practiceRunAfter="Moves"
      />,
    );
    await answerFourOfFive();
    await expect.element(page.getByTestId("learn-quiz-score")).toHaveTextContent("Passed");
    await expect
      .element(page.getByTestId("learn-quiz-practice-run"))
      .toHaveTextContent("Practice run. It counts once Moves is done.");
  });

  it("takes keys straight away when it opens focused", async () => {
    await using _screen = await render(
      <LearnQuizCanvas quiz={quiz} cwd="/workspace" environmentId={null} autoFocus />,
    );
    await userEvent.keyboard("1");
    await expect.element(page.getByRole("radio", { name: "Right 1" })).toBeChecked();
  });

  it("picks with number keys and checks and continues with Enter", async () => {
    await using _screen = await render(
      <LearnQuizCanvas quiz={quiz} cwd="/workspace" environmentId={null} />,
    );
    const progress = page.getByTestId("learn-quiz-progress");
    await expect.element(progress).toHaveTextContent("Question 1 of 5");
    await expect.element(page.getByRole("group", { name: "Confidence" })).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Check answer" })).toBeDisabled();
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
    // The answers were just shown, so the retry reorders the options.
    await expect
      .poll(() =>
        page
          .getByTestId("learn-quiz-question")
          .getByText(/^(Right|Wrong) 2$/)
          .elements()
          .map((option) => option.textContent),
      )
      .toEqual(["Wrong 2", "Right 2"]);
    await userEvent.keyboard("2");
    await expect.element(page.getByRole("radio", { name: "Right 2" })).toBeChecked();
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Enter}");
    await answer(["Right 4"]);

    const score = page.getByTestId("learn-quiz-score");
    await expect.element(score).toHaveTextContent("Assisted · with a retry");
    await expect.element(page.getByText("Retake it cold tomorrow for Mastery.")).toBeVisible();
    expect(onSubmitQuizResult).toHaveBeenCalledTimes(2);
    expect(onSubmitQuizResult).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ passed: false, assisted: false }),
    );
    expect(onSubmitQuizResult).toHaveBeenLastCalledWith(
      expect.objectContaining({ passed: true, score: 1, total: 5, assisted: true }),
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
    // Compare hands focus to the quiz, so the self-grade keys work without another click.
    await userEvent.keyboard("2");
    await expect
      .element(page.getByTestId("learn-quiz-feedback"))
      .toHaveAttribute("data-correct", "false");
  });

  it("says when there are no attempts yet", async () => {
    await using _screen = await render(
      <LearnQuizCanvas quiz={quiz} cwd="/workspace" environmentId={null} />,
    );
    await userEvent.click(page.getByTestId("learn-quiz-tab-attempts"));
    await expect.element(page.getByTestId("learn-quiz-attempts-empty")).toBeVisible();
    await expect.element(page.getByTestId("learn-quiz-question")).not.toBeInTheDocument();
  });

  it("lists attempts newest first and opens one in place of the quiz, with a way back", async () => {
    const attempts: ReadonlyArray<LearnQuizAttempt> = [
      {
        ranAt: "2026-12-01T10:00:00.000Z",
        passed: false,
        answers: [1, 2, 3, 4, 5].map((number) => ({
          questionId: `q${number}`,
          passed: number % 2 === 1,
          answer: number % 2 === 1 ? `Right ${number}` : `Wrong ${number}`,
        })),
      },
      {
        ranAt: "2026-12-02T10:00:00.000Z",
        passed: true,
        assisted: true,
        answers: [1, 2, 3, 4, 5].map((number) => ({ questionId: `q${number}`, passed: true })),
      },
    ];
    await using _screen = await render(
      <LearnQuizCanvas quiz={quiz} cwd="/workspace" environmentId={null} attempts={attempts} />,
    );
    await userEvent.click(page.getByTestId("learn-quiz-tab-attempts"));
    const rows = page.getByTestId("learn-quiz-attempt-row");
    await expect
      .poll(() => rows.elements().map((row) => row.dataset.passed))
      .toEqual(["true", "false"]);
    await expect.element(rows.first()).toMatchTextContent(/5\/5/);
    await expect.element(rows.first()).toMatchTextContent(/Assisted · with a retry/);

    await userEvent.click(rows.nth(1));
    const attempt = page.getByTestId("learn-quiz-attempt");
    await expect
      .element(attempt.getByTestId("learn-quiz-score"))
      .toHaveTextContent("2 ideas to revisit");
    await expect
      .element(attempt.getByTestId("learn-quiz-pass-mark"))
      .toHaveTextContent("Pass mark: 4 of 5");
    await expect
      .poll(() =>
        attempt
          .getByTestId("learn-quiz-attempt-question")
          .elements()
          .map((row) => row.dataset.correct),
      )
      .toEqual(["true", "false", "true", "false", "true"]);
    const missed = attempt.getByTestId("learn-quiz-attempt-question").nth(1);
    await expect.element(missed).toMatchTextContent(/Question 2/);
    await expect.element(missed).toMatchTextContent(/Your answer: Wrong 2/);
    await expect.element(missed).toMatchTextContent(/Pick right 2\./);
    // A past attempt is read-only: retrying belongs to the live quiz.
    await expect
      .element(page.getByRole("button", { name: "Retry missed questions" }))
      .not.toBeInTheDocument();

    await userEvent.click(attempt.getByRole("button", { name: "All attempts" }));
    await expect.element(rows.first()).toBeVisible();
    // Pressing the Attempts tab again also leads back to the list.
    await userEvent.click(rows.first());
    await expect.element(page.getByTestId("learn-quiz-attempt")).toBeVisible();
    await userEvent.click(page.getByTestId("learn-quiz-tab-attempts"));
    await expect.element(rows.first()).toBeVisible();

    await userEvent.click(page.getByTestId("learn-quiz-tab-quiz"));
    await expect
      .element(page.getByTestId("learn-quiz-progress"))
      .toHaveTextContent("Question 1 of 5");
  });

  it("opens a requested attempt once it loads, again on a repeat request, and keeps the draft", async () => {
    const ranAt = "2026-12-03T10:00:00.000Z";
    const attempts: ReadonlyArray<LearnQuizAttempt> = [
      {
        ranAt,
        passed: false,
        answers: [1, 2, 3, 4, 5].map((number) => ({
          questionId: `q${number}`,
          passed: number < 3,
        })),
      },
    ];
    const onHandled = vi.fn();
    const canvas = (props: {
      readonly attempts: ReadonlyArray<LearnQuizAttempt>;
      readonly seq?: number;
      readonly quizTab?: boolean;
    }) => (
      <LearnQuizCanvas
        quiz={quiz}
        cwd="/workspace"
        environmentId={null}
        attempts={props.attempts}
        openRequest={
          props.seq === undefined
            ? undefined
            : { ranAt: props.quizTab ? undefined : ranAt, seq: props.seq }
        }
        onOpenRequestHandled={onHandled}
      />
    );
    await using screen = await render(canvas({ attempts: [] }));
    await answer(["Right 1"]);

    // The evidence can name an attempt before the node's history has caught up.
    await screen.rerender(canvas({ attempts: [], seq: 1 }));
    await expect.element(page.getByTestId("learn-quiz-attempts-empty")).toBeVisible();
    expect(onHandled).toHaveBeenCalledWith(1);
    await screen.rerender(canvas({ attempts }));
    const attempt = page.getByTestId("learn-quiz-attempt");
    await expect.element(attempt.getByTestId("learn-quiz-score")).toMatchTextContent(/revisit/);

    await userEvent.click(attempt.getByRole("button", { name: "All attempts" }));
    await expect.element(page.getByTestId("learn-quiz-attempt-row")).toBeVisible();
    await screen.rerender(canvas({ attempts, seq: 2 }));
    await expect.element(attempt).toBeVisible();
    expect(onHandled).toHaveBeenCalledWith(2);

    // A retake from the Practice Queue asks for the Quiz tab, which keeps the unfinished draft.
    await screen.rerender(canvas({ attempts, seq: 3, quizTab: true }));
    await expect
      .element(page.getByTestId("learn-quiz-progress"))
      .toHaveTextContent("Question 2 of 5");
    expect(onHandled).toHaveBeenCalledWith(3);
  });
});
