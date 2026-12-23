import { expect } from "e2e";

import { test, WEB } from "./heurel.ts";

test(
  "A seeded thread opens by its link and shows its history",
  WEB,
  async ({ heurel, app, screen }) => {
    const project = await heurel.project("demo");
    const thread = await heurel.thread({
      project,
      title: "Earlier work",
      messages: ["first", "second"],
    });
    await heurel.open(thread);

    await expect(screen.getByText("second fixture turn complete", { exact: false })).toBeVisible();
    await app.screenshot("thread");
  },
);
