import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { ProjectReadFileResult } from "@heurel/contracts/project";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { FileSaveTarget } from "../files/fileSaveSessions";
import { SharedTooltipProvider } from "../ui/shared-tooltip";

const state = vi.hoisted(() => ({
  writable: true,
  file: null as ProjectReadFileResult | null,
  flush: vi.fn<(target: FileSaveTarget) => Promise<boolean>>(async () => true),
}));

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => state.writable,
}));
vi.mock(import("../files/projectFilesQueryState"), async (original) => ({
  ...(await original()),
  useProjectFileQuery: () => ({
    data: state.file,
    error: null,
    isPending: false,
    readError: null,
    isNotFile: false,
    isFile: state.file !== null,
    changedOnDisk: false,
    isOverwriting: false,
    refresh: () => {},
  }),
}));
vi.mock(import("../files/fileSaveSessions"), async (original) => ({
  ...(await original()),
  useFileSaveSession: () => {},
  flushFileSaveSession: state.flush,
}));
vi.mock(import("~/hooks/useTheme"), async (original) => ({
  ...(await original()),
  useTheme: () => ({ resolvedTheme: "dark" }) as never,
  useRenderedAppearance: () => "dark",
}));

import { LearnExerciseEditor, type LearnExerciseEditorProps } from "./LearnExerciseEditor";

const ENVIRONMENT = EnvironmentId.make("learn-editor");
const EXERCISE = "exercises/type-narrowing.ts";

function setup(options: { writable?: boolean } = {}) {
  state.writable = options.writable ?? true;
  state.file = {
    relativePath: EXERCISE,
    contents: "export const answer = 42;\n",
    byteLength: 26,
    truncated: false,
  };
  state.flush.mockReset().mockResolvedValue(true);
}

function editor(props: Partial<LearnExerciseEditorProps> = {}) {
  return (
    <SharedTooltipProvider>
      <div className="flex h-96 w-[48rem]">
        <LearnExerciseEditor
          environmentId={ENVIRONMENT}
          cwd="/workspace"
          relativePath={EXERCISE}
          exercisePath={EXERCISE}
          hasCheck
          canRunCheck
          runningCheck={false}
          onClose={() => {}}
          {...props}
        />
      </div>
    </SharedTooltipProvider>
  );
}

describe("LearnExerciseEditor", () => {
  it("saves before checking from the button and from Mod+S", async () => {
    setup();
    const onSaveAndCheck = vi.fn();
    const onClose = vi.fn();
    await using screen = await render(editor({ onSaveAndCheck, onClose }));

    await expect.element(screen.getByText("Saved")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Save & Check" }));
    await vi.waitFor(() => expect(onSaveAndCheck).toHaveBeenCalledOnce());
    expect(state.flush).toHaveBeenCalledExactlyOnceWith({
      environmentId: ENVIRONMENT,
      cwd: "/workspace",
      relativePath: EXERCISE,
    });

    await userEvent.keyboard("{Control>}s{/Control}");
    await vi.waitFor(() => expect(onSaveAndCheck).toHaveBeenCalledTimes(2));
    expect(state.flush).toHaveBeenCalledTimes(2);

    state.flush.mockResolvedValue(false);
    await userEvent.keyboard("{Control>}s{/Control}");
    await vi.waitFor(() => expect(state.flush).toHaveBeenCalledTimes(3));
    expect(onSaveAndCheck).toHaveBeenCalledTimes(2);

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("offers a plain Save without a check, and a way back from another file", async () => {
    setup();
    const onOpenExerciseFile = vi.fn();
    await using screen = await render(
      editor({ relativePath: "notes.md", hasCheck: false, onOpenExerciseFile }),
    );

    await expect.element(screen.getByRole("button", { name: "Save", exact: true })).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Save & Check" }))
      .not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Back to exercise" }));
    expect(onOpenExerciseFile).toHaveBeenCalledOnce();
  });

  it("shows a read-only file without save actions on a connection that cannot write", async () => {
    setup({ writable: false });
    await using screen = await render(editor({ onSaveAndCheck: vi.fn() }));

    await expect.element(screen.getByText("Read-only")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /^Save/ })).not.toBeInTheDocument();
  });
});
