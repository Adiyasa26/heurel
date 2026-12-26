import { EnvironmentId } from "@heurel/contracts/baseSchemas";
import { LEARN_CHECK_MAX_FILE_BYTES } from "@heurel/contracts/learn";
import type { LearnNodeDocument } from "@heurel/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import type { BoundFileHandle } from "../../lib/browserCapabilities";
import type { LearnCallResult } from "../../rpc/learn";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { LearnFileCheckControl } from "./LearnFileCheckControl";
import type { LearnFileUploadResult } from "./learnFileCheck.logic";

const uploads = vi.hoisted(() => ({
  uploadLearnCheckFile:
    vi.fn<(environmentId: string, file: File) => Promise<LearnFileUploadResult>>(),
  discardLearnCheckUpload: vi.fn<(environmentId: string, attachmentId: string) => void>(),
}));
vi.mock(import("../../lib/learnCheckUpload"), () => uploads);

const environmentId = EnvironmentId.make("environment-learn");

const node: LearnNodeDocument = {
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
  fileCheck: {
    path: "exercises/orders.xlsx",
    assertions: [{ kind: "text-contains", text: "Total" }],
  },
};

const checked: LearnNodeDocument = {
  ...node,
  status: "owned",
  lastCheck: {
    passed: true,
    exitCode: null,
    output: "✓ Total",
    truncated: false,
    usedDirenv: false,
    ranAt: "2026-12-06T00:00:00.000Z",
    verifier: "file",
  },
};

const workbook = (contents: string, name = "orders.xlsx") => new File([contents], name);
const domError = (name: string) => Object.assign(new Error(name), { name });

let nextUpload = 0;

async function renderControl(
  check: (attachmentId: string) => Promise<LearnCallResult<LearnNodeDocument>> = async () => ({
    ok: true,
    data: checked,
  }),
  // Each test renders its own node, so a handle bound by one test never leaks into another.
  slug = `order-totals-${nextUpload}`,
) {
  const checkSpy = vi.fn(check);
  const onChecked = vi.fn<(node: LearnNodeDocument) => void>();
  const screen = await render(
    <SharedTooltipProvider>
      <LearnFileCheckControl
        environmentId={environmentId}
        node={{ ...node, slug }}
        check={checkSpy}
        onChecked={onChecked}
      />
    </SharedTooltipProvider>,
  );
  return { screen, check: checkSpy, onChecked };
}

const uploadedNames = () => uploads.uploadLearnCheckFile.mock.calls.map(([, file]) => file.name);

/** Fresh upload mocks and the page's picker, or none for a browser without one. */
function stubBrowser(
  picker: (() => Promise<ReadonlyArray<BoundFileHandle>>) | undefined,
): Disposable {
  uploads.uploadLearnCheckFile.mockReset();
  uploads.discardLearnCheckUpload.mockReset();
  uploads.uploadLearnCheckFile.mockImplementation(async () => ({
    ok: true,
    attachmentId: `pending_learn-${++nextUpload}`,
  }));
  vi.stubGlobal("showOpenFilePicker", picker);
  return { [Symbol.dispose]: () => void vi.unstubAllGlobals() };
}

describe("LearnFileCheckControl", () => {
  it("shows nothing for a step without a file check", async () => {
    await using _screen = await render(
      <SharedTooltipProvider>
        <LearnFileCheckControl
          environmentId={environmentId}
          node={{ ...node, fileCheck: undefined, checkSpec: { command: "npm test" } }}
          check={vi.fn()}
        />
      </SharedTooltipProvider>,
    );
    await expect
      .element(page.getByRole("button", { name: "Check a file…" }))
      .not.toBeInTheDocument();
  });

  // W8, W8′
  it("binds a picked file, re-reads it on every check, and re-picks a stale one", async () => {
    let version = 1;
    const first: BoundFileHandle = {
      name: "orders.xlsx",
      getFile: vi.fn(async () => {
        if (version > 2) throw domError("NotFoundError");
        return workbook(`v${version}`);
      }),
    };
    const second: BoundFileHandle = { name: "orders.xlsx", getFile: async () => workbook("v3") };
    const replacement: BoundFileHandle = {
      name: "totals.xlsx",
      getFile: async () => workbook("v4", "totals.xlsx"),
    };
    const picker = vi
      .fn<() => Promise<ReadonlyArray<BoundFileHandle>>>()
      .mockResolvedValueOnce([first])
      .mockResolvedValueOnce([second])
      .mockResolvedValueOnce([replacement]);
    using _browser = stubBrowser(picker);
    const { screen, check, onChecked } = await renderControl();
    await using _screen = screen;

    await userEvent.click(page.getByRole("button", { name: "Check a file…" }));
    await expect.element(page.getByRole("button", { name: "Check orders.xlsx" })).toBeVisible();
    expect(onChecked).toHaveBeenCalledWith(checked);

    // Saved again in place: the bound handle is re-read, with no picker.
    version = 2;
    await userEvent.click(page.getByRole("button", { name: "Check orders.xlsx" }));
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    expect(picker).toHaveBeenCalledOnce();

    // Saved by replacing the file: the handle is stale, so the picker opens once more.
    version = 3;
    await userEvent.click(page.getByRole("button", { name: "Check orders.xlsx" }));
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(3));
    expect(picker).toHaveBeenCalledTimes(2);

    await userEvent.click(page.getByRole("button", { name: "Change file" }));
    await expect.element(page.getByRole("button", { name: "Check totals.xlsx" })).toBeVisible();
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(4));

    const contents = await Promise.all(
      uploads.uploadLearnCheckFile.mock.calls.map(([, file]) => file.text()),
    );
    expect(contents).toEqual(["v1", "v2", "v3", "v4"]);
    expect(uploads.discardLearnCheckUpload).toHaveBeenCalledTimes(4);
  });

  // W9
  it("falls back to a file input that fires again for the same file", async () => {
    using _browser = stubBrowser(undefined);
    const { screen, check } = await renderControl();
    await using _screen = screen;
    const input = page.getByLabelText("File to check");

    await userEvent.upload(input, workbook("first"));
    await vi.waitFor(() => expect(check).toHaveBeenCalledOnce());
    await expect.element(input).toHaveValue("");
    await userEvent.upload(input, workbook("edited"));
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));

    expect(uploadedNames()).toEqual(["orders.xlsx", "orders.xlsx"]);
    expect(uploads.discardLearnCheckUpload).toHaveBeenCalledTimes(2);
  });

  // W10
  it("refuses a file over 16 MB inline without uploading it", async () => {
    using _browser = stubBrowser(undefined);
    const { screen, check } = await renderControl();
    await using _screen = screen;

    await userEvent.upload(
      page.getByLabelText("File to check"),
      new File([new Uint8Array(LEARN_CHECK_MAX_FILE_BYTES + 1)], "huge.xlsx"),
    );
    await expect.element(page.getByText("Files over 16 MB cannot be checked.")).toBeVisible();
    expect(uploads.uploadLearnCheckFile).not.toHaveBeenCalled();
    expect(check).not.toHaveBeenCalled();
  });

  it("releases the upload and says why when the check fails", async () => {
    using _browser = stubBrowser(undefined);
    const { screen, onChecked } = await renderControl(async () => ({
      ok: false,
      code: "unavailable",
      message: "The server went away.",
    }));
    await using _screen = screen;

    await userEvent.upload(page.getByLabelText("File to check"), workbook("cells"));
    await expect.element(page.getByText("The server went away.")).toBeVisible();
    expect(uploads.discardLearnCheckUpload).toHaveBeenCalledWith(
      environmentId,
      `pending_learn-${nextUpload}`,
    );
    expect(onChecked).not.toHaveBeenCalled();
  });

  it("asks for a server update only when the server graded the workspace path", async () => {
    using _browser = stubBrowser(undefined);
    const missed = (output: string): LearnNodeDocument => ({
      ...checked,
      status: "active",
      lastCheck: { ...checked.lastCheck!, passed: false, reasonCode: "file_missing", output },
    });
    let result = missed("exercises/orders.xlsx is not in the workspace yet.");
    const { screen, onChecked } = await renderControl(async () => ({ ok: true, data: result }));
    await using _screen = screen;
    const input = page.getByLabelText("File to check");

    await userEvent.upload(input, workbook("cells"));
    await expect
      .element(page.getByText("Update the server to check uploaded files."))
      .toBeVisible();
    expect(onChecked).not.toHaveBeenCalled();

    // A current server that lost the upload says so itself, in the result its host shows.
    result = missed("The uploaded file is gone; upload it again.");
    await userEvent.upload(input, workbook("cells"));
    await vi.waitFor(() => expect(onChecked).toHaveBeenCalledWith(result));
    await expect
      .element(page.getByText("Update the server to check uploaded files."))
      .not.toBeInTheDocument();
  });

  it("drops a check that finishes after the learner moved to another step", async () => {
    using _browser = stubBrowser(undefined);
    const { promise, resolve } = Promise.withResolvers<LearnCallResult<LearnNodeDocument>>();
    const onChecked = vi.fn<(node: LearnNodeDocument) => void>();
    const control = (slug: string) => (
      <SharedTooltipProvider>
        <LearnFileCheckControl
          environmentId={environmentId}
          node={{ ...node, slug }}
          check={() => promise}
          onChecked={onChecked}
        />
      </SharedTooltipProvider>
    );
    await using screen = await render(control("switch-from"));

    await userEvent.upload(page.getByLabelText("File to check"), workbook("cells"));
    await vi.waitFor(() => expect(uploads.uploadLearnCheckFile).toHaveBeenCalledOnce());
    await screen.rerender(control("switch-to"));
    await expect.element(page.getByRole("button", { name: "Check a file…" })).toBeEnabled();

    resolve({ ok: true, data: checked });
    await vi.waitFor(() => expect(uploads.discardLearnCheckUpload).toHaveBeenCalledOnce());
    expect(onChecked).not.toHaveBeenCalled();
  });
});
