import { expect } from "e2e";

import { test, WEB } from "./heurel.ts";

test(
  "Chat file links distinguish filenames with the same displayed spelling",
  WEB,
  async ({ heurel, app, screen }) => {
    const project = await heurel.project("demo", {
      "draft/Café.md": "Draft coffee notes",
      "published/Cafe\u0301.md": "Published coffee notes",
    });
    await heurel.open();
    await screen.getByRole("button", "New thread in demo", { exact: true }).first().waitFor();
    const thread = await heurel.thread({
      project,
      title: "Coffee notes",
      messages: [
        "Compare [Café.md](./draft/Caf%C3%A9.md) with [Cafe\u0301.md](./published/Cafe%CC%81.md).",
      ],
    });
    await heurel.open(thread);
    await screen.getByRole("button", /^Agent Compare/).tap();

    const files = screen.getByRole("link", /^Café\.md/);
    await files.nth(1).waitFor();
    const labels = await Promise.all([files.nth(0).textContent(), files.nth(1).textContent()]);
    await app.screenshot("coffee-note-links");
    expect(new Set(labels).size).toBe(2);
    expect(labels[0]).toContain("/draft");
    expect(labels[1]).toContain("/published");
  },
);
