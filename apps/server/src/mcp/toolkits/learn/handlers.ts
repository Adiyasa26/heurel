import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import type { LearnError } from "../../../learn/LearnErrors.ts";
import * as LearnService from "../../../learn/LearnService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller, unavailable } from "../../threadAccess.ts";
import { LearnToolkit } from "./tools.ts";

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

export const layer = McpToolAccess.toLayer(LearnToolkit, {
  learn_read_node: McpToolAccess.reads(({ workspaceRoot, courseId, nodeSlug }) =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const target = { workspaceRoot, ...(courseId === undefined ? {} : { courseId }) };
      const tree = yield* learn.getTree(target);
      if (nodeSlug === undefined) return { tree };
      return { tree, node: yield* learn.readNode({ ...target, nodeSlug }) };
    }).pipe(Effect.mapError(toMcpFailure)),
  ),
  learn_propose_patch: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      yield* refusePlanMode;
      const learn = yield* LearnService.LearnService;
      return yield* learn.proposePatch(input).pipe(Effect.mapError(toMcpFailure));
    }),
  ),
  // The check command comes from the course, so running it is running code there: the bar a
  // terminal sets, which only a caller with the broadest modes here meets.
  learn_run_check: McpToolAccess.writesOwnerWork("run a course's check command", (input) =>
    Effect.gen(function* () {
      const learn = yield* LearnService.LearnService;
      const node = yield* learn.runCheck(input).pipe(Effect.mapError(toMcpFailure));
      if (node.lastCheck === undefined) return yield* unavailable();
      return {
        nodeSlug: node.slug,
        status: node.status,
        check: node.lastCheck,
        ...(node.twinRep === undefined ? {} : { twinRep: node.twinRep }),
      };
    }),
  ),
  learn_record_external_check: McpToolAccess.writesWithCapability((input) =>
    Effect.gen(function* () {
      yield* refusePlanMode;
      const learn = yield* LearnService.LearnService;
      const node = yield* learn.recordExternalCheck(input).pipe(Effect.mapError(toMcpFailure));
      if (node.lastCheck === undefined) return yield* unavailable();
      return {
        nodeSlug: node.slug,
        status: node.status,
        check: node.lastCheck,
        ...(node.twinRep === undefined ? {} : { twinRep: node.twinRep }),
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
});
