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

describe("LearnGenerateCourseDialog outcome funnel", () => {
  it("shows four outcome lenses and eight static chips without calling a model", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    const discoverApps = vi.fn(async (): Promise<ReadonlyArray<LearnDiscoveredApp>> => []);
    await using _screen = await render(
      <Harness onGenerate={onGenerate} discoverApps={discoverApps} />,
    );

    await expect
      .element(page.getByRole("heading", { name: "What do you want to be able to do?" }))
      .toBeVisible();
    for (const lens of [
      "Earn on the side",
      "Level up my career",
      "Make something",
      "Understand a subject",
    ]) {
      await expect.element(page.getByRole("region", { name: lens })).toBeVisible();
    }
    for (const chip of [
      "Bookkeeping for clients",
      "Websites for clients",
      "Business reports with SQL",
      "Financial models in spreadsheets",
      "3D models in Blender",
      "App screens in Figma",
      "Slope and rates of change",
      "3D coordinates and vectors",
    ]) {
      await expect.element(page.getByRole("button", { name: chip })).toBeVisible();
    }
    await expect.element(page.getByRole("button", { name: "I know what I want" })).toBeVisible();
    // Browsers have no app discovery, so the desktop-only action stays hidden.
    await expect
      .element(page.getByRole("button", { name: "Coach me on what's open" }))
      .not.toBeInTheDocument();
    expect(onGenerate).not.toHaveBeenCalled();
    expect(discoverApps).not.toHaveBeenCalled();
  });

  it("plays the starter and generates with the outcome and learner class it yields", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    await using screen = await render(<Harness onGenerate={onGenerate} />);

    await userEvent.click(page.getByRole("button", { name: "Bookkeeping for clients" }));
    await expect.poll(() => starterFrame()?.srcdoc ?? "").toContain("Budget grid");
    expect(onGenerate).not.toHaveBeenCalled();

    await playStarter(PRACTITIONER_RESULT);
    await expect.poll(() => onGenerate.mock.calls.length).toBe(1);
    expect(onGenerate).toHaveBeenCalledWith(
      {
        topic: "Bookkeeping and budgets in spreadsheets for freelance clients",
        level: "beginner",
        size: "standard",
        includeExercises: true,
        mode: "create",
        outcome: "Bookkeeping for clients",
        learnerClass: "practitioner",
        surface: "desktop-app",
        appId: "excel",
      },
      { newFolder: false },
    );
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
  });

  it("writes a skipped starter into a new folder when the workspace already has a course", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    await using _screen = await render(<Harness hasExistingCourse onGenerate={onGenerate} />);

    await userEvent.click(page.getByRole("button", { name: "Slope and rates of change" }));
    await expect.poll(() => starterFrame()?.srcdoc ?? "").toContain("Slope: hit both dots");
    await userEvent.click(page.getByRole("button", { name: "Skip warm-up" }));
    expect(onGenerate).toHaveBeenCalledExactlyOnceWith(
      expect.not.objectContaining({ learnerClass: expect.anything() }),
      { newFolder: true },
    );
    expect(onGenerate.mock.calls[0]?.[0]).toMatchObject({
      outcome: "Slope and rates of change",
      surface: "concept",
      mode: "create",
    });
  });

  it("asks to connect a provider instead of failing silently when none is set up", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    const onConnectProvider = vi.fn();
    await using screen = await render(
      <Harness
        onGenerate={onGenerate}
        providerStatus="missing"
        onConnectProvider={onConnectProvider}
      />,
    );

    await userEvent.click(page.getByRole("button", { name: "Business reports with SQL" }));
    await playStarter({ ...PRACTITIONER_RESULT, summary: "Counted 3 Berlin orders over 50." });

    const callout = page.getByTestId("learn-connect-provider");
    await expect
      .element(callout.getByText("Connect an AI provider to generate your custom roadmap"))
      .toBeVisible();
    expect(onGenerate).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Open provider settings" }));
    expect(onConnectProvider).toHaveBeenCalledOnce();
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
  });

  it("keeps the custom topic form one click away and submits its spec", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    await using screen = await render(<Harness onGenerate={onGenerate} />);

    await userEvent.click(page.getByRole("button", { name: "I know what I want" }));
    const generate = page.getByRole("button", { name: "Generate Course" });
    await expect.element(generate).toBeDisabled();
    await expect
      .element(page.getByRole("group", { name: "What to do with the existing course" }))
      .not.toBeInTheDocument();

    await userEvent.fill(page.getByLabelText("What do you want to learn?"), "Rust ownership");
    await userEvent.click(page.getByRole("button", { name: "Advanced" }));
    await userEvent.click(page.getByRole("button", { name: "Deep" }));
    await userEvent.fill(
      page.getByLabelText("What do you already know? (optional)"),
      "  Built a few CLIs  ",
    );
    await userEvent.click(
      page.getByRole("switch", { name: "Include hands-on exercises and automated checks" }),
    );
    await userEvent.click(generate);

    expect(onGenerate).toHaveBeenCalledExactlyOnceWith(
      {
        topic: "Rust ownership",
        level: "advanced",
        size: "deep",
        background: "Built a few CLIs",
        includeExercises: false,
        mode: "create",
      },
      undefined,
    );
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
  });

  it("expands or replaces an existing course from the custom form, and Back returns to outcomes", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    await using _screen = await render(<Harness hasExistingCourse onGenerate={onGenerate} />);

    await userEvent.click(page.getByRole("button", { name: "I know what I want" }));
    await userEvent.click(page.getByRole("button", { name: "Back" }));
    await expect.element(page.getByRole("button", { name: "I know what I want" })).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "I know what I want" }));
    await userEvent.fill(page.getByLabelText("What do you want to learn?"), "Go concurrency");
    await userEvent.click(page.getByRole("button", { name: "Generate Course" }));
    expect(onGenerate).toHaveBeenLastCalledWith(
      expect.objectContaining({ topic: "Go concurrency", level: "intermediate", mode: "expand" }),
      undefined,
    );
  });

  it("blocks the custom form without a provider and links to Settings", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    await using _screen = await render(
      <Harness onGenerate={onGenerate} providerStatus="missing" onConnectProvider={() => {}} />,
    );

    await userEvent.click(page.getByRole("button", { name: "I know what I want" }));
    await userEvent.fill(page.getByLabelText("What do you want to learn?"), "Go concurrency");
    await expect.element(page.getByRole("button", { name: "Generate Course" })).toBeDisabled();
    await expect
      .element(page.getByText("Connect an AI provider to generate your custom roadmap"))
      .toBeVisible();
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
    await using _screen = await render(
      <Harness onGenerate={vi.fn<OnGenerate>()} canDiscoverApps discoverApps={discoverApps} />,
    );

    await expect
      .element(page.getByRole("button", { name: "Coach me on what's open" }))
      .toBeVisible();
    expect(discoverApps).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Coach me on what's open" }));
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

    await userEvent.click(page.getByRole("button", { name: "Coach me on what's open" }));
    await userEvent.click(page.getByRole("button", { name: "Resume Excel basics" }));
    expect(onResumeCourse).toHaveBeenCalledOnce();
    expect(onGenerate).not.toHaveBeenCalled();
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
  });

  it("prefills the course from the picked app and locks onto its open window", async () => {
    const onGenerate = vi.fn<OnGenerate>();
    await using _screen = await render(
      <Harness onGenerate={onGenerate} canDiscoverApps discoverApps={async () => [EXCEL]} />,
    );

    await userEvent.click(page.getByRole("button", { name: "Coach me on what's open" }));
    await userEvent.click(page.getByRole("button", { name: "Learn Microsoft Excel" }));
    await expect.poll(() => starterFrame()?.srcdoc ?? "").toContain("Budget grid");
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
    await using _screen = await render(
      <Harness onGenerate={vi.fn<OnGenerate>()} canDiscoverApps discoverApps={discoverApps} />,
    );

    await userEvent.click(page.getByRole("button", { name: "Coach me on what's open" }));
    await expect.element(page.getByText("Could not look for apps on this computer.")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Try again" }));
    await expect.poll(appRows).toEqual([expect.stringContaining("Blender")]);
    expect(discoverApps).toHaveBeenCalledTimes(2);
  });
});
