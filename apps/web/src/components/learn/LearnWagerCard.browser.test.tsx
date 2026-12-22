import type { LearnWagerSpec } from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { LearnWagerCard } from "./LearnWagerCard";

const TS_TO_GO_STARTER_WAGER: LearnWagerSpec = {
  id: "go-has-stock-zero-value",
  prompt:
    "This function is supposed to tell whether `item` exists in the catalog. A product exists, but its remaining quantity is `0`. What does `HasStock` return?",
  codeSnippet: [
    "func HasStock(stock map[string]int, item string) bool {",
    "    return stock[item] != 0",
    "}",
  ].join("\n"),
  language: "go",
  options: [
    { id: "true", label: "true" },
    { id: "false", label: "false" },
    { id: "panic", label: "panics with KeyError" },
    { id: "compile-error", label: "compile error" },
  ],
  correctOptionId: "false",
  explanation:
    "Go maps return the zero value (0 for int) for missing keys, making a missing key indistinguishable from a real 0 quantity unless you use two-value comma-ok lookup `_, ok := stock[item]` (unlike TypeScript's `Map.has()` / `undefined`).",
  verificationTier: "tier1-executable",
  conceptTag: "go-zero-value-absence",
  misconceptionTag: "map-zero-value-as-missing",
};

describe("LearnWagerCard", () => {
  it("waits for a saved prediction, then records a dispute against that wager", async () => {
    const wager = TS_TO_GO_STARTER_WAGER;
    const save = vi.fn(async () => true).mockResolvedValueOnce(false);
    const dispute = vi.fn(async () => true);
    await using screen = await render(
      <LearnWagerCard wager={wager} onRecordWager={save} onDisputeEvidence={dispute} />,
    );
    await expect.element(screen.getByText("Checked by running")).toBeVisible();
    await expect.element(screen.getByText("Confidence")).toBeVisible();
    const confidence = screen.getByRole("group", { name: "Confidence" });
    for (const name of ["Sure", "Think so", "Guessing"]) {
      await expect
        .element(confidence.getByRole("button", { name }))
        .toHaveAttribute("aria-pressed", "false");
    }
    const reveal = screen.getByRole("button", { name: "Reveal answer" });
    await userEvent.click(screen.getByRole("radio", { name: "true" }));
    await expect.element(reveal).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Sure" }));
    await userEvent.click(reveal);
    await expect.element(screen.getByText(wager.explanation)).not.toBeInTheDocument();
    await userEvent.click(reveal);
    expect(save).toHaveBeenCalledWith({
      wagerId: wager.id,
      selectedOptionId: "true",
      confidence: "sure",
    });
    await expect.element(screen.getByText(wager.explanation)).toBeVisible();
    await expect.element(screen.getByText(/You were sure/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Dispute verdict" }));
    await userEvent.fill(screen.getByRole("textbox"), "  Ambiguous goal  ");
    await userEvent.click(screen.getByRole("button", { name: "Submit dispute" }));
    expect(dispute).toHaveBeenCalledWith({ criterionId: wager.id, learnerClaim: "Ambiguous goal" });
    await expect.element(screen.getByText("Contested")).toBeVisible();
    await screen.rerender(
      <LearnWagerCard wager={{ ...wager, verificationTier: "tier2-causal-model" }} />,
    );
    await expect.element(screen.getByText("Concept check")).toBeVisible();
  });
  it("never applies high-confidence correction to an ungraded example", async () => {
    const wager = {
      ...TS_TO_GO_STARTER_WAGER,
      verificationTier: "ungraded-study-aid" as const,
    };
    await using screen = await render(
      <LearnWagerCard wager={wager} onRecordWager={async () => true} />,
    );
    await expect.element(screen.getByText("Practice only")).toBeVisible();
    await userEvent.click(screen.getByRole("radio", { name: "true" }));
    await userEvent.click(screen.getByRole("button", { name: "Sure" }));
    await userEvent.click(screen.getByRole("button", { name: "Reveal answer" }));
    await expect.element(screen.getByText(wager.explanation)).toBeVisible();
    await expect.element(screen.getByRole("status").getByText("Practice only")).toBeVisible();
    await expect.element(screen.getByText(/You were sure/)).not.toBeInTheDocument();
  });
});
