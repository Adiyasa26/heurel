import { OrchestratorMcpFailure } from "@heurel/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import type {
  LearnCheckResult,
  LearnCompileCourseInput,
  LearnNodeDocument,
  LearnRunCheckInput,
  LearnTwinRep,
} from "@heurel/contracts/learn";
import type { LearnObservationResponseInput } from "@heurel/contracts/learnObservation";
import { isLearnCheckTimedOut } from "@heurel/shared/learnTree";

import type { LearnError } from "../../../learn/LearnErrors.ts";
import * as LearnCourseSearchService from "../../../learn/LearnCourseSearchService.ts";
import * as LearnService from "../../../learn/LearnService.ts";
import * as LearnSourceReader from "../../../learn/LearnSourceReader.ts";
import * as LearnObservationBroker from "../../LearnObservationBroker.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller, unavailable } from "../../threadAccess.ts";
import { LearnSnapshotToolkit, LearnToolkit, type LearnRequestSnapshotResult } from "./tools.ts";

/** Learn messages are built from their own attributes, never a cause, so agents may see them. */
const toMcpFailure = (error: LearnError) =>
  error._tag === "LearnStorageError"
    ? unavailable()
    : new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });

/** Plan mode writes nothing, a pending proposal included. */
const refusePlanMode = loadCaller().pipe(
  Effect.flatMap((caller) =>
    caller.limits.interactionMode === "plan"
      ? Effect.fail(
          new OrchestratorMcpFailure({
            code: "capability_denied",
            message: "This caller is in plan mode, which proposes nothing to the course.",
          }),
        )
      : Effect.void,
  ),
);

/** Added here because the app shows learners its own translated line instead. */
const withTimeoutNote = (check: LearnCheckResult): LearnCheckResult =>
  isLearnCheckTimedOut(check)
    ? {
        ...check,
        feedback:
          "This check ran out of time, so it was not graded or saved. The computer may have been slow, or the code may never finish. Do not treat it as a wrong answer.",
      }
    : check;

const redactTwinRepForMcp = (twinRep: LearnTwinRep, isolated: boolean): LearnTwinRep => {
  if (!isolated || twinRep.checkSpec === undefined) return twinRep;
  const { checkSpec: _hiddenCheckSpec, ...rest } = twinRep;
  return rest;
};

// When an isolated assessment capability descriptor is present, keep it visible while redacting
// raw check commands from MCP responses so agents verify through `learn_run_check`.
const projectNodeForMcp = (node: LearnNodeDocument): LearnNodeDocument => {
  const isolated = node.assessmentCapability !== undefined;
  if (!isolated) return node;
  const { checkSpec: _hiddenCheckSpec, twinRep, ...rest } = node;
  return twinRep === undefined ? rest : { ...rest, twinRep: redactTwinRepForMcp(twinRep, true) };
};

const runCheck = Effect.fn("LearnMcp.runCheck")(function* (input: LearnRunCheckInput) {
  const learn = yield* LearnService.LearnService;
  // The invocation names the caller; a tool argument never could, so no agent borrows another thread's files.
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const node = yield* learn
    .runCheck(input, { callerThreadId: scope.thread?.threadId })
    .pipe(Effect.mapError(toMcpFailure));
  const latestCheck = node.attempt ?? node.lastCheck;
  if (latestCheck === undefined) return yield* unavailable();
  const isolated = node.assessmentCapability !== undefined;
  const { twinRep } = node;
  return {
    nodeSlug: node.slug,
    status: node.status,
    check: withTimeoutNote(latestCheck),
    ...(twinRep === undefined
      ? {}
      : {
          twinRep: redactTwinRepForMcp(
            twinRep.lastCheck === undefined
              ? twinRep
              : { ...twinRep, lastCheck: withTimeoutNote(twinRep.lastCheck) },
            isolated,
          ),
        }),
  };
});

const compileCourse = Effect.fn("LearnMcp.compileCourse")(function* (
  input: LearnCompileCourseInput,
) {
  const learn = yield* LearnService.LearnService;
  return yield* learn.compileCourse(input).pipe(Effect.mapError(toMcpFailure));
});

export const layer = McpToolAccess.toLayer(LearnToolkit, {
  learn_read_node: McpToolAccess.reads(({ workspaceRoot, courseId, nodeSlug }) =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const target = { workspaceRoot, ...(courseId === undefined ? {} : { courseId }) };
      if (nodeSlug === undefined) {
        // Whole lesson texts, which the agent can read per node instead.
        const { pendingSuggestions: _suggestions, ...tree } = yield* learn.getTree(target);
        return { tree };
      }
      return { node: projectNodeForMcp(yield* learn.readNode({ ...target, nodeSlug })) };
    }).pipe(Effect.mapError(toMcpFailure)),
  ),
  learn_read_source: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { caller } = yield* loadCaller();
      if (caller === undefined) return yield* unavailable();
      const reader = yield* LearnSourceReader.LearnSourceReader;
      const text = yield* reader
        .read({ ...input, caller: { threadId: caller.id, projectId: caller.projectId } })
        .pipe(Effect.mapError(toMcpFailure));
      return { text };
    }),
  ),
  learn_search_course: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { caller } = yield* loadCaller();
      if (caller === undefined) return yield* unavailable();
      const courses = yield* LearnCourseSearchService.LearnCourseSearchService;
      const text = yield* courses
        .search({ ...input, projectId: caller.projectId })
        .pipe(Effect.mapError(toMcpFailure));
      return { text };
    }),
  ),
  learn_read_page: McpToolAccess.actsAsCaller((input, runId) =>
    Effect.gen(function* () {
      const { caller, scope } = yield* loadCaller();
      if (caller === undefined) return yield* unavailable();
      if (scope.thread?.subagent === true) {
        return yield* new OrchestratorMcpFailure({
          code: "capability_denied",
          message: "Only the chat of a course can open web pages, not a helper it started.",
        });
      }
      const reader = yield* LearnSourceReader.LearnSourceReader;
      const text = yield* reader
        .readWebPage({
          ...input,
          caller: { threadId: caller.id, projectId: caller.projectId, runId },
        })
        .pipe(Effect.mapError(toMcpFailure));
      return { text };
    }),
  ),
  learn_propose_patch: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      yield* refusePlanMode;
      const learn = yield* LearnService.LearnService;
      return yield* learn
        .proposePatch({ ...input, trigger: input.trigger ?? "tutor" })
        .pipe(Effect.mapError(toMcpFailure));
    }),
  ),
  // An uploaded file is only parsed, never executed, so grading it needs write access alone. The
  // check command comes from the course, so running it is running code there: the bar a terminal
  // sets, which only a caller with the broadest modes here meets.
  learn_run_check: McpToolAccess.either(
    (input) => input.attachmentId !== undefined,
    McpToolAccess.writesWithCapability((input) =>
      refusePlanMode.pipe(Effect.andThen(runCheck(input))),
    ),
    McpToolAccess.writesOwnerWork("run a course's check command", runCheck),
  ),
  learn_preflight: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      return yield* learn.preflight(input);
    }).pipe(Effect.mapError(toMcpFailure)),
  ),
  learn_compile_course: McpToolAccess.either(
    (input) => input.dryRunChecks !== true,
    McpToolAccess.reads(compileCourse),
    McpToolAccess.writesOwnerWork("dry-run a course's check commands", compileCourse),
  ),
  learn_record_external_check: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      yield* refusePlanMode;
      const learn = yield* LearnService.LearnService;
      const node = yield* learn.recordExternalCheck(input).pipe(Effect.mapError(toMcpFailure));
      const latestCheck = node.attempt ?? node.lastCheck;
      if (latestCheck === undefined) return yield* unavailable();
      const isolated = node.assessmentCapability !== undefined;
      return {
        nodeSlug: node.slug,
        status: node.status,
        check: latestCheck,
        ...(node.twinRep === undefined
          ? {}
          : { twinRep: redactTwinRepForMcp(node.twinRep, isolated) }),
        ...(node.fsrs === undefined ? {} : { fsrs: node.fsrs }),
      };
    }),
  ),
  learn_record_mistake: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      yield* refusePlanMode;
      const learn = yield* LearnService.LearnService;
      const node = yield* learn.recordMistake(input).pipe(Effect.mapError(toMcpFailure));
      return {
        nodeSlug: node.slug,
        status: node.status,
        mistakes: node.mistakes ?? [],
      };
    }),
  ),
  learn_journal_append: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      yield* refusePlanMode;
      const learn = yield* LearnService.LearnService;
      return yield* learn.proposeJournal(input).pipe(Effect.mapError(toMcpFailure));
    }),
  ),
});

function snapshotMessageFor(response: LearnObservationResponseInput): string {
  if (response.status === "captured") {
    return "Captured the learner's locked target window.";
  }
  if (response.error !== undefined && response.error.trim().length > 0) {
    return response.error;
  }
  switch (response.status) {
    case "denied":
      return "The learner declined the snapshot request. Ask them to Snap their window instead and do not describe their screen.";
    case "no-target":
      return "No locked target window is open for this Hands-On session. Ask the learner to Snap their window instead.";
    case "unsupported":
      return "No active desktop Hands-On session is attached to this thread. Ask the learner to Snap their window.";
    case "expired":
      return "The snapshot request expired before the learner responded. Ask them to Snap their window instead.";
    case "unavailable":
      return "Snapshot capture is currently unavailable. Ask the learner to Snap their window instead.";
  }
}

export const layerSnapshot = McpToolAccess.toLayer(LearnSnapshotToolkit, {
  learn_request_snapshot: McpToolAccess.reads((input) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      if (scope.thread === undefined) {
        return {
          status: "unsupported",
          message:
            "No active desktop Hands-On session is attached to this caller. Ask the learner to Snap their window.",
        } satisfies LearnRequestSnapshotResult;
      }
      const broker = yield* LearnObservationBroker.LearnObservationBroker;
      const response = yield* broker.requestSnapshot({
        threadId: scope.thread.threadId,
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      });
      return {
        status: response.status,
        message: snapshotMessageFor(response),
        ...(response.appName === undefined ? {} : { appName: response.appName }),
        ...(response.windowTitle === undefined ? {} : { windowTitle: response.windowTitle }),
        ...(response.accessibleText === undefined
          ? {}
          : { accessibleText: response.accessibleText }),
        ...(response.askReason === undefined ? {} : { askReason: response.askReason }),
        ...(response.screenshot === undefined ? {} : { screenshot: response.screenshot }),
      } satisfies LearnRequestSnapshotResult;
    }),
  ),
});
