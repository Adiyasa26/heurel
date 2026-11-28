import {
  LearnCheckResult,
  LearnCourseId,
  LearnNodeDocument,
  LearnNodeStatus,
  LearnPatchRecord,
  LearnProposePatchInput,
  LearnRunCheckInput,
  LearnSlug,
  LearnTreeSnapshot,
  LearnTwinRep,
  OrchestratorMcpFailure,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as LearnService from "../../../learn/LearnService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LearnService.LearnService,
  ],
};

const LearnReadNodeTool = Tool.make("learn_read_node", {
  ...shared,
  description:
    "Read a T3 Learn course in a workspace (its course/ folder): the tree with each node's status and, with nodeSlug, that node's material as the learner sees it, pending proposals, revealed hints, and last check.",
  parameters: Schema.Struct({
    workspaceRoot: TrimmedNonEmptyString.annotate({
      description: "Absolute path of the folder holding course/.",
    }),
    courseId: Schema.optionalKey(LearnCourseId),
    nodeSlug: Schema.optionalKey(LearnSlug),
  }),
  success: Schema.Struct({
    tree: LearnTreeSnapshot,
    node: Schema.optionalKey(LearnNodeDocument),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const LearnProposePatchTool = Tool.make("learn_propose_patch", {
  ...shared,
  description:
    "Propose one change to a T3 Learn node for the learner to accept or discard: answer, rewrite, insert, split (a child node), or attach (check, example, reference). Anchor it to the quoted text it is about. It stays pending in .t3learn; course files never change.",
  parameters: LearnProposePatchInput,
  success: LearnPatchRecord,
}).annotate(Tool.Destructive, false);

const LearnRunCheckTool = Tool.make("learn_run_check", {
  ...shared,
  description:
    "Run a T3 Learn node's check command in its workspace and record the result. Pick the node by nodeSlug or by its exercise filePath; defaults to the active node. Needs full access.",
  parameters: LearnRunCheckInput,
  success: Schema.Struct({
    nodeSlug: LearnSlug,
    status: LearnNodeStatus,
    check: LearnCheckResult,
    twinRep: Schema.optionalKey(LearnTwinRep),
  }),
}).annotate(Tool.Destructive, false);

export const LearnToolkit = Toolkit.make(
  LearnReadNodeTool,
  LearnProposePatchTool,
  LearnRunCheckTool,
);
