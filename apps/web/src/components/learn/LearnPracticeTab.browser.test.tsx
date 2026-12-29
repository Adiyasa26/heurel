import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { LearnPracticeTab } from "./LearnPracticeTab";

describe("LearnPracticeTab", () => {
  it("shows the privacy notice, blocks private URLs, hides unsafe external links, and closes cleanly", async () => {
    window.localStorage.removeItem("heurel:learn-practice-tab:privacy-dismissed");
    const onClose = vi.fn();
    await using _screen = await render(
      <SharedTooltipProvider>
        <LearnPracticeTab
          environmentId={EnvironmentId.make("env-1")}
          courseId="course-design"
          url="http://127.0.0.1:3000/"
          visible
          onClose={onClose}
        />
      </SharedTooltipProvider>,
    );

    const banner = page.getByTestId("learn-practice-tab-privacy-banner");
    await expect
      .element(
        banner.getByText("Your tutor cannot see or click here until you press 'Show my tutor'."),
      )
      .toBeVisible();
    await userEvent.click(page.getByTestId("learn-practice-tab-privacy-dismiss"));
    await expect.element(banner).not.toBeInTheDocument();

    const errorAlert = page.getByTestId("learn-practice-tab-error");
    await expect
      .element(errorAlert.getByText("Practice tabs only open public web pages."))
      .toBeVisible();
    await expect
      .element(errorAlert.getByRole("button", { name: "Open in browser" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Open in browser" })).toBeDisabled();

    const urlInput = page.getByLabelText("Practice URL");
    await userEvent.clear(urlInput);
    await userEvent.type(urlInput, "http://169.254.169.254/latest/meta-data/{Enter}");
    await expect.element(page.getByTestId("learn-practice-tab-address-error")).toBeVisible();

    await userEvent.click(page.getByTestId("learn-practice-tab-close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
