import {
  LearnCheckResult,
  LearnCourseId,
  LearnFsrsState,
  LearnJournalProposal,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnNodeStatus,
  LearnObservationScreenshotPayload,
  LearnObservationStatus,
  LearnPatchRecord,
  LearnProposeJournalInput,
  LearnProposePatchInput,
  LearnRecordExternalCheckInput,
  LearnRecordMistakeInput,
  LearnRequestSnapshotInput,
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
import * as LearnObservationBroker from "../../LearnObservationBroker.ts";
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
    "Run a T3 Learn node's check command in its workspace and record the result. Pick the node by nodeSlug or by its exercise filePath; defaults to the active node. A locked node's result is not recorded. Pass recordProgress: false to run a check without touching the learner's progress, as when testing a starter stub you authored. Needs full access, except with attachmentId: on a node checked by a saved Office file, that grades a file attached to your own thread (or a learn-check upload) instead, and needs only write access.",
  parameters: LearnRunCheckInput,
  success: Schema.Struct({
    nodeSlug: LearnSlug,
    status: LearnNodeStatus,
    check: LearnCheckResult,
    twinRep: Schema.optionalKey(LearnTwinRep),
  }),
}).annotate(Tool.Destructive, false);

const LearnRecordExternalCheckTool = Tool.make("learn_record_external_check", {
  ...shared,
  description:
    "Record an external (visual, UIA, file, or rubric) check verdict for a T3 Learn node, updating mastery status, FSRS review scheduling, rubric criteria, and the Mistake Journal.",
  parameters: LearnRecordExternalCheckInput,
  success: Schema.Struct({
    nodeSlug: LearnSlug,
    status: LearnNodeStatus,
    check: LearnCheckResult,
    twinRep: Schema.optionalKey(LearnTwinRep),
    fsrs: Schema.optionalKey(LearnFsrsState),
  }),
}).annotate(Tool.Destructive, false);

const LearnRecordMistakeTool = Tool.make("learn_record_mistake", {
  ...shared,
  description:
    "Record a structured Mistake Journal entry (system, concept, application, or mechanical) on a T3 Learn node so the learner can drill and graduate it across clean unassisted reps.",
  parameters: LearnRecordMistakeInput,
  success: Schema.Struct({
    nodeSlug: LearnSlug,
    status: LearnNodeStatus,
    mistakes: Schema.Array(LearnMistakeEntry),
  }),
}).annotate(Tool.Destructive, false);

const LearnJournalAppendTool = Tool.make("learn_journal_append", {
  ...shared,
  description:
    "Propose one entry (mission, handoff, or insight) for the learner's Soft Learning Journal (.t3learn/journal.md). Stays pending until the learner accepts or discards it; never writes journal.md directly.",
  parameters: LearnProposeJournalInput,
  success: LearnJournalProposal,
}).annotate(Tool.Destructive, false);

export const LearnRequestSnapshotResult = Schema.Struct({
  status: LearnObservationStatus,
  message: Schema.String,
  appName: Schema.optionalKey(Schema.String),
  windowTitle: Schema.optionalKey(Schema.String),
  accessibleText: Schema.optionalKey(Schema.String),
  askReason: Schema.optionalKey(Schema.String),
  screenshot: Schema.optionalKey(LearnObservationScreenshotPayload),
});
export type LearnRequestSnapshotResult = typeof LearnRequestSnapshotResult.Type;

export const LearnRequestSnapshotTool = Tool.make("learn_request_snapshot", {
  description:
    "Request one snapshot of the learner's locked desktop window during T3 Learn Hands-On. Prompts the learner when needed. If status is not captured, ask the learner to Snap instead and never describe the screen.",
  parameters: LearnRequestSnapshotInput,
  success: LearnRequestSnapshotResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LearnObservationBroker.LearnObservationBroker,
  ],
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

export const LearnSnapshotToolkit = Toolkit.make(LearnRequestSnapshotTool);

export const LearnToolkit = Toolkit.make(
  LearnReadNodeTool,
  LearnProposePatchTool,
  LearnRunCheckTool,
  LearnRecordExternalCheckTool,
  LearnRecordMistakeTool,
  LearnJournalAppendTool,
);
