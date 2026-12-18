import type { LearnDiscoveredApp } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { act, render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";

vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make(null);
  return {
    ...actual,
    serverEnvironment: { ...actual.serverEnvironment, configValueAtom: (() => config) as never },
  };
});

import {
  LearnGenerateCourseDialog,
  type LearnGenerateCourseDialogProps,
  type LearnGenerateCourseOptions,
} from "./LearnGenerateCourseDialog";
import type { LearnGenerateCourseSpec } from "./learnTutor.logic";

type OnGenerate = (spec: LearnGenerateCourseSpec, options?: LearnGenerateCourseOptions) => void;

function Harness(
  props: Partial<Omit<LearnGenerateCourseDialogProps, "open" | "onOpenChange">> & {
    readonly onGenerate: OnGenerate;
  },
) {
  const [open, setOpen] = useState(true);
  return (
    <SharedTooltipProvider>
      <output aria-label="Dialog state">{open ? "open" : "closed"}</output>
      <LearnGenerateCourseDialog
        open={open}
        onOpenChange={setOpen}
        hasExistingCourse={false}
        canGenerate
        canDiscoverApps={false}
        {...props}
      />
    </SharedTooltipProvider>
  );
}

const PRACTITIONER_RESULT = {
  type: "t3-learn:result",
  passed: true,
  summary: "Wrote a live formula for what is left over (900).",
  criteria: [
    { label: "Solved it", passed: true },
    { label: "First try", passed: true },
    { label: "No hint needed", passed: true },
  ],
};

function appRows() {
  return [...document.querySelectorAll("[aria-label='Apps you can learn'] li")].map(
    (row) => row.textContent ?? "",
  );
}

function starterFrame() {
  return document.querySelector<HTMLIFrameElement>(
    "[data-testid=learn-starter] iframe[data-testid=learn-interactive-html-frame]",
  );
}

async function playStarter(result: unknown) {
  await expect.poll(() => starterFrame()).not.toBeNull();
  const frame = starterFrame()!;
  await userEvent.click(frame);
  await act(() => {
    window.dispatchEvent(
      new MessageEvent("message", { source: frame.contentWindow, data: result }),
    );
  });
  await userEvent.click(page.getByRole("button", { name: "Record result" }));
}

describe("LearnGenerateCourseDialog", () => {
  it("launches a verified course even without an AI provider", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    const launch = vi.fn(async () => true);
    await using screen = await render(
      <Harness
        onGenerate={onGenerate}
        canGenerate={false}
        providerStatus="missing"
        onLaunchBlueprint={launch}
      />,
    );
    await userEvent.fill(page.getByLabelText("What do you already know? (optional)"), "TypeScript");
    await userEvent.click(page.getByText("10h"));
    await userEvent.click(page.getByRole("button", { name: /Start TypeScript → Go/ }));
    expect(launch).toHaveBeenCalledWith(
      expect.objectContaining({ id: "ts-to-go-ai-review" }),
      expect.objectContaining({
        weeklyHours: 10,
        priorBackground: "TypeScript",
        inferredLevel: "intermediate",
      }),
    );
    expect(onGenerate).not.toHaveBeenCalled();
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
  });
  it("sends the chosen diagnostic and inferred level with the custom brief", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    await using screen = await render(<Harness onGenerate={onGenerate} />);
    await userEvent.fill(
      page.getByLabelText("What do you want to master or build?"),
      "Go services",
    );
    await userEvent.fill(page.getByLabelText("What do you already know? (optional)"), "JavaScript");
    await userEvent.click(page.getByRole("button", { name: "Custom course" }));
    await userEvent.click(page.getByRole("radio", { name: "false", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Generate Course" }));
    expect(onGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        level: "intermediate",
        weeklyHours: 5,
        diagnosticSummary: expect.stringContaining("false"),
      }),
      undefined,
    );
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
  });
});

describe("LearnGenerateCourseDialog design practice", () => {
  const practiceKey = "heurel.learn.designPractice.v1";
  const freshPractice = () => {
    localStorage.removeItem(practiceKey);
    return { [Symbol.dispose]: () => localStorage.removeItem(practiceKey) };
  };

  const heading = (name: string) => page.getByRole("heading", { name, exact: true });

  it("runs novice practice to Figma and Done without a provider", async () => {
    using _practice = freshPractice();
    const onConnectProvider = vi.fn();
    await using screen = await render(
      <Harness
        onGenerate={vi.fn<OnGenerate>()}
        canGenerate={false}
        providerStatus="missing"
        onConnectProvider={onConnectProvider}
      />,
    );

    await userEvent.click(page.getByRole("button", { name: /New to UI\/UX or Figma\?/ }));
    await expect.element(heading("Design your first button")).toHaveFocus();
    await expect.element(page.getByText(/^“OK” doesn’t say what a tap will do/)).toBeVisible();

    page.getByRole("button", { name: "Explore Figma" }).element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(heading("Try your design in Figma")).toHaveFocus();
    expect(document.body.textContent).not.toContain("Plan a custom course");
    await expect
      .element(page.getByText(/A custom course needs a connected AI provider/))
      .toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Connect an AI provider" }))
      .toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Back to practice" }));
    await expect.element(heading("Design your first button")).toHaveFocus();

    await userEvent.click(page.getByRole("button", { name: "Explore Figma" }));
    await userEvent.click(page.getByRole("button", { name: "Done", exact: true }));
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
    expect(onConnectProvider).not.toHaveBeenCalled();
  });

  it("returns focus to the entry from All courses", async () => {
    using _practice = freshPractice();
    await using screen = await render(<Harness onGenerate={vi.fn<OnGenerate>()} />);
    await userEvent.click(screen.getByRole("button", { name: /New to UI\/UX or Figma\?/ }));
    await userEvent.click(page.getByRole("button", { name: "All courses" }));
    await expect
      .element(page.getByRole("button", { name: /Resume UI\/UX practice|New to UI\/UX/ }))
      .toHaveFocus();
  });

  it("plans a custom course from Figma and focuses its title", async () => {
    using _practice = freshPractice();
    await using screen = await render(<Harness onGenerate={vi.fn<OnGenerate>()} />);
    await userEvent.click(screen.getByRole("button", { name: /New to UI\/UX or Figma\?/ }));
    await userEvent.click(page.getByRole("button", { name: "Explore Figma" }));
    await userEvent.click(page.getByRole("button", { name: "Plan a custom course" }));
    await expect
      .element(heading("Beginner UI/UX in Figma (design a mobile checkout screen)"))
      .toHaveFocus();
    await expect.element(page.getByRole("button", { name: "Generate Course" })).toBeEnabled();
  });
});

const EXCEL: LearnDiscoveredApp = {
  appId: "excel",
  displayName: "Microsoft Excel",
  surface: "desktop-app",
  installed: true,
  open: true,
  version: "16.0",
  windowId: "window:42",
  windowTitle: "Budget.xlsx - Excel",
  appName: "EXCEL",
};
const BLENDER: LearnDiscoveredApp = {
  appId: "blender",
  displayName: "Blender",
  surface: "desktop-app",
  installed: true,
  open: false,
};

describe("LearnGenerateCourseDialog Coach me on what's open", () => {
  it("scans only on click and lists open apps first with their window title", async () => {
    const discoverApps = vi.fn(async (): Promise<ReadonlyArray<LearnDiscoveredApp>> => [
      BLENDER,
      EXCEL,
    ]);
    await using screen = await render(
      <Harness onGenerate={vi.fn<OnGenerate>()} canDiscoverApps discoverApps={discoverApps} />,
    );

    await expect
      .element(screen.getByRole("button", { name: "Coach me on what's open" }))
      .toBeVisible();
    expect(discoverApps).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Coach me on what's open" }));
    expect(discoverApps).toHaveBeenCalledOnce();
    await expect.element(page.getByRole("list", { name: "Apps you can learn" })).toBeVisible();
    await expect
      .poll(appRows)
      .toEqual([
        expect.stringContaining("Microsoft Excel 16.0Budget.xlsx - ExcelOpen"),
        expect.stringContaining("BlenderInstalled"),
      ]);
  });

  it("resumes the workspace's course when its app is picked", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    const onResumeCourse = vi.fn();
    await using screen = await render(
      <Harness
        onGenerate={onGenerate}
        canDiscoverApps
        discoverApps={async () => [EXCEL]}
        existingCourse={{ title: "Excel basics", targetApp: "Microsoft Excel" }}
        onResumeCourse={onResumeCourse}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Coach me on what's open" }));
    await userEvent.click(page.getByRole("button", { name: "Resume Excel basics" }));
    expect(onResumeCourse).toHaveBeenCalledOnce();
    expect(onGenerate).not.toHaveBeenCalled();
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
  });

  it("prefills the course from the picked app and locks onto its open window", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    await using screen = await render(
      <Harness onGenerate={onGenerate} canDiscoverApps discoverApps={async () => [EXCEL]} />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Coach me on what's open" }));
    await userEvent.click(page.getByRole("button", { name: "Learn Microsoft Excel" }));
    await expect.element(page.getByTestId("learn-starter")).toBeVisible();
    expect(starterFrame()?.srcdoc).toContain("Budget grid");
    await playStarter({
      ...PRACTITIONER_RESULT,
      criteria: [
        { label: "Solved it", passed: true },
        { label: "First try", passed: false },
        { label: "No hint needed", passed: true },
      ],
    });

    await expect.poll(() => onGenerate.mock.calls.length).toBe(1);
    expect(onGenerate).toHaveBeenCalledWith(
      expect.objectContaining({
        topic: "Microsoft Excel",
        outcome: "Get productive in Microsoft Excel",
        learnerClass: "switcher",
        surface: "desktop-app",
        appId: "excel",
        version: "16.0",
      }),
      {
        newFolder: false,
        targetLock: {
          windowId: "window:42",
          appName: "EXCEL",
          windowTitleContains: "Budget.xlsx - Excel",
        },
      },
    );
  });

  it("says so when the scan fails and lets the learner retry", async () => {
    const discoverApps = vi
      .fn<() => Promise<ReadonlyArray<LearnDiscoveredApp>>>()
      .mockRejectedValueOnce(new Error("bridge closed"))
      .mockResolvedValueOnce([BLENDER]);
    await using screen = await render(
      <Harness onGenerate={vi.fn<OnGenerate>()} canDiscoverApps discoverApps={discoverApps} />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Coach me on what's open" }));
    await expect.element(page.getByText("Could not look for apps on this computer.")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.poll(appRows).toEqual([expect.stringContaining("Blender")]);
    expect(discoverApps).toHaveBeenCalledTimes(2);
  });
});
