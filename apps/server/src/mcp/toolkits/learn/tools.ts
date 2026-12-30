import { TrimmedNonEmptyString, PositiveInt } from "@heurel/contracts/baseSchemas";
import {
  LearnCheckResult,
  LearnCompileCourseInput,
  LearnCourseCompileReport,
  LearnCourseId,
  LearnFsrsState,
  LearnJournalProposal,
  LearnMistakeEntry,
  LearnNodeDocument,
  LearnNodeStatus,
  LearnMaterialId,
  LearnPatchRecord,
  LearnPreflightInput,
  LearnPreflightResult,
  LearnProposeJournalInput,
  LearnProposePatchInput,
  LearnRecordExternalCheckInput,
  LearnRecordMistakeInput,
  LearnRunCheckInput,
  LearnSlug,
  LearnTreeSnapshot,
  LearnTwinRep,
} from "@heurel/contracts/learn";
import {
  LearnObservationScreenshotPayload,
  LearnObservationStatus,
  LearnRequestSnapshotInput,
} from "@heurel/contracts/learnObservation";
import { OrchestratorMcpFailure } from "@heurel/contracts/orchestratorMcp";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import * as McpSchema from "effect/ai/McpSchema";

import * as LearnCourseSearchService from "../../../learn/LearnCourseSearchService.ts";
import * as LearnService from "../../../learn/LearnService.ts";
import * as LearnSourceReader from "../../../learn/LearnSourceReader.ts";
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
    "Read a Heurel tree or, with nodeSlug, a node's material, pending proposals, hints, last check.",
  parameters: Schema.Struct({
    workspaceRoot: TrimmedNonEmptyString.annotate({
      description: "Folder holding course/.",
    }),
    courseId: Schema.optionalKey(LearnCourseId),
    nodeSlug: Schema.optionalKey(LearnSlug),
  }),
  success: Schema.Struct({
    tree: Schema.optionalKey(LearnTreeSnapshot),
    node: Schema.optionalKey(LearnNodeDocument),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const LearnReadSourceTool = Tool.make("learn_read_source", {
  ...shared,
  description:
    "Read the learner's own files and past courses attached to this chat's course. Without sourceId, lists them.",
  parameters: Schema.Struct({
    workspaceRoot: TrimmedNonEmptyString,
    sourceId: Schema.optionalKey(LearnMaterialId),
    page: Schema.optionalKey(PositiveInt).annotate({ description: "Start here." }),
    find: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(200))).annotate({
      description: "Words to look for.",
    }),
  }),
  success: Schema.Struct({ text: Schema.String }),
  dependencies: [...shared.dependencies, LearnSourceReader.LearnSourceReader],
})
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients)
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const LearnSearchCourseTool = Tool.make("learn_search_course", {
  ...shared,
  description:
    "Search this chat's course: lessons, the learner's shared notes and their own files. Each result has a link to cite.",
  parameters: Schema.Struct({
    workspaceRoot: TrimmedNonEmptyString,
    query: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
    scopes: Schema.optionalKey(
      Schema.Array(Schema.Literals(LearnCourseSearchService.LEARN_SEARCH_SCOPES)).check(
        Schema.isMaxLength(3),
      ),
    ),
    limit: Schema.optionalKey(PositiveInt),
  }),
  success: Schema.Struct({ text: Schema.String }),
  dependencies: [...shared.dependencies, LearnCourseSearchService.LearnCourseSearchService],
})
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients)
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const LearnReadPageTool = Tool.make("learn_read_page", {
  ...shared,
  description:
    "Read the text of one public web page while you teach or write this chat's course. At most 10 pages per turn.",
  parameters: Schema.Struct({
    workspaceRoot: TrimmedNonEmptyString,
    url: TrimmedNonEmptyString,
    page: Schema.optionalKey(PositiveInt).annotate({ description: "Start here." }),
  }),
  success: Schema.Struct({ text: Schema.String }),
  dependencies: [...shared.dependencies, LearnSourceReader.LearnSourceReader],
})
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenWhileWebPagesOff)
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.OpenWorld, true);

const LearnProposePatchTool = Tool.make("learn_propose_patch", {
  ...shared,
  description:
    "Propose an anchored node patch (answer, rewrite, insert, split, attach) in .heurel-learn; never edits course/. The learner is asked to accept it. To suggest an extra lesson, also one with its own check (split), or an extra example (attach), give a one-sentence reason in the learner's language and the trigger.",
  parameters: LearnProposePatchInput,
  success: LearnPatchRecord,
}).annotate(Tool.Destructive, false);

const LearnRunCheckTool = Tool.make("learn_run_check", {
  ...shared,
  description:
    "Run a node check (nodeSlug, filePath, or active node; variant 'main' or 'twin'). Pass recordProgress: false to dry-run. Needs full access, or write access with attachmentId (uploaded/thread Office file).",
  parameters: LearnRunCheckInput,
  success: Schema.Struct({
    nodeSlug: LearnSlug,
    status: LearnNodeStatus,
    check: LearnCheckResult,
    twinRep: Schema.optionalKey(LearnTwinRep),
  }),
}).annotate(Tool.Destructive, false);

const LearnPreflightTool = Tool.make("learn_preflight", {
  ...shared,
  description:
    "Check if this machine has the runtime toolchain for a course's checks; runs no course code.",
  parameters: LearnPreflightInput,
  success: LearnPreflightResult,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const LearnCompileCourseTool = Tool.make("learn_compile_course", {
  ...shared,
  description:
    "Validate course DAG, verification tiers, safe check commands, quizzes, and twin distinctness. dryRunChecks: true (full access) dry-runs checks without recording progress.",
  parameters: LearnCompileCourseInput,
  success: LearnCourseCompileReport,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);

const LearnRecordExternalCheckTool = Tool.make("learn_record_external_check", {
  ...shared,
  description:
    "Record an external (visual, UIA, file, or rubric) check verdict for a node, updating mastery, FSRS, rubric, and mistakes.",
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
    "Record a Mistake Journal entry (system, concept, application, or mechanical) on a node to drill via clean unassisted reps.",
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
    "Propose a pending journal entry (mission, handoff, or insight) for learner review; never writes .heurel-learn/journal.md directly.",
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
    "Request a snapshot of the learner's locked Hands-On window. Unless captured, ask the learner to Snap and never describe the screen.",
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
  LearnReadSourceTool,
  LearnSearchCourseTool,
  LearnReadPageTool,
  LearnProposePatchTool,
  LearnRunCheckTool,
  LearnPreflightTool,
  LearnCompileCourseTool,
  LearnRecordExternalCheckTool,
  LearnRecordMistakeTool,
  LearnJournalAppendTool,
);
