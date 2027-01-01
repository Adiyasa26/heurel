import { CommandId, EnvironmentId, ThreadId } from "@heurel/contracts/baseSchemas";
import type {
  LearnDraft,
  LearnLibraryCourse,
  LearnRenameCourseInput,
  LearnShelf,
} from "@heurel/contracts/learn";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "../../index.css";
import type { LearnCallResult, LearnLibraryRpcClient } from "../../rpc/learn";
import { act, render } from "../../../test/render";
import { LearnLibraryContext, useLearnLibrary, useLearnShelf } from "./useLearnLibrary";
import { LearnBookcase } from "./LearnBookcase";
import { LearnLibraryCollection } from "./LearnLibraryCollection";
import { undoLatestThreadAction } from "~/hooks/showThreadUndoNotice";
import { groupCourses } from "./learnLibrary.logic";

const courses: LearnLibraryCourse[] = ["Music", "Drawing", "Geometry"].map((title) => ({
  courseUid: title,
  courseId: title,
  courseIdSource: "authored",
  title,
  workspaceRoot: "/study/" + title,
  edition: 1,
  status: "active",
  progress: { mastered: 1, total: 4 },
  authoringThreadIds: [],
}));
const unsent: LearnDraft = {
  id: "unsent",
  revision: 3,
  phase: "drafting",
  unsentTopic: "i want to learn pottery",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  sources: [],
  linkedCourses: [],
};
function Library({
  rename,
  updateShelf,
  drafts = [],
  archived = [],
  query = "",
  draftActions,
  sidebar,
}: {
  archived?: LearnLibraryCourse[];
  query?: string;
  sidebar?: boolean;
  drafts?: LearnDraft[];
  draftActions?: Pick<LearnLibraryRpcClient, "deleteDraft" | "ensureDraft">;
  rename?: (input: LearnRenameCourseInput) => void;
  updateShelf?: LearnLibraryRpcClient["updateShelf"];
}) {
  const studio = useLearnLibrary(EnvironmentId.make("study"));
  const order = useLearnShelf(
    studio.environmentId,
    undefined,
    updateShelf ?? studio.actions.updateShelf,
  );
  const value: typeof studio = {
    ...studio,
    ...order,
    groups: groupCourses([...courses, ...archived]),
    drafts,
    permissions: {
      ...studio.permissions,
      canRenameCourse: true,
      canUpdateShelf: true,
      canChangeIdeas: true,
      canDeleteDraft: true,
    },
    actions: {
      ...studio.actions,
      getDraft: async ({ draftId }) => ({
        ok: true,
        data: drafts.find((draft) => draft.id === draftId) ?? null,
      }),
      ...draftActions,
      renameCourse: async (input) => {
        rename?.(input);
        return { ok: true, data: courses[0]! };
      },
    },
  };
  return (
    <LearnLibraryContext value={value}>
      {sidebar ? (
        <LearnLibraryCollection query="" activeWorkspaceRoot={null} activeDraftId={null} />
      ) : (
        <LearnBookcase studio={value} query={query} current={null} />
      )}
    </LearnLibraryContext>
  );
}
it("renames the selected book through its context menu and refuses an empty name", async () => {
  const rename = vi.fn();
  await using screen = await render(<Library rename={rename} />);
  await userEvent.click(screen.getByRole("button", { name: "Options for Music" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Rename" }));
  const input = page.getByRole("textbox", { name: "Title" });
  await userEvent.fill(input, "  ");
  await expect.element(page.getByRole("button", { name: "Save" })).toBeDisabled();
  await userEvent.fill(input, "Jazz");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(rename).toHaveBeenCalledWith({ courseUid: "Music", title: "Jazz" }),
  );
});
it("discards an unsent draft at once from its close button or right-click, with undo", async () => {
  const deleteDraft = vi.fn(async () => ({ ok: true, data: undefined }) as never);
  const ensureDraft = vi.fn(async () => ({ ok: true, data: unsent }) as const);
  await using screen = await render(
    <Library drafts={[unsent]} draftActions={{ deleteDraft, ensureDraft }} />,
  );
  await expect
    .element(screen.getByRole("button", { name: "Options for i want to learn pottery" }))
    .not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Discard i want to learn pottery" }));
  await vi.waitFor(() => expect(deleteDraft).toHaveBeenCalledWith({ draftId: "unsent" }));
  await vi.waitFor(() => expect(undoLatestThreadAction()).toBe(true));
  await vi.waitFor(() =>
    expect(ensureDraft).toHaveBeenCalledWith({
      draftId: "unsent",
      unsentTopic: "i want to learn pottery",
    }),
  );

  await userEvent.click(screen.getByRole("button", { name: "i want to learn pottery, draft" }), {
    button: "right",
  });
  await expect.poll(() => page.getByRole("menuitem").elements().length).toBe(1);
  await userEvent.click(page.getByRole("menuitem", { name: "Discard draft" }));
  await vi.waitFor(() => expect(deleteDraft).toHaveBeenCalledTimes(2));
});
it("opens and closes the sidebar's drawers by click or pull, leaving each ajar and the empty ones out of sight", async () => {
  localStorage.clear();
  const drafts = [unsent];
  await using screen = await render(
    <div style={{ width: 240 }}>
      <Library sidebar drafts={drafts} />
    </div>,
  );
  const front = (name: RegExp) => screen.getByRole("button", { name });
  const height = (name: RegExp) =>
    document.getElementById(front(name).element().getAttribute("aria-controls")!)!.offsetHeight;
  await expect.element(front(/^Drafts/)).toHaveAttribute("aria-expanded", "true");
  await expect.element(front(/^In progress/)).not.toBeInTheDocument();
  await userEvent.click(front(/^Drafts/));
  await userEvent.click(front(/^Courses/));
  await expect.poll(() => height(/^Drafts/)).toBe(27);
  await expect.poll(() => height(/^Courses/)).toBeLessThan(40);
  expect(height(/^Courses/)).toBeGreaterThan(20);
  await screen.rerender(
    <div style={{ width: 240 }}>
      <Library
        sidebar
        drafts={[
          ...drafts,
          { ...unsent, id: "busy", unsentTopic: undefined, phase: "generating" },
          {
            ...unsent,
            id: "paused",
            title: "Pottery",
            unsentTopic: undefined,
            lastAttempt: {
              attemptId: "first",
              attemptNumber: 1,
              revision: 2,
              threadId: ThreadId.make("tutor"),
              commandId: CommandId.make("create"),
              startedAt: unsent.createdAt,
              pausedAt: unsent.updatedAt,
              outcome: "interrupted",
            },
          },
        ]}
      />
    </div>,
  );
  await expect.element(front(/^In progress\s*2$/)).toBeVisible();
  await expect.element(screen.getByText("Paused")).toBeVisible();
  await userEvent.click(front(/^In progress/));
  await userEvent.hover(front(/^Courses/));
  await expect.poll(() => height(/^In progress/)).toBe(27);

  const pull = (by: number) => {
    const button = front(/^Courses/).element();
    const { left, bottom } = button.getBoundingClientRect();
    const at = (clientY: number) => ({
      bubbles: true,
      pointerId: 1,
      pointerType: "mouse",
      clientX: left + 9,
      clientY,
    });
    using _capture = vi.spyOn(button, "setPointerCapture").mockImplementation(() => {});
    button.dispatchEvent(new PointerEvent("pointerdown", at(bottom - 9)));
    button.dispatchEvent(new PointerEvent("pointermove", at(bottom - 9 + by)));
    button.dispatchEvent(new PointerEvent("pointerup", at(bottom - 9 + by)));
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  };
  await act(() => pull(12));
  await expect.element(front(/^Courses/)).toHaveAttribute("aria-expanded", "false");
  await act(() => pull(60));
  await expect.element(front(/^Courses/)).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => height(/^Courses/)).toBeGreaterThan(80);
  localStorage.clear();
});
it("keeps archived courses out of reach until their doors open, or a search finds one", async () => {
  const archived = [
    { ...courses[0]!, courseUid: "Sudoku", title: "Sudoku", status: "archived" },
  ].map((course) => ({ ...course, workspaceRoot: "/study/Sudoku", status: "archived" as const }));
  await using screen = await render(<Library archived={archived} />);
  const doors = screen.getByRole("button", { name: "Archived (1)" });
  const book = screen.getByRole("button", { name: "Sudoku", exact: true });
  const height = () => screen.getByTestId("learn-bookcase").element().clientHeight;
  await expect.element(doors).toHaveAttribute("aria-expanded", "false");
  const isReachable = () => !book.element().closest("[inert]");
  expect(isReachable()).toBe(false);
  const shut = height();
  (doors.element() as HTMLElement).focus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(isReachable).toBe(true);
  expect(height()).toBe(shut);
  (book.element() as HTMLElement).focus();
  await userEvent.click(
    screen.container.querySelector<HTMLElement>(".learn-cupboard + * .learn-case-plate")!,
  );
  await expect.poll(isReachable).toBe(false);
  await expect.element(doors).toHaveFocus();
  await screen.rerender(<Library archived={archived} query="sud" />);
  await expect.poll(isReachable).toBe(true);
});
it("reorders by keyboard without opening a course and reports a refused arrangement", async () => {
  const pending = Promise.withResolvers<LearnCallResult<LearnShelf>>();
  const updateShelf = vi
    .fn<LearnLibraryRpcClient["updateShelf"]>()
    .mockReturnValueOnce(pending.promise);
  await using screen = await render(<Library updateShelf={updateShelf} />);
  const book = screen.getByRole("button", { name: "Music", exact: true });
  await expect.element(book).toBeVisible();
  (book.element() as HTMLElement).focus();
  await userEvent.keyboard("[Space]");
  await expect.element(book).toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("{ArrowRight}");
  await expect.element(page.getByText("Music, position 2 of 3.")).toBeInTheDocument();
  await userEvent.keyboard("[Space]");

  const firstBook = () =>
    screen.container.querySelector('[data-slot="learn-book"]')?.getAttribute("aria-label");
  await vi.waitFor(() => expect(firstBook()).toBe("Drawing"));
  expect(updateShelf).toHaveBeenCalledWith({
    _tag: "Arrange",
    keys: ["Drawing", "Music", "Geometry"],
  });
  await act(() => pending.resolve({ ok: false, code: "conflict", message: "" }));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(firstBook()).toBe("Music");
});
