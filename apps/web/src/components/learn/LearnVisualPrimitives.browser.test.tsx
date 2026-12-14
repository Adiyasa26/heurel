import { LEARN_VERIFIED_BLUEPRINTS } from "@t3tools/shared/learnBlueprints";
import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { LearnVisualPrimitives } from "./LearnVisualPrimitives";

it("keeps the execution trace and alias frames independent and gates all causal controls until prediction", async () => {
  await using screen = await render(
    <LearnVisualPrimitives specs={LEARN_VERIFIED_BLUEPRINTS[0]!.visualPrimitives} />,
  );
  await userEvent.click(screen.getByRole("button", { name: /After append/ }));
  await expect.element(screen.getByText(/silently mutating/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Next", exact: true }));
  await expect.element(screen.getByText(/branch taken/)).toBeVisible();
  const preset = screen.getByRole("button", { name: "Buffer absorbs burst" });
  await expect.element(preset).toBeDisabled();
  const slider = screen.getByRole("slider", { name: "Channel buffer size" });
  await expect.element(slider).toBeDisabled();
  await userEvent.click(screen.getByRole("radio", { name: "Goroutine leaks or deadlocks" }));
  await expect.element(slider).toBeEnabled();
  await userEvent.click(preset);
  await expect.element(slider).toHaveValue("2");
  expect(
    screen.getByText("Outcome", { exact: true }).element().parentElement?.textContent,
  ).toContain("Send completes immediately");
  await userEvent.click(screen.getByRole("button", { name: "Reset" }));
  await expect.element(preset).toBeDisabled();
});
