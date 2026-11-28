import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Semantic, order-free node names: `type-narrowing`, never `01-type-narrowing`. */
export const LEARN_SLUG_PATTERN = /^(?!\d+(?:-|$))[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const LearnSlug = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.isPattern(LEARN_SLUG_PATTERN),
);
export type LearnSlug = typeof LearnSlug.Type;

export const LearnCourseId = Schema.String.check(
  Schema.isMaxLength(80),
  Schema.isPattern(LEARN_SLUG_PATTERN),
);
export type LearnCourseId = typeof LearnCourseId.Type;

export const LearnZoomLevel = Schema.Literals(["material", "sheet", "cue"]);
export type LearnZoomLevel = typeof LearnZoomLevel.Type;

export const LearnNodeStatus = Schema.Literals([
  "locked",
  "active",
  "assisted",
  "verified",
  "owned",
  "stub",
]);
export type LearnNodeStatus = typeof LearnNodeStatus.Type;

export const LearnHintLevel = Schema.Literals([0, 1, 2, 3, 4]);
export type LearnHintLevel = typeof LearnHintLevel.Type;

/** W3C-style quote selector plus a position hint, so an anchor survives edits around it. */
export const LearnSelectionAnchor = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(20_000)),
  start: NonNegativeInt,
  end: NonNegativeInt,
  prefix: Schema.String.check(Schema.isMaxLength(512)),
  suffix: Schema.String.check(Schema.isMaxLength(512)),
  headingPath: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
});
export type LearnSelectionAnchor = typeof LearnSelectionAnchor.Type;

export const LearnMisconceptionRule = Schema.Struct({
  pattern: TrimmedNonEmptyString.check(Schema.isMaxLength(512)),
  tag: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  feedback: TrimmedNonEmptyString.check(Schema.isMaxLength(2_000)),
});
export type LearnMisconceptionRule = typeof LearnMisconceptionRule.Type;

export const LearnCheckSpec = Schema.Struct({
  command: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  /** Relative to the workspace root, which it may not leave. */
  cwd: Schema.optional(Schema.String.check(Schema.isMaxLength(1_024))),
  /** Capped by the server's own ceiling. */
  timeoutMs: Schema.optional(Schema.Number),
  misconceptionRules: Schema.optional(Schema.Array(LearnMisconceptionRule)),
});
export type LearnCheckSpec = typeof LearnCheckSpec.Type;

const LearnMarkdown = Schema.String.check(Schema.isMaxLength(100_000));

export const LearnPatchOp = Schema.Union([
  Schema.Struct({ op: Schema.Literal("answer"), explanation: LearnMarkdown }),
  Schema.Struct({ op: Schema.Literal("rewrite"), replacement: LearnMarkdown }),
  Schema.Struct({
    op: Schema.Literal("insert"),
    markdown: LearnMarkdown,
    position: Schema.Literals(["before", "after"]),
  }),
  Schema.Struct({
    op: Schema.Literal("split"),
    childSlug: LearnSlug,
    childTitle: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
    childMaterial: LearnMarkdown,
    childSheet: Schema.optional(LearnMarkdown),
    childCue: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
    checkSpec: Schema.optional(LearnCheckSpec),
  }),
  Schema.Struct({
    op: Schema.Literal("attach"),
    kind: Schema.Literals(["check", "example", "reference"]),
    title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
    markdown: Schema.optional(LearnMarkdown),
    checkSpec: Schema.optional(LearnCheckSpec),
  }),
]);
export type LearnPatchOp = typeof LearnPatchOp.Type;

export const LearnPatchStatus = Schema.Literals([
  "pending",
  "accepted",
  "discarded",
  "reverted",
  "orphaned",
]);
export type LearnPatchStatus = typeof LearnPatchStatus.Type;

export const LearnPatchRecord = Schema.Struct({
  id: TrimmedNonEmptyString,
  courseId: LearnCourseId,
  nodeSlug: LearnSlug,
  op: LearnPatchOp,
  anchor: Schema.optional(LearnSelectionAnchor),
  status: LearnPatchStatus,
  summary: Schema.String.check(Schema.isMaxLength(500)),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LearnPatchRecord = typeof LearnPatchRecord.Type;

export const LearnCheckReasonCode = Schema.Literals([
  "exit_nonzero",
  "timeout",
  "no_check",
  "spawn_error",
]);
export type LearnCheckReasonCode = typeof LearnCheckReasonCode.Type;

export const LearnCheckResult = Schema.Struct({
  passed: Schema.Boolean,
  exitCode: Schema.NullOr(Schema.Number),
  /** The tail of combined stdout and stderr. */
  output: Schema.String,
  truncated: Schema.Boolean,
  reasonCode: Schema.optional(LearnCheckReasonCode),
  misconceptionTag: Schema.optional(Schema.String),
  feedback: Schema.optional(Schema.String),
  usedDirenv: Schema.Boolean,
  ranAt: IsoDateTime,
});
export type LearnCheckResult = typeof LearnCheckResult.Type;

/**
 * A fresh variant of the node's exercise, issued once help reaches the fragment rung. With its
 * own check it passes only on that check; without one, on the next passing node check.
 */
export const LearnTwinRep = Schema.Struct({
  id: TrimmedNonEmptyString,
  nodeSlug: LearnSlug,
  conceptTag: Schema.String,
  prompt: Schema.String,
  checkSpec: Schema.optional(LearnCheckSpec),
  status: Schema.Literals(["pending", "passed"]),
  createdAt: IsoDateTime,
});
export type LearnTwinRep = typeof LearnTwinRep.Type;

export const LearnHintStep = Schema.Struct({
  level: Schema.Literals([1, 2, 3, 4]),
  kind: Schema.Literals(["nudge", "concept", "fragment", "reveal"]),
  text: Schema.String,
  marksAssisted: Schema.Boolean,
});
export type LearnHintStep = typeof LearnHintStep.Type;

export const LearnTreeNodeSummary = Schema.Struct({
  slug: LearnSlug,
  title: Schema.String,
  parentSlug: Schema.optional(LearnSlug),
  childrenSlugs: Schema.Array(LearnSlug),
  status: LearnNodeStatus,
  hasCheck: Schema.Boolean,
  isOverlaySplit: Schema.Boolean,
  pendingProposalCount: NonNegativeInt,
  orphanedPatchCount: NonNegativeInt,
  hasPendingTwinRep: Schema.Boolean,
});
export type LearnTreeNodeSummary = typeof LearnTreeNodeSummary.Type;

export const LearnZoomContent = Schema.Struct({
  material: Schema.String,
  sheet: Schema.String,
  cue: Schema.String,
});
export type LearnZoomContent = typeof LearnZoomContent.Type;

export const LearnNodeDocument = Schema.Struct({
  courseId: LearnCourseId,
  slug: LearnSlug,
  title: Schema.String,
  parentSlug: Schema.optional(LearnSlug),
  childrenSlugs: Schema.Array(LearnSlug),
  status: LearnNodeStatus,
  hasCheck: Schema.Boolean,
  zoomContent: LearnZoomContent,
  baseMaterial: Schema.String,
  activePatches: Schema.Array(LearnPatchRecord),
  pendingProposals: Schema.Array(LearnPatchRecord),
  orphanedPatches: Schema.Array(LearnPatchRecord),
  checkSpec: Schema.optional(LearnCheckSpec),
  hintLevel: LearnHintLevel,
  /** Only the rungs already revealed. */
  hints: Schema.Array(LearnHintStep),
  twinRep: Schema.optional(LearnTwinRep),
  lastCheck: Schema.optional(LearnCheckResult),
  /** Workspace-relative path of the node's exercise file, only when it stays inside the workspace. */
  exercisePath: Schema.optional(Schema.String.check(Schema.isMaxLength(1_024))),
});
export type LearnNodeDocument = typeof LearnNodeDocument.Type;

export const LearnTreeSnapshot = Schema.Struct({
  courseId: LearnCourseId,
  title: Schema.String,
  workspaceRoot: Schema.String,
  courseDir: Schema.String,
  activeNodeSlug: Schema.optional(LearnSlug),
  nodes: Schema.Array(LearnTreeNodeSummary),
  updatedAt: IsoDateTime,
});
export type LearnTreeSnapshot = typeof LearnTreeSnapshot.Type;

const LearnWorkspaceFields = {
  /** Absolute path to the folder holding `course/`. */
  workspaceRoot: TrimmedNonEmptyString.check(Schema.isMaxLength(4_096)),
  /** Defaults to the course's own id, or one derived from the workspace folder. */
  courseId: Schema.optional(LearnCourseId),
};

export const LearnGetTreeInput = Schema.Struct(LearnWorkspaceFields);
export type LearnGetTreeInput = typeof LearnGetTreeInput.Type;

export const LearnReadNodeInput = Schema.Struct({ ...LearnWorkspaceFields, nodeSlug: LearnSlug });
export type LearnReadNodeInput = typeof LearnReadNodeInput.Type;

export const LearnProposePatchInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
  op: LearnPatchOp,
  anchor: Schema.optional(LearnSelectionAnchor),
  summary: Schema.String.check(Schema.isMaxLength(500)),
});
export type LearnProposePatchInput = typeof LearnProposePatchInput.Type;

export const LearnResolvePatchAction = Schema.Literals(["accept", "discard", "revert", "reanchor"]);
export type LearnResolvePatchAction = typeof LearnResolvePatchAction.Type;

export const LearnResolvePatchInput = Schema.Struct({
  ...LearnWorkspaceFields,
  patchId: TrimmedNonEmptyString,
  action: LearnResolvePatchAction,
  /** Required for `reanchor`. */
  anchor: Schema.optional(LearnSelectionAnchor),
});
export type LearnResolvePatchInput = typeof LearnResolvePatchInput.Type;

export const LearnRequestHintInput = Schema.Struct({
  ...LearnWorkspaceFields,
  nodeSlug: LearnSlug,
});
export type LearnRequestHintInput = typeof LearnRequestHintInput.Type;

export const LearnRunCheckInput = Schema.Struct({
  ...LearnWorkspaceFields,
  /** Picks the node; otherwise the node whose exercise is `filePath`, then the active node. */
  nodeSlug: Schema.optional(LearnSlug),
  filePath: Schema.optional(Schema.String.check(Schema.isMaxLength(4_096))),
});
export type LearnRunCheckInput = typeof LearnRunCheckInput.Type;

export const LearnInitStarterCourseInput = Schema.Struct({
  workspaceRoot: LearnWorkspaceFields.workspaceRoot,
});
export type LearnInitStarterCourseInput = typeof LearnInitStarterCourseInput.Type;

export const LearnRpcErrorCode = Schema.Literals([
  "invalid_request",
  "not_found",
  "conflict",
  "unavailable",
]);
export type LearnRpcErrorCode = typeof LearnRpcErrorCode.Type;

export class LearnRpcError extends Schema.TaggedError<LearnRpcError>()("LearnRpcError", {
  code: LearnRpcErrorCode,
  message: TrimmedNonEmptyString,
}) {}
