import { expect, it } from "@effect/vitest";
import { EnvironmentId, RunId, ThreadId } from "@heurel/contracts/baseSchemas";
import type { LearnNodeDocument, LearnTreeSnapshot } from "@heurel/contracts/learn";
import { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import type { ProviderInteractionMode, RuntimeMode } from "@heurel/contracts/providerPolicy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as McpSchema from "effect/ai/McpSchema";
import * as McpServer from "effect/ai/McpServer";

import { LearnInvalidRequestError } from "../../../learn/LearnErrors.ts";
import * as LearnService from "../../../learn/LearnService.ts";
import * as LearnCourseSearchService from "../../../learn/LearnCourseSearchService.ts";
import * as LearnSourceReader from "../../../learn/LearnSourceReader.ts";
import * as ThreadManagement from "../../../orchestration-v2/ThreadManagementService.ts";
import * as LearnObservationBroker from "../../LearnObservationBroker.ts";
import * as McpHttpServer from "../../McpHttpServer.ts";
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

const journalInput = {
  workspaceRoot,
  kind: "mission" as const,
  text: "Master discriminated unions for billing state machines.",
  summary: "Billing state machine goal",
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

const preflightResult = {
  ready: true,
  status: "ready" as const,
  runtime: "go",
  message: "go1.22.0 ready",
  fallbackAvailable: true,
};

const compileReport = {
  valid: true,
  verificationTier: "tier1-executable" as const,
  errors: [],
  warnings: [],
  discriminabilityIssues: [],
  nodeReports: [
    {
      slug: "type-narrowing",
      verificationTier: "tier1-executable" as const,
      hasCheck: true,
      hasTwin: true,
    },
  ],
};

type Caller =
  | { readonly client: "read-only" | "full-access" }
  | { readonly runtimeMode: RuntimeMode; readonly interactionMode: ProviderInteractionMode };

const callAs = (
  caller: Caller,
  options: {
    readonly observationNode?: boolean;
    readonly checkRefusalReason?: LearnInvalidRequestError["reason"];
    readonly externalCheckRefusalReason?: LearnInvalidRequestError["reason"];
    /** Grade an uploaded file instead of running the node's command. */
    readonly attachmentId?: string;
    readonly callerDeleted?: boolean;
    readonly nodeOverride?: LearnNodeDocument;
    readonly variant?: "main" | "twin";
    readonly dryRunChecks?: boolean;
    /** Read the course tree instead of one node. */
    readonly readTree?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const calls: string[] = [];
    const checkInputs: unknown[] = [];
    const checkContexts: unknown[] = [];
    const now = yield* DateTime.now;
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
      Layer.mock(LearnCourseSearchService.LearnCourseSearchService)({}),
      Layer.mock(LearnSourceReader.LearnSourceReader)({}),
      Layer.mock(ThreadManagement.ThreadManagementService)({
        getThreadShell: () =>
          Effect.succeed({
            ...liveThreadShell(threadId, "client" in caller ? {} : caller),
            ...(options.callerDeleted === true ? { deletedAt: now } : {}),
          }),
      }),
      Layer.mock(LearnService.LearnService)({
        currentResultRevision: () => 0,
        getTree: () =>
          Effect.sync(() => (calls.push("getTree"), { ...tree, pendingSuggestions: [] })),
        readNode: () => Effect.sync(() => (calls.push("readNode"), options.nodeOverride ?? node)),
        preflight: () => Effect.sync(() => (calls.push("preflight"), preflightResult)),
        compileCourse: () => Effect.sync(() => (calls.push("compileCourse"), compileReport)),
        proposePatch: (input) =>
          Effect.sync(() => {
            calls.push("proposePatch");
            expect(input.trigger).toBe("tutor");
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
        runCheck: (input, context) =>
          Effect.suspend(() => {
            calls.push("runCheck");
            checkInputs.push(input);
            checkContexts.push(context);
            const checkRefusal =
              options.checkRefusalReason ??
              (options.observationNode === true ? "observation-check-required" : undefined);
            return checkRefusal !== undefined
              ? Effect.fail(
                  new LearnInvalidRequestError({
                    reason: checkRefusal,
                    nodeSlug: "type-narrowing",
                  }),
                )
              : Effect.succeed(options.nodeOverride ?? node);
          }),
        recordExternalCheck: () =>
          Effect.suspend(() => {
            calls.push("recordExternalCheck");
            return options.externalCheckRefusalReason !== undefined
              ? Effect.fail(
                  new LearnInvalidRequestError({
                    reason: options.externalCheckRefusalReason,
                    nodeSlug: "type-narrowing",
                  }),
                )
              : Effect.succeed(options.nodeOverride ?? node);
          }),
        recordMistake: () =>
          Effect.sync(() => (calls.push("recordMistake"), { ...node, mistakes: [mistakeRecord] })),
        proposeJournal: (input) =>
          Effect.sync(() => {
            calls.push("proposeJournal");
            return {
              id: "journal-proposal-1",
              courseId: "course",
              kind: input.kind,
              text: input.text,
              summary: input.summary ?? input.text,
              status: "pending" as const,
              createdAt: tree.updatedAt,
              updatedAt: tree.updatedAt,
            };
          }),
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
        read: yield* run("learn_read_node", {
          workspaceRoot,
          ...(options.readTree === true ? {} : { nodeSlug: "type-narrowing" }),
        }),
        preflight: yield* run("learn_preflight", { workspaceRoot, runtime: "go" }),
        compile: yield* run("learn_compile_course", {
          workspaceRoot,
          ...(options.dryRunChecks === undefined ? {} : { dryRunChecks: options.dryRunChecks }),
        }),
        propose: yield* run("learn_propose_patch", proposal),
        check: yield* run("learn_run_check", {
          workspaceRoot,
          nodeSlug: "type-narrowing",
          recordProgress: false,
          ...(options.attachmentId === undefined ? {} : { attachmentId: options.attachmentId }),
          ...(options.variant === undefined ? {} : { variant: options.variant }),
        }),
        externalCheck: yield* run("learn_record_external_check", externalCheck),
        mistake: yield* run("learn_record_mistake", mistakeInput),
        journalProposal: yield* run("learn_journal_append", journalInput),
        calls,
        checkInputs,
        checkContexts,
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
    expect(readOnly.read).toEqual({ node });
    expect(readOnly.preflight).toEqual(preflightResult);
    expect(readOnly.compile).toEqual(compileReport);
    expect(readOnly.propose).toMatchObject({ code: "capability_denied" });
    expect(readOnly.check).toMatchObject({ code: "capability_denied" });
    expect(readOnly.externalCheck).toMatchObject({ code: "capability_denied" });
    expect(readOnly.mistake).toMatchObject({ code: "capability_denied" });
    expect(readOnly.journalProposal).toMatchObject({ code: "capability_denied" });
    expect(readOnly.calls).toEqual(["readNode", "preflight", "compileCourse"]);

    const treeOnly = yield* callAs({ client: "read-only" }, { readTree: true });
    expect(treeOnly.read).toEqual({ tree });
    expect(treeOnly.calls).toEqual(["getTree", "preflight", "compileCourse"]);

    const plan = yield* callAs({ runtimeMode: "full-access", interactionMode: "plan" });
    expect(plan.propose).toMatchObject({ code: "capability_denied" });
    expect(plan.check).toMatchObject({ code: "capability_denied" });
    expect(plan.externalCheck).toMatchObject({ code: "capability_denied" });
    expect(plan.mistake).toMatchObject({ code: "capability_denied" });
    expect(plan.journalProposal).toMatchObject({ code: "capability_denied" });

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
    expect(sandboxed.journalProposal).toMatchObject({
      id: "journal-proposal-1",
      kind: "mission",
      status: "pending",
    });
    expect(sandboxed.calls).toEqual([
      "readNode",
      "preflight",
      "compileCourse",
      "proposePatch",
      "recordExternalCheck",
      "recordMistake",
      "proposeJournal",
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
      "readNode",
      "preflight",
      "compileCourse",
      "proposePatch",
      "runCheck",
      "recordExternalCheck",
      "recordMistake",
      "proposeJournal",
    ]);

    const client = yield* callAs({ client: "full-access" });
    expect(client.check).toMatchObject({ status: "owned" });
    expect(client.externalCheck).toMatchObject({ status: "owned" });
    expect(client.mistake).toMatchObject({ mistakes: [mistakeRecord] });
    expect(client.journalProposal).toMatchObject({ status: "pending" });
  }),
);

it.effect("hands an observation node's refusal to the agent with what to do instead", () =>
  Effect.gen(function* () {
    const full = yield* callAs(
      { runtimeMode: "full-access", interactionMode: "default" },
      { observationNode: true },
    );
    expect(full.check).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("learn_record_external_check"),
    });
    expect(full.calls).toContain("runCheck");

    const missingTwin = yield* callAs(
      { runtimeMode: "full-access", interactionMode: "default" },
      { checkRefusalReason: "no-twin-check", variant: "twin" },
    );
    expect(missingTwin.check).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("no twin rep check"),
    });

    const badWager = yield* callAs(
      { runtimeMode: "full-access", interactionMode: "default" },
      { externalCheckRefusalReason: "wager-mismatch" },
    );
    expect(badWager.externalCheck).toMatchObject({
      code: "invalid_request",
      message: expect.stringContaining("no wager with that id"),
    });
  }),
);

// S10, S11, S13
it.effect(
  "grades an uploaded file at write access, outside plan mode, as the invoking thread",
  () =>
    Effect.gen(function* () {
      const attachmentId = "pending_learn-00000000-0000-4000-8000-000000000001-xlsx";

      const sandboxed = yield* callAs(
        { runtimeMode: "auto-accept-edits", interactionMode: "default" },
        { attachmentId },
      );
      expect(sandboxed.check).toMatchObject({ nodeSlug: "type-narrowing", status: "owned" });
      expect(sandboxed.checkInputs).toEqual([
        { workspaceRoot, nodeSlug: "type-narrowing", recordProgress: false, attachmentId },
      ]);
      expect(sandboxed.checkContexts).toEqual([{ callerThreadId: threadId }]);

      const plan = yield* callAs(
        { runtimeMode: "full-access", interactionMode: "plan" },
        { attachmentId },
      );
      expect(plan.check).toMatchObject({ code: "capability_denied" });
      expect(plan.calls).not.toContain("runCheck");

      const readOnly = yield* callAs({ client: "read-only" }, { attachmentId });
      expect(readOnly.check).toMatchObject({ code: "capability_denied" });
      expect(readOnly.calls).not.toContain("runCheck");

      // An outside client has no thread, so it can lend none.
      const client = yield* callAs({ client: "full-access" }, { attachmentId });
      expect(client.check).toMatchObject({ status: "owned" });
      expect(client.checkContexts).toEqual([{ callerThreadId: undefined }]);
    }),
);

// S12
it.effect("refuses a deleted calling thread before any check runs", () =>
  Effect.gen(function* () {
    const deleted = yield* callAs(
      { runtimeMode: "full-access", interactionMode: "default" },
      {
        attachmentId: "thread_learn-00000000-0000-4000-8000-000000000001-xlsx",
        callerDeleted: true,
      },
    );
    expect(deleted.check).toMatchObject({ code: "thread_not_found" });
    expect(deleted.calls).not.toContain("runCheck");
  }),
);

it.effect(
  "redacts raw check commands when isolated assessmentCapability exists, forwards variant, and gates compile dryRunChecks",
  () =>
    Effect.gen(function* () {
      const isolatedNode: LearnNodeDocument = {
        ...node,
        lastCheck: {
          ...node.lastCheck!,
          passed: false,
          exitCode: null,
          reasonCode: "timeout",
          outcomeStatus: "inconclusive",
        },
        checkSpec: { command: "node exercises/checks/v0-fix-has-stock.mjs" },
        twinRep: {
          id: "twin-1",
          nodeSlug: "type-narrowing",
          conceptTag: "go-zero-value-absence",
          prompt: "Fix HasTimeoutSetting",
          checkSpec: { command: "node exercises/checks/v0-fix-has-stock.mjs --twin" },
          status: "pending",
          createdAt: tree.updatedAt,
        },
        assessmentCapability: {
          hasExecutableCheck: true,
          hasTwinCheck: true,
          hasFileCheck: false,
          hasVisualCheck: false,
          verificationTier: "tier1-executable",
          assessmentRevision: "rev-1",
        },
      };

      const full = yield* callAs(
        { runtimeMode: "full-access", interactionMode: "default" },
        { nodeOverride: isolatedNode, variant: "twin", dryRunChecks: true },
      );
      expect(full.read).toMatchObject({
        node: {
          slug: "type-narrowing",
          assessmentCapability: isolatedNode.assessmentCapability,
        },
      });
      const readNode = (full.read as { readonly node?: LearnNodeDocument }).node;
      expect(readNode?.checkSpec).toBeUndefined();
      expect(readNode?.twinRep?.checkSpec).toBeUndefined();
      expect(full.checkInputs).toEqual([
        { workspaceRoot, nodeSlug: "type-narrowing", recordProgress: false, variant: "twin" },
      ]);
      expect(full.check).toMatchObject({
        check: { feedback: expect.stringContaining("ran out of time") },
      });
      const checkResult = full.check as { readonly twinRep?: LearnNodeDocument["twinRep"] };
      expect(checkResult.twinRep?.checkSpec).toBeUndefined();
      expect(full.compile).toEqual(compileReport);

      const sandboxed = yield* callAs(
        { runtimeMode: "auto-accept-edits", interactionMode: "default" },
        { dryRunChecks: true },
      );
      expect(sandboxed.compile).toMatchObject({ code: "capability_denied" });
    }),
);

it.effect("offers web pages to the chat itself while they are on, never to a helper", () =>
  Effect.gen(function* () {
    const scopeOf = (options: { subagent?: boolean; webPages?: boolean; outside?: boolean }) =>
      ({
        environmentId,
        requestNamespace: "provider:learn",
        thread:
          options.outside === true
            ? undefined
            : {
                threadId,
                providerSessionId: "provider:learn",
                providerInstanceId: ProviderInstanceId.make("codex"),
                subagent: options.subagent ?? false,
              },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
        webPages: options.webPages ?? true,
      }) satisfies McpInvocationContext.McpInvocationScope;
    const isOffered = (options: Parameters<typeof scopeOf>[0]) =>
      Effect.sync(McpInvocationContext.hiddenWhileWebPagesOff).pipe(
        Effect.provideService(McpInvocationContext.McpInvocationContext, scopeOf(options)),
      );
    expect(yield* isOffered({})).toBe(true);
    expect(yield* isOffered({ webPages: false })).toBe(false);
    expect(yield* isOffered({ subagent: true })).toBe(false);
    expect(yield* isOffered({ outside: true })).toBe(false);

    const runId = RunId.make("run-1");
    const openAs = (options: Parameters<typeof scopeOf>[0]) =>
      Effect.gen(function* () {
        const toolkit = yield* LearnToolkit;
        const parts = yield* toolkit
          .handle("learn_read_page", { workspaceRoot, url: "https://site.test/hooks", page: 2 })
          .pipe(Stream.unwrap, Stream.runCollect);
        return parts.at(-1)?.result;
      }).pipe(
        Effect.provide(
          McpToolAccess.HandlersLayer.layer(LearnHandlers.layer).pipe(
            Layer.provideMerge(
              Layer.mergeAll(
                Layer.succeed(McpInvocationContext.McpInvocationContext, scopeOf(options)),
                Layer.mock(LearnCourseSearchService.LearnCourseSearchService)({}),
                Layer.mock(LearnSourceReader.LearnSourceReader)({
                  readWebPage: ({ caller, page, url }) =>
                    Effect.succeed(`${url} ${page} ${caller.runId}`),
                }),
                Layer.mock(ThreadManagement.ThreadManagementService)({
                  getThreadShell: () =>
                    Effect.succeed({ ...liveThreadShell(threadId), activeRunId: runId }),
                }),
                Layer.mock(LearnService.LearnService)({ currentResultRevision: () => 0 }),
              ),
            ),
          ),
        ),
      );
    expect(yield* openAs({})).toEqual({ text: "https://site.test/hooks 2 run-1" });
    expect(yield* openAs({ subagent: true })).toMatchObject({ code: "capability_denied" });
    expect(yield* openAs({ outside: true })).toMatchObject({ code: "thread_credential_required" });
  }),
);

// E-U1
it.effect(
  "exposes learn_request_snapshot via McpHttpServer with text-only non-error refusals and text+image captures",
  () =>
    Effect.gen(function* () {
      const server = yield* McpServer.McpServer;
      const broker = yield* LearnObservationBroker.LearnObservationBroker;
      const threadScope: McpInvocationContext.McpInvocationScope = {
        environmentId,
        requestNamespace: "provider:learn",
        thread: {
          threadId,
          providerSessionId: "provider:learn",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      };
      const mcpClient = McpSchema.McpServerClient.of({
        clientId: 1,
        clientCapabilities: {},
        clientInfo: { name: "learn-mcp-test", version: "1.0.0" },
        protocolVersion: "2025-06-18",
        initializePayload: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "learn-mcp-test", version: "1.0.0" },
        },
        getClient: Effect.die("unused"),
      });
      const callSnapshot = (reason?: string) =>
        server
          .callTool({
            name: "learn_request_snapshot",
            arguments: reason === undefined ? {} : { reason },
          })
          .pipe(
            Effect.provideService(McpInvocationContext.McpInvocationContext, threadScope),
            Effect.provideService(McpSchema.McpServerClient, mcpClient),
          );

      // No desktop host connected -> unsupported, text-only, isError: false.
      const unsupported = yield* callSnapshot("Check formula");
      expect(unsupported.isError).toBe(false);
      expect(unsupported.content).toHaveLength(1);
      expect(unsupported.content[0]?.type).toBe("text");
      expect(unsupported.structuredContent).toMatchObject({ status: "unsupported" });

      // Connected host replies denied -> text-only, isError: false, carries askReason.
      const owner = { connectionId: "learn-handlers-socket" };
      const stream = yield* broker.connect({ threadId, ...owner });
      let nextDecision: "denied" | "captured" = "denied";
      const consumer = yield* Stream.runForEach(stream, (event) =>
        nextDecision === "denied"
          ? broker.respond(
              {
                requestId: event.requestId,
                status: "denied",
                askReason: "no-grant",
              },
              owner,
            )
          : broker.respond(
              {
                requestId: event.requestId,
                status: "captured",
                appName: "Excel",
                windowTitle: "Practice.xlsx - Excel",
                accessibleText: 'C2: =SUMIFS(C2:C50,A2:A50,"East")',
                screenshot: {
                  mimeType: "image/jpeg",
                  dataBase64: Buffer.from("jpeg-bytes").toString("base64"),
                  width: 800,
                  height: 600,
                },
              },
              owner,
            ),
      ).pipe(Effect.forkChild);
      yield* Effect.yieldNow;

      const denied = yield* callSnapshot("Check cell C2");
      expect(denied.isError).toBe(false);
      expect(denied.content).toHaveLength(1);
      expect(denied.content[0]?.type).toBe("text");
      expect(denied.structuredContent).toMatchObject({
        status: "denied",
        askReason: "no-grant",
      });

      // Connected host replies captured -> text + JPEG image block, isError: false.
      nextDecision = "captured";
      const captured = yield* callSnapshot("Check cell C2 again");
      expect(captured.isError).toBe(false);
      expect(captured.content).toHaveLength(2);
      expect(captured.content[0]?.type).toBe("text");
      expect(captured.content[1]).toMatchObject({
        type: "image",
        mimeType: "image/jpeg",
      });
      expect(captured.structuredContent).toMatchObject({
        status: "captured",
        appName: "Excel",
        windowTitle: "Practice.xlsx - Excel",
        screenshot: { mimeType: "image/jpeg", width: 800, height: 600 },
      });

      yield* Fiber.interrupt(consumer);
    }).pipe(
      Effect.provide(
        McpHttpServer.layerLearnToolkit.pipe(
          Layer.provideMerge(McpHttpServer.layerInProcessMcpServer),
          Layer.provideMerge(LearnObservationBroker.layer),
          Layer.provide(
            Layer.mergeAll(
              Layer.mock(LearnService.LearnService)({ currentResultRevision: () => 0 }),
              Layer.mock(LearnCourseSearchService.LearnCourseSearchService)({}),
              Layer.mock(LearnSourceReader.LearnSourceReader)({}),
              Layer.mock(ThreadManagement.ThreadManagementService)({
                getThreadShell: () => Effect.succeed(liveThreadShell(threadId)),
              }),
            ),
          ),
        ),
      ),
    ),
);
