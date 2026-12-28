import type {
  ChildThreadApproval,
  ChildThreadQuestion,
} from "@heurel/client-runtime/state/thread-requests";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@heurel/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  respond: vi.fn(),
  approvalsAtom: null as unknown,
  questionsAtom: null as unknown,
}));

vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: () => true,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));
vi.mock("../../state/threads", () => ({
  childThreadApprovalsAtom: () => state.approvalsAtom,
  childThreadQuestionsAtom: () => state.questionsAtom,
  threadEnvironment: { respondToApproval: {} },
}));

import { ChildThreadApprovals } from "./ChildThreadApprovals";

function setup() {
  state.respond.mockReset();
  state.respond
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Child environment offline"))))
    .mockResolvedValueOnce(AsyncResult.success(undefined));
  const thread = {
    environmentId: EnvironmentId.make("child-env"),
    threadId: ThreadId.make("child"),
  };
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
    {
      thread,
      title: "Compile task",
      approval: {
        requestId: RuntimeRequestId.make("approval"),
        requestKind: "command",
        detail: "Run compiler",
        createdAt: "2026-11-01T00:00:00.000Z",
        responseCapability: "live",
      },
    },
  ]);
  state.questionsAtom = Atom.make<ReadonlyArray<ChildThreadQuestion>>([]);
  return thread;
}

it("shows a failed decision and clears the error when the user retries", async () => {
  const thread = setup();
  await using screen = await render(
    <ChildThreadApprovals threadRef={thread} onOpenThread={() => {}} />,
  );
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Child environment offline");
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it("shows helper questions and opens the helper chat in place when showQuestions is enabled", async () => {
  const thread = setup();
  const helper = {
    environmentId: EnvironmentId.make("child-env"),
    threadId: ThreadId.make("helper-question"),
  };
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([]);
  state.questionsAtom = Atom.make<ReadonlyArray<ChildThreadQuestion>>([
    { thread: helper, title: "Lesson helper" },
  ]);
  const onOpenThread = vi.fn();
  await using screen = await render(
    <ChildThreadApprovals threadRef={thread} showQuestions onOpenThread={onOpenThread} />,
  );
  await screen.getByRole("button", { name: "Lesson helper" }).click();
  expect(onOpenThread).toHaveBeenCalledWith(helper.threadId, helper.environmentId);
  await screen.getByRole("button", { name: "Answer question" }).click();
  expect(onOpenThread).toHaveBeenCalledTimes(2);
});
