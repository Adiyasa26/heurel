import { expect } from "e2e";

import { test, WEB } from "./heurel.ts";

test("An invalid host filter keeps the Issues page open", WEB, async ({ heurel, app, browser }) => {
  await heurel.project("demo");
  await heurel.open("/issues?host=true");

  await app.screenshot("issues-invalid-host");
  await expect(browser.locator("h1")).toHaveText("Issues");
});
