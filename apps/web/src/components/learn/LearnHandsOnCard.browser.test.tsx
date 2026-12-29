import type { LearnNodeDocument } from "@heurel/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import {
  __resetClientSettingsPersistenceForTests,
  updateClientSettings,
} from "../../hooks/useSettings";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { LearnHandsOnCard } from "./LearnHandsOnCard";

const node = (output: string): LearnNodeDocument => ({
  courseId: "orders",
  slug: "order-totals",
  title: "Order totals",
  childrenSlugs: [],
  status: "active",
  hasCheck: true,
  zoomContent: { material: "", sheet: "", cue: "" },
  baseMaterial: "",
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 0,
  hints: [],
  handsOn: true,
  fileCheck: { path: "sample.xlsx", assertions: [{ kind: "text-contains", text: "Total" }] },
  lastCheck: {
    passed: false,
    exitCode: null,
    output,
    truncated: false,
    reasonCode: "file_missing",
    usedDirenv: false,
    ranAt: "2026-12-06T00:00:00.000Z",
    verifier: "file",
  },
});

function Card({ output }: { readonly output: string }) {
  return (
    <SharedTooltipProvider>
      <LearnHandsOnCard
        node={node(output)}
        courseTargetApp="Excel"
        depth={undefined}
        workspaceRoot="/workspace/orders"
        environmentId={null}
        handsOn={{
          active: false,
          activeNodeSlug: null,
          activeNodeTitle: null,
          onStart: vi.fn(),
          onStop: vi.fn(),
        }}
        canRunCheck
        checking={false}
        onRunCheck={vi.fn()}
      />
    </SharedTooltipProvider>
  );
}

describe("LearnHandsOnCard", () => {
  it("says why a check failed when it reported no criteria", async () => {
    await using screen = await render(<Card output="sample.xlsx is not in the workspace yet." />);
    const note = page.getByTestId("learn-hands-on-card-check-output");
    await expect.element(note).toHaveTextContent("sample.xlsx is not in the workspace yet.");
    await expect
      .element(page.getByTestId("learn-hands-on-card-status"))
      .toHaveTextContent("Failed");

    // Pass/fail lines become the criteria list instead.
    await screen.rerender(<Card output={"✓ Total\n✗ Sum"} />);
    await expect.element(page.getByTestId("learn-hands-on-card-criteria")).toBeVisible();
    await expect.element(note).not.toBeInTheDocument();
  });

  it("names rebound Learn shortcuts in its tooltips, and no empty () once cleared", async () => {
    __resetClientSettingsPersistenceForTests();
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    await updateClientSettings({ learnShortcuts: { "toggle-hands-on": "mod+alt+p", check: null } });
    try {
      await using _screen = await render(
        <Card output="sample.xlsx is not in the workspace yet." />,
      );

      await userEvent.hover(page.getByRole("button", { name: "Start Hands-On" }));
      await expect.element(page.getByText("Start Hands-On (Ctrl+Alt+P)")).toBeVisible();

      await userEvent.hover(page.getByRole("button", { name: "Run Check" }));
      await expect
        .poll(() => page.getByText("Run Check", { exact: true }).elements().length)
        .toBe(2);
      expect(document.body.textContent).not.toContain("()");

      await updateClientSettings({
        learnShortcuts: { "toggle-hands-on": null, check: "mod+alt+k" },
      });
      await expect.element(page.getByText("Run Check (Ctrl+Alt+K)")).toBeVisible();
      await userEvent.hover(page.getByRole("button", { name: "Start Hands-On" }));
      await expect
        .poll(() => page.getByText("Start Hands-On", { exact: true }).elements().length)
        .toBe(2);
      expect(document.body.textContent).not.toContain("()");
    } finally {
      await updateClientSettings({ learnShortcuts: {} });
      __resetClientSettingsPersistenceForTests();
    }
  });

  it("offers Practice here beside Open in browser when a lesson has a public practiceUrl", async () => {
    const onPracticeHere = vi.fn();
    await using _screen = await render(
      <SharedTooltipProvider>
        <LearnHandsOnCard
          node={{
            ...node(""),
            fileCheck: undefined,
            lastCheck: undefined,
            practiceUrl: "https://excalidraw.com/",
          }}
          courseTargetApp={undefined}
          depth={undefined}
          workspaceRoot="/workspace/orders"
          environmentId={null}
          handsOn={{
            active: false,
            activeNodeSlug: null,
            activeNodeTitle: null,
            onStart: vi.fn(),
            onStop: vi.fn(),
          }}
          canRunCheck={false}
          checking={false}
          onRunCheck={vi.fn()}
          onPracticeHere={onPracticeHere}
        />
      </SharedTooltipProvider>,
    );

    const practiceButton = page.getByTestId("learn-practice-here");
    await expect.element(practiceButton).toBeVisible();
    await expect.element(page.getByTestId("learn-app-handoff-web")).toBeVisible();
    await userEvent.click(practiceButton);
    expect(onPracticeHere).toHaveBeenCalledWith("https://excalidraw.com/");
  });
});
