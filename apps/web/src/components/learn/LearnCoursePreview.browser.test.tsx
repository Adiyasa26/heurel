import { expect, it } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import "../../index.css";
import { LearnCoursePreview } from "./LearnCoursePreview";

it("updates the studio with the brief and keeps the selected route across views", async () => {
  await using screen = await render(
    <LearnCoursePreview state={{ depth: "quick", goal: "Watercolors" }} />,
  );
  const nodes = () => screen.container.querySelectorAll(".learn-course-preview-node");
  const paths = () => screen.container.querySelectorAll(".learn-course-preview-paths button");
  const button = (name: string) => screen.getByRole("button", { name, exact: true });
  const route = () =>
    Array.from(
      screen.container.querySelectorAll('.learn-course-preview-node[data-active="true"]'),
      (node) => node.getAttribute("data-node"),
    );

  expect(nodes()).toHaveLength(5);
  expect(paths()).toHaveLength(1);
  await expect.element(screen.getByText("Watercolors")).toBeVisible();
  await expect.element(button("Path")).toHaveAttribute("aria-pressed", "true");
  await expect.element(button("Direct path · ~5 steps")).toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByText("0 of 5 done")).toBeVisible();
  await expect.element(screen.getByText("Open", { exact: true })).toBeVisible();
  await userEvent.click(button("2. Practice"));
  await expect.element(screen.getByText("Practice", { exact: true })).toBeVisible();
  await userEvent.click(button("Graph"));
  expect(nodes()).toHaveLength(5);
  await expect.element(screen.getByText("0/5")).toBeVisible();

  const brief = {
    title: "Painting outdoors",
    background: "Pencil sketches",
    outcome: "A landscape",
    weeklyHours: 5,
    include: ["Mixing colors"],
    exclude: ["Portraits"],
    includeExercises: false,
    tool: "Krita",
    toolFamiliarity: "never",
    toolInstalled: false,
  } as const;
  await screen.rerender(<LearnCoursePreview state={brief} />);
  expect(nodes()).toHaveLength(10);
  expect(paths()).toHaveLength(2);
  expect(screen.container.querySelectorAll('[data-kind="practice"]')).toHaveLength(0);
  for (const label of [
    "Painting outdoors",
    "From: Pencil sketches",
    "A landscape",
    "5h/wk · ~4 weeks",
    "Mixing colors",
    "Portraits",
    "Krita",
    "Includes setup",
    "Filters",
    "Graph settings",
    "0/10",
  ]) {
    await expect.element(screen.getByText(label)).toBeVisible();
  }
  await userEvent.click(button("Path"));
  expect(nodes()).toHaveLength(7);
  await userEvent.click(button("Core focus"));
  expect(nodes()).toHaveLength(6);
  await expect.element(screen.getByText("0 of 6 done")).toBeVisible();
  await expect.element(button("6. Capstone")).toBeVisible();
  await expect.element(screen.getByText("A landscape")).toBeVisible();

  await screen.rerender(
    <LearnCoursePreview
      state={{
        ...brief,
        depth: "deep",
        includeExercises: true,
        weeklyHours: 10,
        toolInstalled: true,
      }}
    />,
  );
  expect(paths()).toHaveLength(4);
  await expect.element(screen.getByText("Includes setup")).not.toBeInTheDocument();
  await expect.element(screen.getByText("10h/wk · ~4 weeks")).toBeVisible();
  await expect.element(button("Recommended path")).toHaveAttribute("aria-pressed", "true");
  const recommended = route();
  await userEvent.click(button("Practice focus"));
  expect(route()).not.toEqual(recommended);
  const focus = route();
  expect(nodes()).toHaveLength(focus.length);
  await userEvent.click(button("Graph"));
  expect(nodes()).toHaveLength(17);
  expect(route()).toEqual(focus);
  expect(screen.container.querySelectorAll('line[data-active="true"]')).toHaveLength(
    focus.length - 1,
  );
  await expect.element(screen.getByText("0/17")).toBeVisible();
  await userEvent.click(button("Deep mastery"));
  expect(route()).not.toEqual(focus);
  await userEvent.click(button("Path"));
  await expect.element(button("Deep mastery")).toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByText("0 of 9 done")).toBeVisible();
  await userEvent.click(button("Foundations"));
  await expect.element(screen.getByText("0 of 7 done")).toBeVisible();

  await screen.rerender(<LearnCoursePreview state={{ depth: "quick" }} />);
  await expect.element(button("Direct path · ~5 steps")).toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByText("A landscape")).not.toBeInTheDocument();
});
