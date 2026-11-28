import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";

import { LearnGenerateCourseDialog } from "./LearnGenerateCourseDialog";
import type { LearnGenerateCourseSpec } from "./learnTutor.logic";

function Harness(props: {
  readonly hasExistingCourse?: boolean;
  readonly canGenerate?: boolean;
  readonly onGenerate: (spec: LearnGenerateCourseSpec) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <output aria-label="Dialog state">{open ? "open" : "closed"}</output>
      <LearnGenerateCourseDialog
        open={open}
        onOpenChange={setOpen}
        hasExistingCourse={props.hasExistingCourse ?? false}
        canGenerate={props.canGenerate ?? true}
        onGenerate={props.onGenerate}
      />
    </>
  );
}

describe("LearnGenerateCourseDialog", () => {
  it("needs a topic, fills one from a preset, and submits the chosen spec", async () => {
    const onGenerate = vi.fn<(spec: LearnGenerateCourseSpec) => void>();
    await using screen = await render(<Harness onGenerate={onGenerate} />);
    const generate = page.getByRole("button", { name: "Generate Course" });

    await expect.element(page.getByRole("dialog")).toBeVisible();
    await expect.element(generate).toBeDisabled();
    // A new workspace has no course to keep, so there is nothing to choose.
    await expect
      .element(page.getByRole("group", { name: "What to do with the existing course" }))
      .not.toBeInTheDocument();

    await userEvent.click(page.getByRole("button", { name: "React Server Components" }));
    await expect
      .element(page.getByLabelText("What do you want to learn?"))
      .toHaveValue("React Server Components");
    await expect.element(generate).toBeEnabled();

    await userEvent.click(page.getByRole("button", { name: "Advanced" }));
    await userEvent.click(page.getByRole("button", { name: "Deep" }));
    await userEvent.fill(
      page.getByLabelText("What do you already know? (optional)"),
      "  Built a few Next.js apps  ",
    );
    await userEvent.click(
      page.getByRole("switch", { name: "Include hands-on exercises and automated checks" }),
    );
    await userEvent.click(generate);

    expect(onGenerate).toHaveBeenCalledExactlyOnceWith({
      topic: "React Server Components",
      level: "advanced",
      size: "deep",
      background: "Built a few Next.js apps",
      includeExercises: false,
      mode: "create",
    });
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
  });

  it("defaults to intermediate, standard, exercises on, and expanding an existing course", async () => {
    const onGenerate = vi.fn<(spec: LearnGenerateCourseSpec) => void>();
    await using _screen = await render(<Harness hasExistingCourse onGenerate={onGenerate} />);

    await userEvent.fill(
      page.getByLabelText("What do you want to learn?"),
      "Effect-TS fundamentals",
    );
    await userEvent.click(page.getByRole("button", { name: "Generate Course" }));
    expect(onGenerate).toHaveBeenLastCalledWith({
      topic: "Effect-TS fundamentals",
      level: "intermediate",
      size: "standard",
      includeExercises: true,
      mode: "expand",
    });
  });

  it("replaces an existing course when asked", async () => {
    const onGenerate = vi.fn<(spec: LearnGenerateCourseSpec) => void>();
    await using _screen = await render(<Harness hasExistingCourse onGenerate={onGenerate} />);

    await userEvent.fill(page.getByLabelText("What do you want to learn?"), "Rust ownership");
    await userEvent.click(page.getByRole("button", { name: "Replace existing course" }));
    await userEvent.click(page.getByRole("button", { name: "Generate Course" }));
    expect(onGenerate).toHaveBeenLastCalledWith(
      expect.objectContaining({ topic: "Rust ownership", mode: "create" }),
    );
  });

  it("keeps Generate Course disabled without permission, and Cancel closes without submitting", async () => {
    const onGenerate = vi.fn<(spec: LearnGenerateCourseSpec) => void>();
    await using screen = await render(<Harness canGenerate={false} onGenerate={onGenerate} />);

    await userEvent.fill(page.getByLabelText("What do you want to learn?"), "Go concurrency");
    await expect.element(page.getByRole("button", { name: "Generate Course" })).toBeDisabled();
    await userEvent.click(page.getByRole("button", { name: "Cancel" }));
    await expect.element(screen.getByLabelText("Dialog state")).toHaveTextContent("closed");
    expect(onGenerate).not.toHaveBeenCalled();
  });
});
