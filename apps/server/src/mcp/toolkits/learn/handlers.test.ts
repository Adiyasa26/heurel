import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  type LearnNodeDocument,
  type LearnTreeSnapshot,
  ProviderInstanceId,
  type ProviderInteractionMode,
  type RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as LearnService from "../../../learn/LearnService.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { liveThreadShell } from "../../McpToolAccess.testkit.ts";
import * as LearnHandlers from "./handlers.ts";
import { LearnToolkit } from "./tools.ts";

const environmentId = EnvironmentId.make("environment:learn");
const threadId = ThreadId.make("thread:learn");
const workspaceRoot = "/work/course";

const tree: LearnTreeSnapshot = {
  courseId: "course",
  title: "Course",
  workspaceRoot,
  courseDir: `${workspaceRoot}/course`,
  nodes: [],
  updatedAt: "2026-11-28T00:00:00.000Z",
};

const node: LearnNodeDocument = {
  courseId: "course",
  slug: "type-narrowing",
  title: "Type narrowing",
  childrenSlugs: [],
  status: "owned",
  hasCheck: true,
  zoomContent: { material: "m", sheet: "s", cue: "c" },
  baseMaterial: "m",
  activePatches: [],
  pendingProposals: [],
  orphanedPatches: [],
  hintLevel: 0,
  hints: [],
  lastCheck: {
    passed: true,
    exitCode: 0,
    output: "ok",
    truncated: false,
    usedDirenv: false,
    ranAt: "2026-11-28T00:00:00.000Z",
  },
};

const proposal = {
  workspaceRoot,
  nodeSlug: "type-narrowing",
  op: { op: "answer" as const, explanation: "Because." },
  summary: "Explain",
};

const externalCheck = {
  workspaceRoot,
  nodeSlug: "type-narrowing",
  passed: true,
  summary: "All visual rubric checks passed.",
  criteria: [{ label: "Bevel modifier active", passed: true }],
};

const mistakeInput = {
  workspaceRoot,
  nodeSlug: "type-narrowing",
  category: "concept" as const,
  summary: "Used typeof on an array",
};

const mistakeRecord = {
  id: "mistake-1",
  nodeSlug: "type-narrowing",
  category: "concept" as const,
  summary: "Used typeof on an array",
  status: "active" as const,
  cleanReps: 0,
  requiredCleanReps: 2,
  createdAt: tree.updatedAt,
  updatedAt: tree.updatedAt,
};

type Caller =
  | { readonly client: "read-only" | "full-access" }
  | { readonly runtimeMode: RuntimeMode; readonly interactionMode: ProviderInteractionMode };

const callAs = (caller: Caller) =>
  Effect.gen(function* () {
    const calls: string[] = [];
    const checkInputs: unknown[] = [];
    const scope: McpInvocationContext.McpInvocationScope = {
      environmentId,
      requestNamespace: "provider:learn",
      thread:
        "client" in caller
          ? undefined
          : {
              threadId,
              providerSessionId: "provider:learn",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
      client:
        "client" in caller
          ? { sessionId: "session:learn", label: "Outside agent", access: caller.client }
          : undefined,
      capabilities: new Set(["orchestration" as const]),
      issuedAt: 0,
    };
    const services = Layer.mergeAll(
      Layer.succeed(McpInvocationContext.McpInvocationContext, scope),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () =>
          Effect.succeed(liveThreadShell(threadId, "client" in caller ? {} : caller)),
      }),
      Layer.mock(LearnService.LearnService)({
        getTree: () => Effect.sync(() => (calls.push("getTree"), tree)),
        readNode: () => Effect.sync(() => (calls.push("readNode"), node)),
        proposePatch: (input) =>
          Effect.sync(() => {
            calls.push("proposePatch");
            return {
              id: "patch-1",
              courseId: "course",
              nodeSlug: input.nodeSlug,
              op: input.op,
              status: "pending" as const,
              summary: input.summary,
              createdAt: tree.updatedAt,
              updatedAt: tree.updatedAt,
            };
          }),
        runCheck: (input) =>
          Effect.sync(() => (calls.push("runCheck"), checkInputs.push(input), node)),
        recordExternalCheck: () => Effect.sync(() => (calls.push("recordExternalCheck"), node)),
        recordMistake: () =>
          Effect.sync(() => (calls.push("recordMistake"), { ...node, mistakes: [mistakeRecord] })),
      }),
    );
    return yield* Effect.gen(function* () {
      const toolkit = yield* LearnToolkit;
      const run = <Name extends keyof typeof toolkit.tools>(
        name: Name,
        params: Parameters<typeof toolkit.handle<Name>>[1],
      ) =>
        toolkit.handle(name, params).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
        );
      return {
        read: yield* run("learn_read_node", { workspaceRoot, nodeSlug: "type-narrowing" }),
        propose: yield* run("learn_propose_patch", proposal),
        check: yield* run("learn_run_check", {
          workspaceRoot,
          nodeSlug: "type-narrowing",
          recordProgress: false,
        }),
        externalCheck: yield* run("learn_record_external_check", externalCheck),
        mistake: yield* run("learn_record_mistake", mistakeInput),
        calls,
        checkInputs,
      };
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(LearnHandlers.layer).pipe(Layer.provideMerge(services)),
      ),
    );
  });

it.effect("lets every caller read, but writes and runs checks only within the caller's grant", () =>
  Effect.gen(function* () {
    const readOnly = yield* callAs({ client: "read-only" });
    expect(readOnly.read).toEqual({ tree, node });
    expect(readOnly.propose).toMatchObject({ code: "capability_denied" });
    expect(readOnly.check).toMatchObject({ code: "capability_denied" });
    expect(readOnly.externalCheck).toMatchObject({ code: "capability_denied" });
    expect(readOnly.mistake).toMatchObject({ code: "capability_denied" });
    expect(readOnly.calls).toEqual(["getTree", "readNode"]);

    const plan = yield* callAs({ runtimeMode: "full-access", interactionMode: "plan" });
    expect(plan.propose).toMatchObject({ code: "capability_denied" });
    expect(plan.check).toMatchObject({ code: "capability_denied" });
    expect(plan.externalCheck).toMatchObject({ code: "capability_denied" });
    expect(plan.mistake).toMatchObject({ code: "capability_denied" });

    const sandboxed = yield* callAs({
      runtimeMode: "auto-accept-edits",
      interactionMode: "default",
    });
    expect(sandboxed.propose).toMatchObject({ id: "patch-1", status: "pending" });
    expect(sandboxed.check).toMatchObject({ code: "capability_denied" });
    expect(sandboxed.externalCheck).toEqual({
      nodeSlug: "type-narrowing",
      status: "owned",
      check: node.lastCheck,
    });
    expect(sandboxed.mistake).toEqual({
      nodeSlug: "type-narrowing",
      status: "owned",
      mistakes: [mistakeRecord],
    });
    expect(sandboxed.calls).toEqual([
      "getTree",
      "readNode",
      "proposePatch",
      "recordExternalCheck",
      "recordMistake",
    ]);

    const full = yield* callAs({ runtimeMode: "full-access", interactionMode: "default" });
    expect(full.check).toEqual({
      nodeSlug: "type-narrowing",
      status: "owned",
      check: node.lastCheck,
    });
    expect(full.checkInputs).toEqual([
      { workspaceRoot, nodeSlug: "type-narrowing", recordProgress: false },
    ]);
    expect(full.calls).toEqual([
      "getTree",
      "readNode",
      "proposePatch",
      "runCheck",
      "recordExternalCheck",
      "recordMistake",
    ]);

    const client = yield* callAs({ client: "full-access" });
    expect(client.check).toMatchObject({ status: "owned" });
    expect(client.externalCheck).toMatchObject({ status: "owned" });
    expect(client.mistake).toMatchObject({ mistakes: [mistakeRecord] });
  }),
);
