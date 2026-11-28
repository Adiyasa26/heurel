import * as Schema from "effect/Schema";

import { NonNegativeInt } from "./baseSchemas.ts";

/** postMessage protocol between the `/learn-pane` page and the editor that frames it. */
const HOST_BRIDGE_PROTOCOL_VERSION = 1;

const HostFilePath = Schema.String.check(Schema.isMaxLength(4_096));

export const HostBridgeDiagnostic = Schema.Struct({
  filePath: HostFilePath,
  line: NonNegativeInt,
  column: Schema.optional(NonNegativeInt),
  severity: Schema.Literals(["error", "warning", "info"]),
  message: Schema.String.check(Schema.isMaxLength(10_000)),
  source: Schema.optional(Schema.String),
  code: Schema.optional(Schema.String),
});
export type HostBridgeDiagnostic = typeof HostBridgeDiagnostic.Type;

export const HostBridgeContext = Schema.Struct({
  activeFile: Schema.optional(HostFilePath),
  selection: Schema.optional(
    Schema.Struct({
      filePath: HostFilePath,
      startLine: NonNegativeInt,
      endLine: NonNegativeInt,
      text: Schema.String.check(Schema.isMaxLength(100_000)),
    }),
  ),
  diagnostics: Schema.Array(HostBridgeDiagnostic),
  dirty: Schema.Boolean,
});
export type HostBridgeContext = typeof HostBridgeContext.Type;

export const HostToPaneMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("host:hello"),
    protocolVersion: Schema.Literal(HOST_BRIDGE_PROTOCOL_VERSION),
    hostKind: Schema.Literals(["vscode", "standalone"]),
    workspaceRoot: Schema.optional(HostFilePath),
  }),
  Schema.Struct({ type: Schema.Literal("host:context"), context: HostBridgeContext }),
  Schema.Struct({ type: Schema.Literal("host:fileSaved"), filePath: HostFilePath }),
  Schema.Struct({
    type: Schema.Literal("host:authBootstrap"),
    token: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_192)),
  }),
]);
export type HostToPaneMessage = typeof HostToPaneMessage.Type;

export const PaneToHostMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("pane:ready"),
    protocolVersion: Schema.Literal(HOST_BRIDGE_PROTOCOL_VERSION),
  }),
  Schema.Struct({
    type: Schema.Literal("pane:openFile"),
    filePath: HostFilePath,
    line: Schema.optional(NonNegativeInt),
    column: Schema.optional(NonNegativeInt),
  }),
  Schema.Struct({
    type: Schema.Literal("pane:requestApplyPatch"),
    filePath: HostFilePath,
    proposedContent: Schema.String.check(Schema.isMaxLength(1_000_000)),
    summary: Schema.String.check(Schema.isMaxLength(500)),
  }),
  Schema.Struct({ type: Schema.Literal("pane:requestContext") }),
]);
export type PaneToHostMessage = typeof PaneToHostMessage.Type;
