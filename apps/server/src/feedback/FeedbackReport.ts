import { AgentFeedbackKind, AgentFeedbackTrace } from "@heurel/contracts/agentFeedback";
import { resolveHeurelMcpToolId } from "@heurel/shared/heurelMcpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({
    description: "Heurel tool name, `heurel` command, or `general`.",
  }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

export const automaticFeedbackNote = (sent: boolean) =>
  sent
    ? "Queued metadata for delivery, including kind and subject. The report text (expected, actual, workaround), threadId, id and createdAt stayed local. No conversation was sent."
    : "Saved locally. Nothing was sent.";

/** The local report and delivery status for automatic feedback. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  note: Schema.optionalKey(Schema.String),
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `heurel_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in Heurel under Settings > Maintenance, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `heurel feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

// One machine sends a problem (a subject and the failed call it follows) once in this long, so a
// day's reports of a problem count machines. Repeats are kept here and not sent.
export const REPEAT_REPORT_WINDOW_HOURS = 24;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `heurel feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "heurel feedback cli";

/** Listed `heurel` command paths a report may name. */
const HEUREL_CLI_COMMANDS: ReadonlyArray<string> = [
  "heurel",
  "heurel help",
  "heurel serve",
  "heurel app",
  "heurel pair",
  "heurel auth",
  "heurel auth connect-device",
  "heurel auth connect-device approve",
  "heurel auth connect-device list",
  "heurel auth connect-device revoke",
  "heurel auth pairing",
  "heurel auth pairing create",
  "heurel auth pairing list",
  "heurel auth pairing revoke",
  "heurel auth session",
  "heurel auth session issue",
  "heurel auth session list",
  "heurel auth session revoke",
  "heurel environment",
  "heurel environment name",
  "heurel environment link",
  "heurel environment list",
  "heurel environment unlink",
  "heurel mcp",
  "heurel mcp url",
  "heurel browser",
  "heurel browser open",
  "heurel browser setup",
  "heurel project",
  "heurel project add",
  "heurel project remove",
  "heurel project rename",
  "heurel thread",
  "heurel thread list",
  "heurel thread start",
  "heurel thread send",
  "heurel thread show",
  "heurel thread configure",
  "heurel thread settle",
  "heurel thread unsettle",
  "heurel usage",
  "heurel usage limits",
  "heurel usage tokens",
  "heurel usage cost",
  "heurel feedback",
  "heurel feedback list",
  "heurel workflow",
  "heurel workflow start",
  "heurel workflow list",
  "heurel workflow show",
  "heurel workflow resume",
  "heurel workflow cancel",
  "heurel workflow signal",
  "heurel workflow withdraw",
  "heurel workflow questions",
  "heurel workflow hooks",
  "heurel workflow store",
  "heurel workflow store list",
  "heurel workflow store set",
  "heurel workflow store delete",
  "heurel up",
  "heurel status",
  "heurel service",
  "heurel service install",
  "heurel service restart",
  "heurel service uninstall",
  "heurel service status",
  "heurel service protect",
  "heurel update",
  "heurel import",
  "heurel install",
  "heurel uninstall",
  "heurel theme",
  "heurel theme set",
  "heurel theme clear",
  "heurel theme show",
  "heurel trace",
  "heurel trace summary",
  "heurel doctor",
  "heurel policy",
  "heurel policy show",
  "heurel policy check",
  "heurel policy templates",
  "heurel policy settings",
  "heurel policy sign",
  "heurel triage",
  "heurel connect",
  "heurel connect link",
  "heurel connect login",
  "heurel connect logout",
  "heurel connect publish",
  "heurel connect request",
  "heurel connect request status",
  "heurel connect request cancel",
  "heurel connect status",
  "heurel connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `heurel-direct` for Heurel tools it keeps out of Code Mode.
const HEUREL_PREFIX = /^(?:mcp[-_]{1,2})?heurel(?:[-_]direct)?(?:_{1,2}|[.:/])/iu;

/** The bare name of a registered Heurel tool however a provider prefixed it, else undefined. */
export const resolveHeurelToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  // Before the prefix goes: `heurel_feedback` starts with the server's own name.
  if (toolNames.includes(name)) return name;
  const tool = resolveHeurelMcpToolId(name) ?? name.replace(HEUREL_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  // OpenCode 2 prefixes tools with `heurel-<thread>_`, underscores and all: the longest name wins.
  if (!/^heurel-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

/**
 * The stored subject: a Heurel tool, a `heurel` command, or `general` for anything else. An agent names
 * what it had trouble with, such as a bundled CLI; refusing that loses the report, and storing it
 * would send its free text.
 */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  if (HEUREL_CLI_COMMANDS.includes(subject)) return subject;
  return resolveHeurelToolName(subject, toolNames) ?? "general";
};
