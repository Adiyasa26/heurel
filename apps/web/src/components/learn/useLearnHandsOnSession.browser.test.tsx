import { EnvironmentId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

import { useLearnHandsOnSession, type LearnHandsOnTarget } from "./useLearnHandsOnSession";

const state = vi.hoisted(() => ({
  connected: [] as string[],
  getTree: vi.fn(),
  readNode: vi.fn(),
}));

vi.mock(import("~/state/environments"), () => ({
  usePrimaryEnvironmentId: () => EnvironmentId.make("primary"),
  useConnectedEnvironmentIds: () => state.connected as never,
}));
vi.mock(import("~/rpc/learn"), () => ({
  useLearnRpcClient: () => ({ getTree: state.getTree, readNode: state.readNode }) as never,
  useLearnPermissions: () => ({ canRunCheck: true, canRequestHint: true }) as never,
}));

function Probe(props: LearnHandsOnTarget) {
  const session = useLearnHandsOnSession(props);
  return (
    <p data-testid="session">
      {session.environmentId} {session.loading ? "loading" : "idle"} {session.node?.slug ?? "none"}
    </p>
  );
}

const target = { workspaceRoot: "/ws", courseId: null, nodeSlug: "intro" };

it("waits for the window's environment to connect before reading the lesson", async () => {
  state.connected = [];
  state.getTree.mockResolvedValue({ ok: true, data: { courseId: "course", nodes: [] } });
  state.readNode.mockResolvedValue({ ok: true, data: { slug: "intro" } });
  // A window opened from a URL that names only the workspace reads it from this host.
  await using screen = await render(<Probe environmentId={null} {...target} />);

  await expect.element(screen.getByTestId("session")).toHaveTextContent("primary loading none");
  expect(state.getTree).not.toHaveBeenCalled();

  state.connected = ["primary"];
  await screen.rerender(<Probe environmentId={null} {...target} />);

  await expect.element(screen.getByTestId("session")).toHaveTextContent("primary idle intro");
  expect(state.getTree).toHaveBeenCalledTimes(1);
  expect(state.getTree).toHaveBeenCalledWith({ workspaceRoot: "/ws" });
});
