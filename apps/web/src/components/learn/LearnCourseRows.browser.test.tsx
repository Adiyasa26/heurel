import { EnvironmentId } from "@heurel/contracts/baseSchemas";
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
import { LearnCourseRows } from "./LearnCourseRows";
import { undoLatestThreadAction } from "~/hooks/showThreadUndoNotice";
import { groupCourses } from "./learnLibrary.logic";
import { useLearnHome } from "./useLearnHome";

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
function Rows({ studio }: { studio: ReturnType<typeof useLearnLibrary> }) {
  return (
    <LearnCourseRows studio={studio} home={useLearnHome(studio, true)} query="" archived={false} />
  );
}
function Library({
  rename,
  updateShelf,
  drafts = [],
  draftActions,
}: {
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
    groups: groupCourses(courses),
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
      <Rows studio={value} />
    </LearnLibraryContext>
  );
}
it("renames the selected course through its context menu and refuses an empty name", async () => {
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
it("discards an unsent draft at once from its menu, with undo", async () => {
  const deleteDraft = vi.fn(async () => ({ ok: true, data: undefined }) as never);
  const ensureDraft = vi.fn(async () => ({ ok: true, data: unsent }) as const);
  await using screen = await render(
    <Library drafts={[unsent]} draftActions={{ deleteDraft, ensureDraft }} />,
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Options for i want to learn pottery" }),
  );
  await userEvent.click(page.getByRole("menuitem", { name: "Discard draft" }));
  await vi.waitFor(() => expect(deleteDraft).toHaveBeenCalledWith({ draftId: "unsent" }));
  await vi.waitFor(() => expect(undoLatestThreadAction()).toBe(true));
  await vi.waitFor(() =>
    expect(ensureDraft).toHaveBeenCalledWith({
      draftId: "unsent",
      unsentTopic: "i want to learn pottery",
    }),
  );
});
it("reorders by keyboard without opening a course and reports a refused arrangement", async () => {
  const pending = Promise.withResolvers<LearnCallResult<LearnShelf>>();
  const updateShelf = vi
    .fn<LearnLibraryRpcClient["updateShelf"]>()
    .mockReturnValueOnce(pending.promise);
  await using screen = await render(<Library updateShelf={updateShelf} />);
  const book = screen.getByRole("button", { name: /^Music/ });
  await expect.element(book).toBeVisible();
  (book.element() as HTMLElement).focus();
  await userEvent.keyboard("[Space]");
  await expect.element(book).toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(page.getByText("Music, position 2 of 3.")).toBeInTheDocument();
  await userEvent.keyboard("[Space]");

  const firstBook = () => screen.container.querySelector(".learn-course-row b")?.textContent;
  await vi.waitFor(() => expect(firstBook()).toBe("Drawing"));
  expect(updateShelf).toHaveBeenCalledWith({
    _tag: "Arrange",
    keys: ["Drawing", "Music", "Geometry"],
  });
  await act(() => pending.resolve({ ok: false, code: "conflict", message: "" }));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(firstBook()).toBe("Music");
});
