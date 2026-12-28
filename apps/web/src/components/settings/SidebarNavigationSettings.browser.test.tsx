import { describe, expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SidebarNavigationSettings } from "./SidebarNavigationSettings";

const STORAGE_KEY = "heurel.hiddenNavigationEntries";

function withCleanHiddenEntries(): Disposable {
  localStorage.removeItem(STORAGE_KEY);
  return {
    [Symbol.dispose]() {
      localStorage.removeItem(STORAGE_KEY);
    },
  };
}

describe("SidebarNavigationSettings", () => {
  it("toggles Usage without resetting other hidden entries", async () => {
    using _cleanup = withCleanHiddenEntries();
    await page.viewport(900, 600);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(["issues"]));
    await using screen = await render(<SidebarNavigationSettings />);

    const usage = screen.getByRole("switch", { name: "Show Usage" });
    await expect.element(usage).toBeChecked();
    await userEvent.click(usage);
    await expect.element(usage).not.toBeChecked();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(["issues", "usage"]));
    await userEvent.click(
      screen.getByRole("button", { name: "Reset Usage visibility to default" }),
    );
    await expect.element(usage).toBeChecked();
    expect(localStorage.getItem(STORAGE_KEY)).toBe(JSON.stringify(["issues"]));
  });
});
