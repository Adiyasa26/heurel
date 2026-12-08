import type { LearnNodeDocument } from "@t3tools/contracts/learn";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import type { LearnCallResult } from "../../rpc/learn";
import {
  clearQuickHelpOnNodeChange,
  readLocalLearnQuickHelp,
  useLearnQuickHelp,
} from "./learnQuickHelpStore";

const stepNode = (slug: string): LearnNodeDocument => ({
  courseId: "orders",
  slug,
  title: slug,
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
});

function Harness(props: {
  readonly node: LearnNodeDocument;
  readonly requestHint: () => Promise<LearnCallResult<LearnNodeDocument>>;
  readonly onNode: (node: LearnNodeDocument) => void;
  readonly onError: (message: string) => void;
}) {
  const quickHelp = useLearnQuickHelp({
    learnClient: { requestHint: props.requestHint },
    canRequestHint: true,
    workspaceRoot: "/workspace/orders",
    node: props.node,
    onNode: props.onNode,
    onError: props.onError,
  });
  return (
    <button type="button" disabled={quickHelp.pending} onClick={() => void quickHelp.start()}>
      Quick Help
    </button>
  );
}

describe("useLearnQuickHelp", () => {
  it("drops a Quick Help reply that lands after the learner moved to another step", async () => {
    const { promise, resolve } = Promise.withResolvers<LearnCallResult<LearnNodeDocument>>();
    const requestHint = vi.fn(() => promise);
    const onNode = vi.fn();
    const onError = vi.fn();
    const ui = (slug: string) => (
      <Harness node={stepNode(slug)} requestHint={requestHint} onNode={onNode} onError={onError} />
    );
    await using screen = await render(ui("first-step"));
    const button = page.getByRole("button", { name: "Quick Help" });

    await userEvent.click(button);
    await expect.element(button).toBeDisabled();
    clearQuickHelpOnNodeChange("second-step");
    await screen.rerender(ui("second-step"));
    await expect.element(button).toBeEnabled();

    resolve({ ok: true, data: { ...stepNode("first-step"), hintLevel: 3 } });
    await vi.waitFor(() => expect(requestHint).toHaveBeenCalledOnce());
    await promise;
    expect(onNode).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(readLocalLearnQuickHelp()).toBeNull();
  });

  it("turns Quick Help on for the step it was asked on", async () => {
    const requestHint = vi.fn(async (): Promise<LearnCallResult<LearnNodeDocument>> => ({
      ok: true,
      data: { ...stepNode("same-step"), hintLevel: 3 },
    }));
    const onNode = vi.fn();
    await using _screen = await render(
      <Harness
        node={stepNode("same-step")}
        requestHint={requestHint}
        onNode={onNode}
        onError={vi.fn()}
      />,
    );

    await userEvent.click(page.getByRole("button", { name: "Quick Help" }));
    await vi.waitFor(() => expect(onNode).toHaveBeenCalledOnce());
    expect(readLocalLearnQuickHelp()).toEqual({ courseId: "orders", nodeSlug: "same-step" });
    clearQuickHelpOnNodeChange("elsewhere");
  });
});
