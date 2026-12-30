import * as Schema from "effect/Schema";
import type { DatabaseMigrationProgress } from "./server.ts";
import type { PreviewCaptureFailureEncoded } from "./previewCapture.ts";

import { SnapShotSource } from "./chatAttachment.ts";
import { EnvironmentId, PortSchema, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { BrowserProfileId } from "./browserProfile.ts";
import type {
  BrowserImportResult,
  BrowserImportSource,
  BrowserImportSourceId,
} from "./browserImport.ts";
import { AuthAccessTokenResult, AuthSessionState } from "./auth.ts";
import { AdvertisedEndpoint } from "./remoteAccess.ts";
import { ExecutionEnvironmentDescriptor } from "./environment.ts";
import {
  type ClientSettings,
  DESKTOP_LEARN_SHORTCUTS,
  DesktopLearnShortcutAction,
  type QuitConfirmationMode,
  SnapShotShortcut,
} from "./settings.ts";
import type { EditorId } from "./editor.ts";
import { KeybindingShortcut, type PreviewForwardedShortcut } from "./keybindings.ts";
import { LearnTargetSurface } from "./learn.ts";

import type {
  DesktopAppActivationRequest,
  DesktopAppActivationResponse,
} from "./desktopAppActivation.ts";

export interface ContextMenuItem<T extends string = string> {
  id: T;
  label: string;
  detail?: string;
  destructive?: boolean;
  disabled?: boolean;
  header?: boolean;
  icon?: string;
  /** PNG data URL; takes precedence over `icon`. */
  iconImage?: string;
  separatorBefore?: boolean;
  checked?: boolean;
  children?: readonly ContextMenuItem<T>[];
}

export type QuitShortcutHintEvent =
  | { readonly state: "down"; readonly mode: Exclude<QuitConfirmationMode, "direct"> }
  | { readonly state: "up" };

export interface ContextMenuItemSchemaType {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
  readonly header?: boolean;
  readonly icon?: string;
  readonly iconImage?: string;
  readonly separatorBefore?: boolean;
  readonly checked?: boolean;
  readonly children?: readonly ContextMenuItemSchemaType[];
}

export const ContextMenuItemSchema: Schema.Codec<ContextMenuItemSchemaType> = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  detail: Schema.optionalKey(Schema.String),
  destructive: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean),
  header: Schema.optionalKey(Schema.Boolean),
  icon: Schema.optionalKey(Schema.String),
  iconImage: Schema.optionalKey(Schema.String),
  separatorBefore: Schema.optionalKey(Schema.Boolean),
  checked: Schema.optionalKey(Schema.Boolean),
  children: Schema.optionalKey(
    Schema.Array(
      Schema.suspend((): Schema.Codec<ContextMenuItemSchemaType> => ContextMenuItemSchema),
    ),
  ),
});

// Native menus opened from the keyboard select their first item, which is what
// moves a screen reader into the menu. Electron assumes a mouse unless told.
export const ContextMenuSource = Schema.Literals(["mouse", "keyboard"]);
export type ContextMenuSource = typeof ContextMenuSource.Type;

export type DesktopUpdateStatus =
  | "disabled"
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "manual"
  | "downloading"
  | "downloaded"
  | "error";

export type DesktopRuntimeArch = "arm64" | "x64" | "other";
export type DesktopTheme = "light" | "dark" | "system";
export type DesktopUpdateChannel = "latest" | "nightly";
export type DesktopAppStageLabel = "Alpha" | "Beta" | "Dev" | "Nightly";

export const DesktopUpdateStatusSchema = Schema.Literals([
  "disabled",
  "idle",
  "checking",
  "up-to-date",
  "available",
  "manual",
  "downloading",
  "downloaded",
  "error",
]);
export const DesktopRuntimeArchSchema = Schema.Literals(["arm64", "x64", "other"]);
export const DesktopThemeSchema = Schema.Literals(["light", "dark", "system"]);
export const DesktopUpdateChannelSchema = Schema.Literals(["latest", "nightly"]);
export const DesktopAppStageLabelSchema = Schema.Literals(["Alpha", "Beta", "Dev", "Nightly"]);

export interface DesktopAppBranding {
  baseName: string;
  stageLabel: DesktopAppStageLabel;
  displayName: string;
}

export const DesktopAppBrandingSchema = Schema.Struct({
  baseName: Schema.String,
  stageLabel: DesktopAppStageLabelSchema,
  displayName: Schema.String,
});

export const DesktopSnapShotMode = Schema.Literals(["direct", "portal", "unavailable"]);
export type DesktopSnapShotMode = typeof DesktopSnapShotMode.Type;

export const DesktopCaptureExtensionState = Schema.Struct({
  status: Schema.Literals([
    "not-installed",
    "disabled",
    "enabled",
    "restart-required",
    "update-required",
    "extensions-disabled",
    "unsupported",
    "error",
  ]),
  message: Schema.String,
});
export type DesktopCaptureExtensionState = typeof DesktopCaptureExtensionState.Type;

export const DesktopCaptureHelperState = Schema.Struct({
  status: Schema.Literals(["not-installed", "update-required", "ready", "error"]),
  message: Schema.String,
  feedbackAvailable: Schema.optional(Schema.Boolean),
});
export type DesktopCaptureHelperState = typeof DesktopCaptureHelperState.Type;

export const DesktopSnapShotSetupAction = Schema.Literals([
  "install-extension",
  "enable-extension",
  "disable-extension",
  "install-kde-helper",
  "remove-kde-helper",
  "install-hyprland-helper",
  "remove-hyprland-helper",
  "test-mac-capture",
  "allow-screen-recording",
  "allow-accessibility",
  "retry-shortcut",
]);
export type DesktopSnapShotSetupAction = typeof DesktopSnapShotSetupAction.Type;

export const DesktopCaptureConfigRequest = Schema.Struct({
  operation: Schema.Literals(["install", "remove"]),
  chooseFile: Schema.Boolean,
  shortcut: Schema.optional(Schema.String.check(Schema.isMaxLength(80))),
});
export type DesktopCaptureConfigRequest = typeof DesktopCaptureConfigRequest.Type;

export const DesktopCaptureConfigPreview = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  resolvedPath: Schema.String,
  before: Schema.String,
  after: Schema.String,
  shortcut: Schema.String,
  operation: Schema.Literals(["install", "remove"]),
});
export type DesktopCaptureConfigPreview = typeof DesktopCaptureConfigPreview.Type;

export const DesktopCaptureConfigApplied = Schema.Struct({
  backupPath: Schema.NullOr(Schema.String),
  warning: Schema.NullOr(Schema.String),
});
export type DesktopCaptureConfigApplied = typeof DesktopCaptureConfigApplied.Type;

export const DesktopSnapShotState = Schema.Struct({
  mode: DesktopSnapShotMode,
  windows: Schema.optional(Schema.Boolean),
  linuxDesktop: Schema.optional(Schema.Literals(["gnome", "kde", "niri", "hyprland"])),
  linuxBackend: Schema.optional(
    Schema.Literals(["screenshot-portal", "gnome-extension", "niri", "kde", "hyprland", "picker"]),
  ),
  linuxFeedbackAvailable: Schema.optional(Schema.Boolean),
  shortcut: SnapShotShortcut,
  shortcutRegistered: Schema.Boolean,
  shortcutPending: Schema.optional(Schema.Boolean),
  shortcutCanRetry: Schema.optional(Schema.Boolean),
  shortcutLabel: Schema.optional(Schema.String),
  shortcutMessage: Schema.NullOr(Schema.String),
  shortcutBinding: Schema.optional(Schema.String),
  shortcutConfigPath: Schema.optional(Schema.String),
  shortcutActionRegistered: Schema.optional(Schema.Boolean),
  gnomeExtension: Schema.optional(DesktopCaptureExtensionState),
  kdeHelper: Schema.optional(DesktopCaptureHelperState),
  hyprlandHelper: Schema.optional(DesktopCaptureHelperState),
  macPermissions: Schema.optional(
    Schema.Struct({ screenRecording: Schema.Boolean, accessibility: Schema.Boolean }),
  ),
  shortcutVerified: Schema.optional(Schema.Boolean),
  message: Schema.NullOr(Schema.String),
});
export type DesktopSnapShotState = typeof DesktopSnapShotState.Type;

export const DesktopSnapShotShortcutAvailability = Schema.Struct({
  available: Schema.Boolean,
  message: Schema.NullOr(Schema.String),
});
export type DesktopSnapShotShortcutAvailability = typeof DesktopSnapShotShortcutAvailability.Type;

export const DesktopSnapShotId = TrimmedNonEmptyString.check(
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-f0-9-]+$/i),
);
export type DesktopSnapShotId = typeof DesktopSnapShotId.Type;

/** `id` is absent for failures before a capture exists. */
export const DesktopSnapShotEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("requested"), id: DesktopSnapShotId }),
  Schema.Struct({ type: Schema.Literal("started"), id: DesktopSnapShotId }),
  Schema.Struct({ type: Schema.Literal("ready"), id: DesktopSnapShotId }),
  Schema.Struct({ type: Schema.Literal("failed"), id: Schema.optional(DesktopSnapShotId) }),
  Schema.Struct({ type: Schema.Literal("shortcut-changed") }),
]);
export type DesktopSnapShotEvent = typeof DesktopSnapShotEvent.Type;

export const DesktopPendingSnapShot = Schema.Struct({
  id: DesktopSnapShotId,
  name: Schema.String,
  mimeType: Schema.Literal("image/png"),
  sizeBytes: Schema.Int,
  source: SnapShotSource,
});
export type DesktopPendingSnapShot = typeof DesktopPendingSnapShot.Type;

export const DesktopSnapShot = Schema.Struct({
  ...DesktopPendingSnapShot.fields,
  dataUrl: Schema.String,
});
export type DesktopSnapShot = typeof DesktopSnapShot.Type;

export const DesktopSnapShotAnimationDestination = Schema.Struct({
  id: DesktopSnapShotId,
  viewportFrame: Schema.Struct({
    x: Schema.Number,
    y: Schema.Number,
    width: Schema.Number,
    height: Schema.Number,
  }),
  backgroundColor: Schema.String,
  borderColor: Schema.String,
  borderWidth: Schema.Number,
  cornerRadius: Schema.Number,
  details: Schema.optional(
    Schema.Struct({
      appName: SnapShotSource.fields.appName,
      windowTitle: SnapShotSource.fields.windowTitle,
      appIconDataUrl: SnapShotSource.fields.appIconDataUrl,
    }),
  ),
});
export type DesktopSnapShotAnimationDestination = typeof DesktopSnapShotAnimationDestination.Type;

export interface DesktopRuntimeInfo {
  hostArch: DesktopRuntimeArch;
  appArch: DesktopRuntimeArch;
  runningUnderArm64Translation: boolean;
}

export interface DesktopUpdateState {
  /** In-app installation is enabled. Only status "disabled" rules out release checks too. */
  enabled: boolean;
  status: DesktopUpdateStatus;
  channel: DesktopUpdateChannel;
  currentVersion: string;
  hostArch: DesktopRuntimeArch;
  appArch: DesktopRuntimeArch;
  runningUnderArm64Translation: boolean;
  availableVersion: string | null;
  downloadedVersion: string | null;
  releaseNotes: ReadonlyArray<DesktopUpdateReleaseNote>;
  omittedReleaseCount: number;
  downloadPercent: number | null;
  checkedAt: string | null;
  message: string | null;
  errorContext: "check" | "download" | "install" | null;
  canRetry: boolean;
  notAppliedVersion?: string;
  /** Off only because a managed policy rules out this channel; switching channels turns it on. */
  channelBlockedByPolicy?: true;
  /** The check failed only because this build's track differs from the saved `channel`. */
  trackMismatch?: { readonly buildChannel: DesktopUpdateChannel };
}

export interface DesktopUpdateReleaseNote {
  version: string;
  items: ReadonlyArray<string>;
  totalItems: number;
  /** ISO time from the update feed for the offered version, else `YYYY-MM-DD` from a prerelease version. */
  releasedAt?: string;
  /** Paragraph-style summaries from older releases keep their fixes in `items`. */
  intro?: string;
  /** Generated summaries only, for example "275 changes from 22 contributors". */
  stats?: string;
  footer?: string;
}

export const DesktopUpdateReleaseNoteSchema = Schema.Struct({
  version: Schema.String,
  items: Schema.Array(Schema.String),
  totalItems: Schema.Number,
  releasedAt: Schema.optionalKey(Schema.String),
  intro: Schema.optionalKey(Schema.String),
  stats: Schema.optionalKey(Schema.String),
  footer: Schema.optionalKey(Schema.String),
});

export const DesktopUpdateStateSchema = Schema.Struct({
  enabled: Schema.Boolean,
  status: DesktopUpdateStatusSchema,
  channel: DesktopUpdateChannelSchema,
  currentVersion: Schema.String,
  hostArch: DesktopRuntimeArchSchema,
  appArch: DesktopRuntimeArchSchema,
  runningUnderArm64Translation: Schema.Boolean,
  availableVersion: Schema.NullOr(Schema.String),
  downloadedVersion: Schema.NullOr(Schema.String),
  releaseNotes: Schema.Array(DesktopUpdateReleaseNoteSchema),
  omittedReleaseCount: Schema.Number,
  downloadPercent: Schema.NullOr(Schema.Number),
  checkedAt: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
  errorContext: Schema.NullOr(Schema.Literals(["check", "download", "install"])),
  canRetry: Schema.Boolean,
  notAppliedVersion: Schema.optionalKey(Schema.String),
  channelBlockedByPolicy: Schema.optionalKey(Schema.Literal(true)),
  trackMismatch: Schema.optionalKey(Schema.Struct({ buildChannel: DesktopUpdateChannelSchema })),
});

export const DesktopCliCommandStateSchema = Schema.Struct({
  supported: Schema.Boolean,
  installedPath: Schema.NullOr(Schema.String),
  onPath: Schema.Boolean,
  shadowedBy: Schema.optionalKey(Schema.String),
  /** For an installed `heurel` that is off PATH: the shell startup file that adds it, and whether it has. */
  pathSetup: Schema.optionalKey(Schema.Struct({ file: Schema.String, added: Schema.Boolean })),
  /** The app's bundled `heurel` launcher, which runs without Node or a PATH entry. */
  launcherPath: Schema.NullOr(Schema.String),
  /** In WSL-only mode the command is installed in this distro, where the app's server runs. */
  wslDistro: Schema.optionalKey(Schema.String),
});
export type DesktopCliCommandState = typeof DesktopCliCommandStateSchema.Type;

export interface DesktopUpdateActionResult {
  accepted: boolean;
  completed: boolean;
  state: DesktopUpdateState;
}

export const DesktopUpdateActionResultSchema = Schema.Struct({
  accepted: Schema.Boolean,
  completed: Schema.Boolean,
  state: DesktopUpdateStateSchema,
});

export interface DesktopUpdateCheckResult {
  checked: boolean;
  state: DesktopUpdateState;
}

export const DesktopUpdateCheckResultSchema = Schema.Struct({
  checked: Schema.Boolean,
  state: DesktopUpdateStateSchema,
});

export const PRIMARY_LOCAL_ENVIRONMENT_ID = "primary";

export interface DesktopEnvironmentBootstrap {
  // Stable backend identity used to reopen routed projects.
  id: string;
  label: string;
  // Actual distro for this run; id stays wsl:default when tracking the default.
  runningDistro?: string | null;
  httpBaseUrl: string | null;
  wsBaseUrl: string | null;
  bootstrapToken?: string;
}

export const DesktopEnvironmentBootstrapSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  runningDistro: Schema.optionalKey(Schema.NullOr(Schema.String)),
  httpBaseUrl: Schema.NullOr(Schema.String),
  wsBaseUrl: Schema.NullOr(Schema.String),
  bootstrapToken: Schema.optionalKey(Schema.String),
});

export const DesktopSshEnvironmentTargetSchema = Schema.Struct({
  alias: Schema.String,
  hostname: Schema.String,
  username: Schema.NullOr(Schema.String),
  port: Schema.NullOr(Schema.Number),
});
export type DesktopSshEnvironmentTarget = typeof DesktopSshEnvironmentTargetSchema.Type;

export type DesktopSshHostSource = "ssh-config" | "known-hosts";
export const DesktopSshHostSourceSchema = Schema.Literals(["ssh-config", "known-hosts"]);

export interface DesktopDiscoveredSshHost extends DesktopSshEnvironmentTarget {
  source: DesktopSshHostSource;
}

export const DesktopDiscoveredSshHostSchema = Schema.Struct({
  alias: Schema.String,
  hostname: Schema.String,
  username: Schema.NullOr(Schema.String),
  port: Schema.NullOr(Schema.Number),
  source: DesktopSshHostSourceSchema,
});

export interface DesktopSshEnvironmentBootstrap {
  target: DesktopSshEnvironmentTarget;
  httpBaseUrl: string;
  wsBaseUrl: string;
  pairingToken: string | null;
  /** Opaque claim on this exact live forward, returned only when requested. */
  tunnelClaim?: string;
  remotePort?: number;
  remoteServerKind?: "external" | "managed";
}

export const DesktopSshEnvironmentBootstrapSchema = Schema.Struct({
  target: DesktopSshEnvironmentTargetSchema,
  httpBaseUrl: Schema.String,
  wsBaseUrl: Schema.String,
  pairingToken: Schema.NullOr(Schema.String),
  tunnelClaim: Schema.optionalKey(Schema.String),
  remotePort: Schema.optionalKey(Schema.Number),
  remoteServerKind: Schema.optionalKey(Schema.Literals(["external", "managed"])),
});

export interface DesktopSshPasswordPromptRequest {
  requestId: string;
  destination: string;
  username: string | null;
  prompt: string;
  expiresAt: string;
}

export const DesktopSshPasswordPromptCancelledType = "ssh-password-prompt-cancelled" as const;

export const DesktopSshPasswordPromptCancelledResultSchema = Schema.Struct({
  type: Schema.Literal(DesktopSshPasswordPromptCancelledType),
  message: Schema.String,
});

export const DesktopSshEnvironmentEnsureOptionsSchema = Schema.Struct({
  issuePairingToken: Schema.optionalKey(Schema.Boolean),
  claimTunnel: Schema.optionalKey(Schema.Boolean),
});

export type DesktopSshEnvironmentEnsureOptions =
  typeof DesktopSshEnvironmentEnsureOptionsSchema.Type;

export const DesktopSshEnvironmentEnsureInputSchema = Schema.Struct({
  target: DesktopSshEnvironmentTargetSchema,
  options: Schema.optionalKey(DesktopSshEnvironmentEnsureOptionsSchema),
});

export const DesktopSshEnvironmentEnsureResultSchema = Schema.Union([
  DesktopSshEnvironmentBootstrapSchema,
  DesktopSshPasswordPromptCancelledResultSchema,
]);

export const DesktopSshHttpBaseUrlInputSchema = Schema.Struct({
  httpBaseUrl: Schema.String,
});

export const DesktopSshBearerRequestInputSchema = Schema.Struct({
  httpBaseUrl: Schema.String,
  bearerToken: Schema.String,
});

export const DesktopSshBearerBootstrapInputSchema = Schema.Struct({
  httpBaseUrl: Schema.String,
  credential: Schema.String,
});

export const DesktopSshPasswordPromptResolutionInputSchema = Schema.Struct({
  requestId: Schema.String,
  password: Schema.NullOr(Schema.String),
});

export const PersistedSavedEnvironmentRecordSchema = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.String,
  wsBaseUrl: Schema.String,
  httpBaseUrl: Schema.String,
  createdAt: Schema.String,
  lastConnectedAt: Schema.NullOr(Schema.String),
  desktopSsh: Schema.optionalKey(DesktopSshEnvironmentTargetSchema),
  relayManaged: Schema.optionalKey(
    Schema.Struct({
      relayUrl: Schema.String,
    }),
  ),
});
export type PersistedSavedEnvironmentRecord = typeof PersistedSavedEnvironmentRecordSchema.Type;

export type DesktopServerExposureMode = "local-only" | "network-accessible";

export const DesktopServerExposureModeSchema = Schema.Literals([
  "local-only",
  "network-accessible",
]);

export interface DesktopServerExposureState {
  mode: DesktopServerExposureMode;
  endpointUrl: string | null;
  advertisedHost: string | null;
  tailscaleServeEnabled: boolean;
  tailscaleServePort: number;
}

export const DesktopServerExposureStateSchema = Schema.Struct({
  mode: DesktopServerExposureModeSchema,
  endpointUrl: Schema.NullOr(Schema.String),
  advertisedHost: Schema.NullOr(Schema.String),
  tailscaleServeEnabled: Schema.Boolean,
  tailscaleServePort: Schema.Number,
});

export interface PickFolderOptions {
  initialPath?: string | null;
  targetEnvironmentId?: string;
}

export const PickFolderOptionsSchema = Schema.Struct({
  initialPath: Schema.optionalKey(Schema.NullOr(Schema.String)),
  targetEnvironmentId: Schema.optionalKey(Schema.String),
});

/** Oversized files have empty text so the main process never loads their contents. */
export interface PickedThemeFile {
  name: string;
  size: number;
  text: string;
}

export const PickedThemeFileSchema = Schema.Struct({
  name: Schema.String,
  size: Schema.Number,
  text: Schema.String,
});

export interface DesktopWslDistro {
  name: string;
  isDefault: boolean;
  version: 1 | 2;
}

export const DesktopWslDistroSchema = Schema.Struct({
  name: Schema.String,
  isDefault: Schema.Boolean,
  version: Schema.Literals([1, 2]),
});

export interface DesktopWslState {
  enabled: boolean;
  // null means "track the current WSL default distro".
  distro: string | null;
  available: boolean;
  wslOnly: boolean;
  distros: readonly DesktopWslDistro[];
  // Always null in wsl-only mode, which falls back to Windows with a dialog.
  preflightError: string | null;
}

export const DesktopWslStateSchema = Schema.Struct({
  enabled: Schema.Boolean,
  distro: Schema.NullOr(Schema.String),
  available: Schema.Boolean,
  wslOnly: Schema.Boolean,
  distros: Schema.Array(DesktopWslDistroSchema),
  preflightError: Schema.NullOr(Schema.String),
});

export type DesktopPreviewNavStatus =
  | { kind: "Idle" }
  | { kind: "Loading"; url: string; title: string }
  | { kind: "Success"; url: string; title: string }
  | {
      kind: "LoadFailed";
      url: string;
      title: string;
      code: number;
      description: string;
    };

export type DesktopPreviewColorScheme = "system" | "light" | "dark";

export const DesktopPreviewColorSchemeSchema: Schema.Codec<DesktopPreviewColorScheme> =
  Schema.Literals(["system", "light", "dark"]);

export const FAVICON_DATA_URL_MAX_LENGTH = 8192;
export const FAVICON_CAPTURED_AT_MAX = 8_640_000_000_000_000;

export interface DesktopPreviewFavicon {
  dataUrl: string;
  pageUrl: string;
  capturedAt: number;
}

export interface DesktopPreviewTabState {
  tabId: string;
  webContentsId: number | null;
  navStatus: DesktopPreviewNavStatus;
  canGoBack: boolean;
  canGoForward: boolean;
  zoomFactor: number;
  pictureInPicture: boolean;
  colorScheme: DesktopPreviewColorScheme;
  audioMuted: boolean;
  /** Chromium reports playback even when audioMuted is true. */
  audible: boolean;
  controller: "human" | "agent" | "none";
  /** A screenshot or stream of the guest is pending, so the client keeps it painting while hidden. */
  capturing: boolean;
  /** A streamed viewer's panel size, which a fill tab takes while no desktop window shows it. */
  viewerSize: { readonly width: number; readonly height: number } | null;
  favicon?: DesktopPreviewFavicon;
  updatedAt: string;
}

export const DesktopPreviewTabIdSchema = Schema.String.check(Schema.isTrimmed()).check(
  Schema.isNonEmpty(),
);

export interface DesktopPreviewPointerEvent {
  tabId: string;
  phase: "move" | "click";
  x: number;
  y: number;
  sequence: number;
  createdAt: string;
}

export interface DesktopPreviewOpenLinkEvent {
  tabId: string;
  url: string;
  background: boolean;
}

export interface DesktopPreviewFindResultEvent {
  tabId: string;
  activeMatchOrdinal: number;
  matches: number;
}

export const DesktopPreviewRecordingInputSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("pointer"),
    phase: Schema.Literals(["move", "down", "up", "click"]),
    x: Schema.Finite,
    y: Schema.Finite,
    width: Schema.Finite.check(Schema.isGreaterThan(0)),
    height: Schema.Finite.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({
    type: Schema.Literal("key"),
    label: Schema.NullOr(Schema.String.check(Schema.isMaxLength(100))),
    held: Schema.Boolean,
    width: Schema.Finite.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({ type: Schema.Literal("clear") }),
]);
export type DesktopPreviewRecordingInput = typeof DesktopPreviewRecordingInputSchema.Type;
export interface DesktopPreviewRecordingInputEvent {
  readonly tabId: string;
  readonly input: DesktopPreviewRecordingInput;
}

export interface DesktopPreviewWebviewConfig {
  partition: string;
  /** Sandboxed and context-isolated; the picker preload reaches React through a function it runs in the page. */
  webPreferences: string;
  /** Absolute file:// preload URL; null requires disabling element picking. */
  preloadUrl: string | null;
}

export const DesktopPreviewWebviewConfigSchema: Schema.Codec<DesktopPreviewWebviewConfig> =
  Schema.Struct({
    partition: Schema.String,
    webPreferences: Schema.String,
    preloadUrl: Schema.NullOr(Schema.String),
  });

export interface DesktopPreviewAnnotationTheme {
  colorScheme: "light" | "dark";
  radius: string;
  background: string;
  foreground: string;
  popover: string;
  popoverForeground: string;
  primary: string;
  primaryForeground: string;
  muted: string;
  mutedForeground: string;
  accent: string;
  accentForeground: string;
  border: string;
  input: string;
  ring: string;
  fontSans: string;
  fontMono: string;
}

export const DesktopPreviewAnnotationThemeSchema: Schema.Codec<DesktopPreviewAnnotationTheme> =
  Schema.Struct({
    colorScheme: Schema.Literals(["light", "dark"]),
    radius: Schema.String,
    background: Schema.String,
    foreground: Schema.String,
    popover: Schema.String,
    popoverForeground: Schema.String,
    primary: Schema.String,
    primaryForeground: Schema.String,
    muted: Schema.String,
    mutedForeground: Schema.String,
    accent: Schema.String,
    accentForeground: Schema.String,
    border: Schema.String,
    input: Schema.String,
    ring: Schema.String,
    fontSans: Schema.String,
    fontMono: Schema.String,
  });

export interface DesktopPreviewRecordingFrame {
  tabId: string;
  data: string;
  width: number;
  height: number;
  receivedAt: string;
}

export interface DesktopPreviewRecordingArtifact {
  id: string;
  tabId: string;
  path: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export const DesktopPreviewRecordingArtifactSchema: Schema.Codec<DesktopPreviewRecordingArtifact> =
  Schema.Struct({
    id: Schema.String,
    tabId: DesktopPreviewTabIdSchema,
    path: Schema.String,
    mimeType: Schema.String,
    sizeBytes: Schema.Int,
    createdAt: Schema.String,
  });

export interface DesktopPreviewScreenshotArtifact {
  id: string;
  tabId: string;
  path: string;
  mimeType: "image/png";
  sizeBytes: number;
  createdAt: string;
}

export const DesktopPreviewScreenshotArtifactSchema: Schema.Codec<DesktopPreviewScreenshotArtifact> =
  Schema.Struct({
    id: Schema.String,
    tabId: DesktopPreviewTabIdSchema,
    path: Schema.String,
    mimeType: Schema.Literal("image/png"),
    sizeBytes: Schema.Int,
    createdAt: Schema.String,
  });

/** In-memory screenshot of a desktop preview tab, never written to disk. */
export interface DesktopPreviewMemorySnapshot {
  tabId: string;
  imageBase64: string;
  mimeType: "image/png" | "image/jpeg";
  width: number;
  height: number;
  sizeBytes: number;
}

export const DesktopPreviewMemorySnapshotSchema: Schema.Codec<DesktopPreviewMemorySnapshot> =
  Schema.Struct({
    tabId: DesktopPreviewTabIdSchema,
    imageBase64: Schema.String,
    mimeType: Schema.Literals(["image/png", "image/jpeg"]),
    width: Schema.Int,
    height: Schema.Int,
    sizeBytes: Schema.Int,
  });

export interface PickedElementStackFrame {
  functionName: string | null;
  fileName: string | null;
  lineNumber: number | null;
  columnNumber: number | null;
}

export const PickedElementStackFrameSchema: Schema.Codec<PickedElementStackFrame> = Schema.Struct({
  functionName: Schema.NullOr(Schema.String),
  fileName: Schema.NullOr(Schema.String),
  lineNumber: Schema.NullOr(Schema.Number),
  columnNumber: Schema.NullOr(Schema.Number),
});

export interface PickedElementPayload {
  pageUrl: string;
  pageTitle: string | null;
  tagName: string;
  selector: string | null;
  htmlPreview: string;
  componentName: string | null;
  source: PickedElementStackFrame | null;
  stack: ReadonlyArray<PickedElementStackFrame>;
  styles: string;
  pickedAt: string;
}

export const PickedElementPayloadSchema: Schema.Codec<PickedElementPayload> = Schema.Struct({
  pageUrl: Schema.String,
  pageTitle: Schema.NullOr(Schema.String),
  tagName: Schema.String,
  selector: Schema.NullOr(Schema.String),
  htmlPreview: Schema.String,
  componentName: Schema.NullOr(Schema.String),
  source: Schema.NullOr(PickedElementStackFrameSchema),
  stack: Schema.Array(PickedElementStackFrameSchema),
  styles: Schema.String,
  pickedAt: Schema.String,
});

export interface PreviewAnnotationRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const PreviewAnnotationRectSchema: Schema.Codec<PreviewAnnotationRect> = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});

export interface PreviewAnnotationPoint {
  x: number;
  y: number;
}

export const PreviewAnnotationPointSchema: Schema.Codec<PreviewAnnotationPoint> = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
});

export interface PreviewAnnotationElementTarget {
  id: string;
  element: PickedElementPayload;
  rect: PreviewAnnotationRect;
}

export const PreviewAnnotationElementTargetSchema: Schema.Codec<PreviewAnnotationElementTarget> =
  Schema.Struct({
    id: Schema.String,
    element: PickedElementPayloadSchema,
    rect: PreviewAnnotationRectSchema,
  });

export interface PreviewAnnotationRegionTarget {
  id: string;
  rect: PreviewAnnotationRect;
}

export const PreviewAnnotationRegionTargetSchema: Schema.Codec<PreviewAnnotationRegionTarget> =
  Schema.Struct({
    id: Schema.String,
    rect: PreviewAnnotationRectSchema,
  });

export interface PreviewAnnotationStrokeTarget {
  id: string;
  color: string;
  width: number;
  points: ReadonlyArray<PreviewAnnotationPoint>;
  bounds: PreviewAnnotationRect;
}

export const PreviewAnnotationStrokeTargetSchema: Schema.Codec<PreviewAnnotationStrokeTarget> =
  Schema.Struct({
    id: Schema.String,
    color: Schema.String,
    width: Schema.Number,
    points: Schema.Array(PreviewAnnotationPointSchema),
    bounds: PreviewAnnotationRectSchema,
  });

export interface PreviewAnnotationStyleChange {
  targetId: string;
  selector: string | null;
  property: string;
  previousValue: string;
  value: string;
}

export const PreviewAnnotationStyleChangeSchema: Schema.Codec<PreviewAnnotationStyleChange> =
  Schema.Struct({
    targetId: Schema.String,
    selector: Schema.NullOr(Schema.String),
    property: Schema.String,
    previousValue: Schema.String,
    value: Schema.String,
  });

export interface PreviewAnnotationScreenshot {
  dataUrl: string;
  width: number;
  height: number;
  cropRect: PreviewAnnotationRect;
}

export const PreviewAnnotationScreenshotSchema: Schema.Codec<PreviewAnnotationScreenshot> =
  Schema.Struct({
    dataUrl: Schema.String,
    width: Schema.Number,
    height: Schema.Number,
    cropRect: PreviewAnnotationRectSchema,
  });

export interface PreviewAnnotationPayload {
  id: string;
  pageUrl: string;
  pageTitle: string | null;
  comment: string;
  elements: ReadonlyArray<PreviewAnnotationElementTarget>;
  regions: ReadonlyArray<PreviewAnnotationRegionTarget>;
  strokes: ReadonlyArray<PreviewAnnotationStrokeTarget>;
  styleChanges: ReadonlyArray<PreviewAnnotationStyleChange>;
  screenshot: PreviewAnnotationScreenshot | null;
  createdAt: string;
}

export const PreviewAnnotationPayloadSchema: Schema.Codec<PreviewAnnotationPayload> = Schema.Struct(
  {
    id: Schema.String,
    pageUrl: Schema.String,
    pageTitle: Schema.NullOr(Schema.String),
    comment: Schema.String,
    elements: Schema.Array(PreviewAnnotationElementTargetSchema),
    regions: Schema.Array(PreviewAnnotationRegionTargetSchema),
    strokes: Schema.Array(PreviewAnnotationStrokeTargetSchema),
    styleChanges: Schema.Array(PreviewAnnotationStyleChangeSchema),
    screenshot: Schema.NullOr(PreviewAnnotationScreenshotSchema),
    createdAt: Schema.String,
  },
);

export type PreviewAnnotationSubmission = "attach" | "send";
export const PreviewAnnotationSubmissionSchema: Schema.Codec<PreviewAnnotationSubmission> =
  Schema.Literals(["attach", "send"]);

export interface PreviewAnnotationSubmissionResult {
  annotation: PreviewAnnotationPayload;
  submission: PreviewAnnotationSubmission;
  screenshotFailed?: boolean;
}
export const PreviewAnnotationSubmissionResultSchema: Schema.Codec<PreviewAnnotationSubmissionResult> =
  Schema.Struct({
    annotation: PreviewAnnotationPayloadSchema,
    submission: PreviewAnnotationSubmissionSchema,
    screenshotFailed: Schema.optionalKey(Schema.Boolean),
  });

export const DesktopPreviewTabInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
});

/** Apply zoom and color scheme at creation to avoid flashing browser defaults. */
export const DesktopPreviewCreateTabInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  zoomFactor: Schema.optional(Schema.Number.check(Schema.isGreaterThan(0))),
  colorScheme: Schema.optional(DesktopPreviewColorSchemeSchema),
  serverTab: Schema.optional(
    Schema.Struct({ threadId: TrimmedNonEmptyString, tabId: TrimmedNonEmptyString }),
  ),
  /** Learner-only Learn practice tab: never attached to DesktopBrowserHost/CdpRelay. */
  learnerOnly: Schema.optional(Schema.Boolean),
});

export interface DesktopPreviewTabDefaults {
  readonly zoomFactor?: number | undefined;
  readonly colorScheme?: DesktopPreviewColorScheme | undefined;
  readonly serverTab?: { readonly threadId: string; readonly tabId: string } | undefined;
  readonly learnerOnly?: boolean | undefined;
}

export const DesktopPreviewRegisterWebviewInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  webContentsId: Schema.Int.check(Schema.isGreaterThan(0)),
});

export const DesktopPreviewNavigateInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  url: Schema.String,
});

export const DesktopPreviewConfigInputSchema = Schema.Struct({
  environmentId: EnvironmentId,
  /** Main must derive the partition to ensure its session has UA rewrites and permission handlers. */
  profileId: Schema.optional(BrowserProfileId),
  /** Carry the partition's loopback traffic to the environment instead of this machine. */
  tunnelLoopback: Schema.optional(Schema.Boolean),
  /** Learner-only Learn practice tab: dedicated partition without loopback-network + SSRF guard. */
  learnerOnly: Schema.optional(Schema.Boolean),
});

export interface DesktopPreviewTunnelAccessRequest {
  readonly requestId: string;
  readonly environmentId: EnvironmentId;
}

export const DesktopPreviewTunnelAccessResolutionInputSchema = Schema.Struct({
  requestId: Schema.String,
  /** The environment's tunnel WebSocket URL with its ticket, or null when it cannot be reached. */
  url: Schema.NullOr(Schema.String),
});

/** A loopback port of another environment, reachable on this machine's 127.0.0.1. */
export const DesktopPortForwardSchema = Schema.Struct({
  environmentId: EnvironmentId,
  remotePort: PortSchema,
  /** The same as `remotePort` unless that port was taken here. */
  localPort: PortSchema,
});
export type DesktopPortForward = typeof DesktopPortForwardSchema.Type;

export const DesktopSharesLoopbackInputSchema = Schema.Struct({ environmentId: EnvironmentId });

export const DesktopPortForwardInputSchema = Schema.Struct({
  environmentId: EnvironmentId,
  remotePort: PortSchema,
});

export const DesktopPreviewClearDataInputSchema = Schema.Struct({
  environmentId: EnvironmentId,
  /** Omit to clear every profile; otherwise only this profile's partition. */
  profileId: Schema.optional(BrowserProfileId),
});

export const DesktopPreviewSetColorSchemeInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  colorScheme: DesktopPreviewColorSchemeSchema,
});

export const DesktopPreviewSetZoomFactorInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  zoomFactor: Schema.Number.check(Schema.isGreaterThan(0)),
});

export const DesktopPreviewFindInPageInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  text: Schema.NonEmptyString.check(Schema.isMaxLength(1000)),
  forward: Schema.Boolean,
  newSession: Schema.Boolean,
});

export const DesktopPreviewSetAudioMutedInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  audioMuted: Schema.Boolean,
});

export const DesktopPreviewSetShownInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  shown: Schema.Boolean,
});

export const DesktopPreviewSetCaptureDrawnInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  drawn: Schema.Boolean,
});

export const DesktopPreviewAnnotationThemeInputSchema = Schema.Struct({
  theme: DesktopPreviewAnnotationThemeSchema,
});

export const DesktopPreviewAnnotationSendEnabledInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  enabled: Schema.Boolean,
});

export const DesktopPreviewArtifactInputSchema = Schema.Struct({
  path: Schema.String.check(Schema.isTrimmed()).check(Schema.isNonEmpty()),
});

export const DesktopPreviewReadArtifactInputSchema = Schema.Struct({
  artifactId: Schema.String.check(Schema.isTrimmed()).check(Schema.isNonEmpty()),
  maxBytes: Schema.Int.check(Schema.isGreaterThan(0)),
});

export const DesktopPreviewRecordingSaveInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  mimeType: Schema.String.check(Schema.isTrimmed()).check(Schema.isNonEmpty()),
  data: Schema.Uint8Array,
});

export const DesktopMediaReadSchema = Schema.Struct({
  status: Schema.Number,
  mimeType: Schema.String,
  data: Schema.Uint8Array,
});
export type DesktopMediaRead = typeof DesktopMediaReadSchema.Type;

export const DesktopCopyFileInputSchema = Schema.Struct({
  /** Where `path` is; both are null for media that is not a file of an environment. */
  environmentId: Schema.NullOr(Schema.String),
  path: Schema.NullOr(Schema.String),
  /** Serves the same file, for one that is not on this computer. */
  url: Schema.String,
  name: Schema.String,
});
export type DesktopCopyFileInput = typeof DesktopCopyFileInputSchema.Type;

/** `superseded`: a newer copy took over the clipboard before this one finished. */
export const DesktopCopyFileResultSchema = Schema.Literals([
  "copied",
  "superseded",
  "fetch-failed",
  "web-page",
  "write-failed",
  "clipboard-failed",
]);
export type DesktopCopyFileResult = typeof DesktopCopyFileResultSchema.Type;

/** `value` is the resolved locale from `prepare` and the transcript from `transcribe`. */
export const DesktopAppleSpeechResultSchema = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), value: Schema.String }),
  Schema.Struct({
    ok: Schema.Literal(false),
    code: Schema.Literals(["unavailable", "unsupported-locale", "failed"]),
  }),
]);
export type DesktopAppleSpeechResult = typeof DesktopAppleSpeechResultSchema.Type;

export const DesktopAppleSpeechTranscribeInputSchema = Schema.Struct({
  locale: Schema.String.check(Schema.isMaxLength(64)),
  // 16 kHz mono Float32 PCM.
  pcm: Schema.Uint8Array,
});

export const SystemSettingsPaneSchema = Schema.Literals(["full-disk-access"]);
export type SystemSettingsPane = typeof SystemSettingsPaneSchema.Type;

/** Hands-On on Windows and macOS floats a notch over the target app; Linux opens a companion window. */
export const DesktopLearnPresentationMode = Schema.Literals(["notch", "companion"]);
export type DesktopLearnPresentationMode = typeof DesktopLearnPresentationMode.Type;

export const DesktopLearnNotchTheme = Schema.Literals(["black", "glass", "pill"]);
export type DesktopLearnNotchTheme = typeof DesktopLearnNotchTheme.Type;

export const DesktopLearnNotchTab = Schema.Literals(["step", "check", "hints", "focus"]);
export type DesktopLearnNotchTab = typeof DesktopLearnNotchTab.Type;

/**
 * The shape the open notch takes. Only `wide` remains; the field stays so stored settings keep
 * their shape, and older `card`, `split` or `tall` values read back as `wide`.
 */
export const DesktopLearnNotchMode = Schema.Literals(["wide"]);
export type DesktopLearnNotchMode = typeof DesktopLearnNotchMode.Type;

/** Outer sizes of the notch frame, resting and open, shared by the host and the page. */
export const DESKTOP_LEARN_NOTCH_SIZES = {
  resting: { width: 340, height: 36 },
  wide: { width: 680, height: 400 },
} as const;

export const DesktopLearnNotchMotionPreset = Schema.Literals(["off", "subtle", "lively"]);
export type DesktopLearnNotchMotionPreset = typeof DesktopLearnNotchMotionPreset.Type;

export const DesktopLearnSize = Schema.Struct({
  width: Schema.Number,
  height: Schema.Number,
});
export type DesktopLearnSize = typeof DesktopLearnSize.Type;

/** The overlay settings a user adjusts once and keeps across sessions and restarts. */
export const DesktopLearnOverlayPreferences = Schema.Struct({
  notchTheme: DesktopLearnNotchTheme,
  notchMode: DesktopLearnNotchMode,
  notchXFraction: Schema.NullOr(Schema.Number),
  notchHoverDelayMs: Schema.Number,
  notchCollapseDelayMs: Schema.Number,
  notchMotionPreset: DesktopLearnNotchMotionPreset,
  notchGlassOpacity: Schema.Number,
  autoMinimizeOnHandsOn: Schema.Boolean,
  /** The size the learner last gave the Linux companion window; null until they resize it. */
  companionSize: Schema.NullOr(DesktopLearnSize),
});
export type DesktopLearnOverlayPreferences = typeof DesktopLearnOverlayPreferences.Type;

export const DESKTOP_LEARN_OVERLAY_PREFERENCE_LIMITS = {
  notchHoverDelayMs: { min: 0, max: 2000 },
  notchCollapseDelayMs: { min: 0, max: 3000 },
  notchGlassOpacity: { min: 0.45, max: 0.96 },
  companionWidth: { min: 520, max: 3840 },
  companionHeight: { min: 360, max: 2160 },
} as const;

export const DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES: DesktopLearnOverlayPreferences = {
  notchTheme: "black",
  notchMode: "wide",
  notchXFraction: null,
  notchHoverDelayMs: 220,
  notchCollapseDelayMs: 400,
  notchMotionPreset: "lively",
  notchGlassOpacity: 0.78,
  autoMinimizeOnHandsOn: true,
  companionSize: null,
};

const isDesktopLearnNotchTheme = Schema.is(DesktopLearnNotchTheme);
const isDesktopLearnNotchMode = Schema.is(DesktopLearnNotchMode);
const isDesktopLearnNotchMotionPreset = Schema.is(DesktopLearnNotchMotionPreset);

function readField(input: unknown, key: string): unknown {
  return typeof input === "object" && input !== null && key in input
    ? (input as Record<string, unknown>)[key]
    : undefined;
}

function clampFinite(value: unknown, range: { readonly min: number; readonly max: number }) {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(Math.max(value, range.min), range.max)
    : null;
}

/** Clamps stored or user-sent overlay preferences, replacing anything unreadable with its default. */
export function sanitizeDesktopLearnOverlayPreferences(
  input: unknown,
): DesktopLearnOverlayPreferences {
  const defaults = DEFAULT_DESKTOP_LEARN_OVERLAY_PREFERENCES;
  const limits = DESKTOP_LEARN_OVERLAY_PREFERENCE_LIMITS;
  const theme = readField(input, "notchTheme");
  const mode = readField(input, "notchMode");
  const motion = readField(input, "notchMotionPreset");
  const companion = readField(input, "companionSize");
  const companionWidth = clampFinite(readField(companion, "width"), limits.companionWidth);
  const companionHeight = clampFinite(readField(companion, "height"), limits.companionHeight);
  const hoverDelay = clampFinite(readField(input, "notchHoverDelayMs"), limits.notchHoverDelayMs);
  const collapseDelay = clampFinite(
    readField(input, "notchCollapseDelayMs"),
    limits.notchCollapseDelayMs,
  );
  const glass = clampFinite(readField(input, "notchGlassOpacity"), limits.notchGlassOpacity);
  const autoMinimize = readField(input, "autoMinimizeOnHandsOn");
  return {
    notchTheme: isDesktopLearnNotchTheme(theme) ? theme : defaults.notchTheme,
    notchMode: isDesktopLearnNotchMode(mode) ? mode : defaults.notchMode,
    notchXFraction: clampFinite(readField(input, "notchXFraction"), { min: 0, max: 1 }),
    notchHoverDelayMs: hoverDelay === null ? defaults.notchHoverDelayMs : Math.round(hoverDelay),
    notchCollapseDelayMs:
      collapseDelay === null ? defaults.notchCollapseDelayMs : Math.round(collapseDelay),
    notchMotionPreset: isDesktopLearnNotchMotionPreset(motion)
      ? motion
      : defaults.notchMotionPreset,
    notchGlassOpacity: glass === null ? defaults.notchGlassOpacity : Math.round(glass * 100) / 100,
    autoMinimizeOnHandsOn:
      typeof autoMinimize === "boolean" ? autoMinimize : defaults.autoMinimizeOnHandsOn,
    companionSize:
      companionWidth === null || companionHeight === null
        ? null
        : { width: Math.round(companionWidth), height: Math.round(companionHeight) },
  };
}

export function desktopLearnOverlayPreferencesOf(
  state: DesktopLearnOverlayPreferences,
): DesktopLearnOverlayPreferences {
  return {
    notchTheme: state.notchTheme,
    notchMode: state.notchMode,
    notchXFraction: state.notchXFraction,
    notchHoverDelayMs: state.notchHoverDelayMs,
    notchCollapseDelayMs: state.notchCollapseDelayMs,
    notchMotionPreset: state.notchMotionPreset,
    notchGlassOpacity: state.notchGlassOpacity,
    autoMinimizeOnHandsOn: state.autoMinimizeOnHandsOn,
    companionSize: state.companionSize,
  };
}

export function desktopLearnOverlayPreferencesEqual(
  left: DesktopLearnOverlayPreferences,
  right: DesktopLearnOverlayPreferences,
): boolean {
  return (
    left.notchTheme === right.notchTheme &&
    left.notchMode === right.notchMode &&
    left.notchXFraction === right.notchXFraction &&
    left.notchHoverDelayMs === right.notchHoverDelayMs &&
    left.notchCollapseDelayMs === right.notchCollapseDelayMs &&
    left.notchMotionPreset === right.notchMotionPreset &&
    left.notchGlassOpacity === right.notchGlassOpacity &&
    left.autoMinimizeOnHandsOn === right.autoMinimizeOnHandsOn &&
    (left.companionSize === right.companionSize ||
      (left.companionSize !== null &&
        right.companionSize !== null &&
        left.companionSize.width === right.companionSize.width &&
        left.companionSize.height === right.companionSize.height))
  );
}

export const DesktopLearnRect = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export type DesktopLearnRect = typeof DesktopLearnRect.Type;

export const DesktopLearnTargetWindow = Schema.Struct({
  id: Schema.String,
  appName: Schema.String,
  title: Schema.String,
  processId: Schema.optional(Schema.Number),
  bounds: Schema.optional(DesktopLearnRect),
  platform: Schema.Literals(["windows", "macos", "linux"]),
  iconDataUrl: Schema.optional(Schema.String),
});
export type DesktopLearnTargetWindow = typeof DesktopLearnTargetWindow.Type;

export const DesktopLearnTargetLock = Schema.Struct({
  appName: Schema.String,
  windowTitleContains: Schema.optional(Schema.String),
  windowId: Schema.optional(Schema.String),
  processId: Schema.optional(Schema.Number),
  connected: Schema.Boolean,
  lastSeenTitle: Schema.optional(Schema.String),
  iconDataUrl: Schema.optional(Schema.String),
});
export type DesktopLearnTargetLock = typeof DesktopLearnTargetLock.Type;

// Windows reports VS Code's process as `Code`, while courses and macOS name it "Visual Studio Code".
const LEARN_TARGET_APP_ALIASES: Readonly<Record<string, string>> = {
  code: "vscode",
  "vs code": "vscode",
  "visual studio code": "vscode",
};

/** Lowercases a target app name and folds its known aliases into one canonical name. */
export function normalizeLearnTargetAppName(value: string): string {
  const normalized = value.toLowerCase().replace(/.exe$/, "").trim();
  return LEARN_TARGET_APP_ALIASES[normalized] ?? normalized;
}

/** Whether a lock's app name names the same app as a window's, such as "VS Code" and `Code`. */
export function learnTargetAppNamesMatch(expected: string, actual: string): boolean {
  const left = normalizeLearnTargetAppName(expected);
  const right = normalizeLearnTargetAppName(actual);
  if (left.length === 0 || right.length === 0) return false;
  if (left === right) return true;
  if (left === "vscode" || right === "vscode") return false;
  return right.includes(left) || left.includes(right);
}

/** A Windows HWND or macOS CGWindowNumber, which window capture can address exactly. */
export function isNumericLearnTargetWindowId(id: string): boolean {
  return /^(hwnd|cgwin):\d+$/.test(id);
}

export const DesktopLearnFocusTimerState = Schema.Struct({
  running: Schema.Boolean,
  mode: Schema.Literals(["focus", "short", "long"]),
  durationSec: Schema.Number,
  remainingSec: Schema.Number,
  startedAtMs: Schema.NullOr(Schema.Number),
  sessionsCompleted: Schema.Number,
  quietFocus: Schema.Boolean,
});
export type DesktopLearnFocusTimerState = typeof DesktopLearnFocusTimerState.Type;

/** Whether the SnapShot gesture reaches the Learn tutor during a session. */
export const DesktopLearnSnapGesture = Schema.Literals(["active", "unavailable"]);
/** A decoded {@link DesktopLearnSnapGesture}. */
export type DesktopLearnSnapGesture = typeof DesktopLearnSnapGesture.Type;

/**
 * Whether the notch is on screen: `aside` folds it into a thin strip the learner can hover open,
 * and `hidden` takes it off screen while another app runs full screen or the learner is away.
 */
export const DesktopLearnNotchPresence = Schema.Literals(["shown", "aside", "hidden"]);
/** A decoded {@link DesktopLearnNotchPresence}. */
export type DesktopLearnNotchPresence = typeof DesktopLearnNotchPresence.Type;

/** The step the learner chose Quick Help on; it lapses on another step or at the session's end. */
export const DesktopLearnQuickHelp = Schema.Struct({
  courseId: Schema.String,
  nodeSlug: Schema.String,
});
/** A decoded {@link DesktopLearnQuickHelp}. */
export type DesktopLearnQuickHelp = typeof DesktopLearnQuickHelp.Type;

/** Why an observation request must ask the learner before capturing. */
export const DesktopLearnObservationAskReason = Schema.Literals([
  "no-grant",
  "document-changed",
  "window-gone",
  "not-foreground",
  "minimized",
  "foreground-unknown",
]);
/** A decoded {@link DesktopLearnObservationAskReason}. */
export type DesktopLearnObservationAskReason = typeof DesktopLearnObservationAskReason.Type;

/** Learner decision on a pending desktop observation consent prompt. */
export const DesktopLearnObservationDecision = Schema.Literals([
  "allow-once",
  "allow-session",
  "deny",
]);
/** A decoded {@link DesktopLearnObservationDecision}. */
export type DesktopLearnObservationDecision = typeof DesktopLearnObservationDecision.Type;

/** Active consent prompt shown on the Learn overlay while waiting for the learner's decision. */
export const DesktopLearnPendingObservationRequest = Schema.Struct({
  requestId: Schema.String,
  threadId: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
  askReason: DesktopLearnObservationAskReason,
  liveTitle: Schema.String,
  appName: Schema.String,
  canGrantSession: Schema.Boolean,
});
/** A decoded {@link DesktopLearnPendingObservationRequest}. */
export type DesktopLearnPendingObservationRequest =
  typeof DesktopLearnPendingObservationRequest.Type;

/** Minimal UI summary of an active in-memory session observation grant for the notch share dot. */
export const DesktopLearnObservationGrantSummary = Schema.Struct({
  appName: Schema.String,
  title: Schema.String,
});
/** A decoded {@link DesktopLearnObservationGrantSummary}. */
export type DesktopLearnObservationGrantSummary = typeof DesktopLearnObservationGrantSummary.Type;

/**
 * What the desktop host can do for a Learn session on this platform. A surface whose capability is
 * missing shows `fallbackMode` instead of an empty notch.
 */
export const DesktopLearnPlatformCapabilities = Schema.Struct({
  canListWindows: Schema.Boolean,
  canLockTarget: Schema.Boolean,
  canInspectAccessibility: Schema.Boolean,
  canCaptureWindow: Schema.Boolean,
  canShowFloatingNotch: Schema.Boolean,
  fallbackMode: Schema.Literals(["in-app-strip", "companion"]),
});
/** What the desktop host can do for a Learn session; see {@link DesktopLearnPlatformCapabilities}. */
export type DesktopLearnPlatformCapabilities = typeof DesktopLearnPlatformCapabilities.Type;

export const DesktopLearnOverlayState = Schema.Struct({
  active: Schema.Boolean,
  presentationMode: DesktopLearnPresentationMode,
  environmentId: Schema.NullOr(Schema.String),
  projectId: Schema.NullOr(Schema.String),
  workspaceRoot: Schema.NullOr(Schema.String),
  courseId: Schema.NullOr(Schema.String),
  activeNodeSlug: Schema.NullOr(Schema.String),
  notchExpanded: Schema.Boolean,
  notchPinned: Schema.Boolean,
  notchTab: DesktopLearnNotchTab,
  notchTheme: DesktopLearnNotchTheme,
  notchMode: DesktopLearnNotchMode,
  notchXFraction: Schema.NullOr(Schema.Number),
  notchHoverDelayMs: Schema.Number,
  notchCollapseDelayMs: Schema.Number,
  notchMotionPreset: DesktopLearnNotchMotionPreset,
  notchGlassOpacity: Schema.Number,
  autoMinimizeOnHandsOn: Schema.Boolean,
  companionSize: Schema.NullOr(DesktopLearnSize),
  tutorThreadId: Schema.NullOr(Schema.String),
  targetLock: Schema.NullOr(DesktopLearnTargetLock),
  focusTimer: DesktopLearnFocusTimerState,
  /** The screen is locked or the machine asleep; every surface stops its clocks and listeners. */
  away: Schema.Boolean,
  /**
   * Whether the SnapShot gesture snaps the target into the tutor: set only while a session runs
   * with a window attached. `unavailable` means the gesture cannot be watched here (Wayland modifier
   * pairs, missing permission), so the surfaces show a Snap button instead.
   */
  snapGesture: Schema.optional(DesktopLearnSnapGesture),
  /** Quick Help for one step of this session; never persisted, so a restart is back to Mastery. */
  quickHelp: Schema.NullOr(DesktopLearnQuickHelp),
  /** The learner chose Step aside; a shortcut brings the notch back, and hovering peeks at it. */
  notchAside: Schema.optional(Schema.Boolean),
  /** Where the notch is, as the desktop host resolved it; absent means `shown`. */
  notchPresence: Schema.optional(DesktopLearnNotchPresence),
  /**
   * Whether the detached Tutor window is open alongside the notch; cleared when Hands-On starts
   * fresh or ends.
   */
  notchTutorOpen: Schema.optional(Schema.Boolean),
  /** Pending consent request awaiting a learner decision on the overlay. */
  pendingObservationRequest: Schema.optional(Schema.NullOr(DesktopLearnPendingObservationRequest)),
  /** UI summary of the active in-memory observation grant; never carries OS or security tokens. */
  observationGrant: Schema.optional(Schema.NullOr(DesktopLearnObservationGrantSummary)),
  /** Surface of the session's course; a `concept` session starts with no attached window. */
  targetSurface: Schema.optional(Schema.NullOr(LearnTargetSurface)),
  /** What this host can do for a session; absent means a host from before it was reported. */
  platformCapabilities: Schema.optional(DesktopLearnPlatformCapabilities),
});
export type DesktopLearnOverlayState = typeof DesktopLearnOverlayState.Type;

/**
 * Whether the overlay shows observation chrome (target pill, Snap, region Snap): only while a
 * window is attached, so a concept session or a detached one never offers to look at the screen.
 */
export const showsLearnObservationChrome = (
  state: Pick<DesktopLearnOverlayState, "targetLock">,
): boolean => state.targetLock !== null;

/**
 * Whether the tutor is on screen: the companion always shows it, and the notch shows it in its
 * detached Tutor window while that is open.
 */
export const showsLearnTutor = (
  state: Pick<DesktopLearnOverlayState, "presentationMode" | "notchTutorOpen">,
): boolean => state.presentationMode === "companion" || state.notchTutorOpen === true;

/**
 * Opens the detached Tutor window beside the notch, folding the notch away, or closes it when it
 * is open. The companion always shows its tutor, so there it changes nothing.
 */
export const toggleLearnTutorUpdate = (
  state: Pick<DesktopLearnOverlayState, "presentationMode" | "notchTutorOpen">,
): DesktopLearnNotchUpdateInput =>
  state.presentationMode === "companion"
    ? {}
    : state.notchTutorOpen === true
      ? { tutorOpen: false }
      : { tutorOpen: true, expanded: false };

export const DesktopLearnTargetLockInput = Schema.Struct({
  windowId: Schema.optional(Schema.String),
  appName: Schema.String,
  windowTitleContains: Schema.optional(Schema.String),
  processId: Schema.optional(Schema.Number),
  iconDataUrl: Schema.optional(Schema.String),
});
export type DesktopLearnTargetLockInput = typeof DesktopLearnTargetLockInput.Type;

export const DesktopLearnStartHandsOnInput = Schema.Struct({
  environmentId: Schema.optional(Schema.NullOr(Schema.String)),
  projectId: Schema.optional(Schema.NullOr(Schema.String)),
  workspaceRoot: Schema.String,
  courseId: Schema.optional(Schema.NullOr(Schema.String)),
  activeNodeSlug: Schema.optional(Schema.NullOr(Schema.String)),
  tutorThreadId: Schema.optional(Schema.NullOr(Schema.String)),
  targetLock: Schema.optional(Schema.NullOr(DesktopLearnTargetLockInput)),
  presentationMode: Schema.optional(DesktopLearnPresentationMode),
  /** Surface of the course; `concept` keeps the session from auto-attaching any window. */
  targetSurface: Schema.optional(Schema.NullOr(LearnTargetSurface)),
});
export type DesktopLearnStartHandsOnInput = typeof DesktopLearnStartHandsOnInput.Type;

export const DesktopLearnNotchUpdateInput = Schema.Struct({
  expanded: Schema.optional(Schema.Boolean),
  pinned: Schema.optional(Schema.Boolean),
  tab: Schema.optional(DesktopLearnNotchTab),
  mode: Schema.optional(DesktopLearnNotchMode),
  theme: Schema.optional(DesktopLearnNotchTheme),
  activeNodeSlug: Schema.optional(Schema.NullOr(Schema.String)),
  tutorThreadId: Schema.optional(Schema.NullOr(Schema.String)),
  hoverDelayMs: Schema.optional(Schema.Number),
  collapseDelayMs: Schema.optional(Schema.Number),
  motionPreset: Schema.optional(DesktopLearnNotchMotionPreset),
  glassOpacity: Schema.optional(Schema.Number),
  autoMinimizeOnHandsOn: Schema.optional(Schema.Boolean),
  xFraction: Schema.optional(Schema.NullOr(Schema.Number)),
  /** Steps the notch aside into a thin strip, or brings it back with false. */
  aside: Schema.optional(Schema.Boolean),
  /** Opens or closes the detached Tutor window beside the notch. */
  tutorOpen: Schema.optional(Schema.Boolean),
});
export type DesktopLearnNotchUpdateInput = typeof DesktopLearnNotchUpdateInput.Type;

/** The mode a notch update leaves: the one it asks for, or the one the notch already has. */
export const resolveLearnNotchMode = (
  state: Pick<DesktopLearnOverlayState, "notchMode">,
  input: Pick<DesktopLearnNotchUpdateInput, "mode">,
): DesktopLearnNotchMode => input.mode ?? state.notchMode;

export const DesktopLearnNotchPositionInput = Schema.Struct({
  xFraction: Schema.NullOr(Schema.Number),
});
export type DesktopLearnNotchPositionInput = typeof DesktopLearnNotchPositionInput.Type;

/** How the overlay hands the learner back to the main Heurel window. */
export const DesktopLearnReturnToAppInput = Schema.Struct({
  /** Also opens the session's current module as a lesson in the main window. */
  openLesson: Schema.optional(Schema.Boolean),
});
/** How the overlay hands the learner back to the main Heurel window. */
export type DesktopLearnReturnToAppInput = typeof DesktopLearnReturnToAppInput.Type;

/** The module the main window opens as a lesson, read from the overlay when it was asked. */
export const DesktopLearnOpenLessonRequest = Schema.Struct({
  environmentId: Schema.NullOr(Schema.String),
  workspaceRoot: Schema.String,
  courseId: Schema.NullOr(Schema.String),
  nodeSlug: Schema.NullOr(Schema.String),
});
/** The module the main window opens as a lesson, read from the overlay when it was asked. */
export type DesktopLearnOpenLessonRequest = typeof DesktopLearnOpenLessonRequest.Type;

export const DesktopLearnNotchInteractiveInput = Schema.Struct({
  interactive: Schema.Boolean,
});
export type DesktopLearnNotchInteractiveInput = typeof DesktopLearnNotchInteractiveInput.Type;

/** The tutor composer in the notch took or gave up keyboard focus. */
export const DesktopLearnNotchFocusableInput = Schema.Struct({
  focusable: Schema.Boolean,
});
export type DesktopLearnNotchFocusableInput = typeof DesktopLearnNotchFocusableInput.Type;

export const DesktopLearnNotchShapeInput = Schema.Struct({
  rects: Schema.Array(DesktopLearnRect),
});
export type DesktopLearnNotchShapeInput = typeof DesktopLearnNotchShapeInput.Type;

export const DesktopLearnFocusTimerActionInput = Schema.Struct({
  action: Schema.Literals(["start", "pause", "reset", "skip", "set-mode", "set-quiet"]),
  mode: Schema.optional(Schema.Literals(["focus", "short", "long"])),
  quietFocus: Schema.optional(Schema.Boolean),
});
export type DesktopLearnFocusTimerActionInput = typeof DesktopLearnFocusTimerActionInput.Type;

export const DesktopLearnCaptureTargetResult = Schema.Struct({
  captured: Schema.Boolean,
  appName: Schema.optional(Schema.String),
  windowTitle: Schema.optional(Schema.String),
  dataUrl: Schema.optional(Schema.String),
  mimeType: Schema.optional(Schema.Literal("image/jpeg")),
  /** Post-resize pixel dimensions of the encoded capture image. */
  imageSize: Schema.optional(Schema.Struct({ width: Schema.Number, height: Schema.Number })),
  source: Schema.optional(SnapShotSource),
  reason: Schema.optional(
    Schema.Literals(["no-target", "target-not-found", "capture-failed", "cancelled"]),
  ),
  error: Schema.optional(Schema.String),
  /** Set on a snap the learner took with Check: the tutor stages "Check this step" beside it. */
  checkStep: Schema.optional(Schema.Boolean),
});
export type DesktopLearnCaptureTargetResult = typeof DesktopLearnCaptureTargetResult.Type;

/** Request from the main window's observation host asking desktop main to capture the target. */
export const DesktopLearnRequestObservationSnapshotInput = Schema.Struct({
  requestId: Schema.String,
  threadId: Schema.optional(Schema.String),
  reason: Schema.optional(Schema.String),
});
/** A decoded {@link DesktopLearnRequestObservationSnapshotInput}. */
export type DesktopLearnRequestObservationSnapshotInput =
  typeof DesktopLearnRequestObservationSnapshotInput.Type;

/** Result returned by desktop main after evaluating grant/consent and optionally capturing. */
export const DesktopLearnRequestObservationSnapshotResult = Schema.Struct({
  status: Schema.Literals(["captured", "denied", "no-target", "unavailable", "expired"]),
  capture: Schema.optional(DesktopLearnCaptureTargetResult),
  askReason: Schema.optional(DesktopLearnObservationAskReason),
  error: Schema.optional(Schema.String),
});
/** A decoded {@link DesktopLearnRequestObservationSnapshotResult}. */
export type DesktopLearnRequestObservationSnapshotResult =
  typeof DesktopLearnRequestObservationSnapshotResult.Type;

/** Learner's consent response sent from an overlay surface back to desktop main. */
export const DesktopLearnResolveObservationRequestInput = Schema.Struct({
  requestId: Schema.String,
  decision: DesktopLearnObservationDecision,
});
/** A decoded {@link DesktopLearnResolveObservationRequestInput}. */
export type DesktopLearnResolveObservationRequestInput =
  typeof DesktopLearnResolveObservationRequestInput.Type;

/** A Snap of the target window into the Hands-On tutor. */
export const DesktopLearnSnapToTutorInput = Schema.Struct({
  /** The learner pressed Check on a step no command can check, so the tutor grades the snap. */
  checkStep: Schema.optional(Schema.Boolean),
});
/** A Snap of the target window into the Hands-On tutor. */
export type DesktopLearnSnapToTutorInput = typeof DesktopLearnSnapToTutorInput.Type;

/** A Snap of a desktop region into the Hands-On tutor. */
export const DesktopLearnSnapRegionInput = Schema.Struct({
  /** Optional DIP selection rectangle; when omitted, the desktop host opens an interactive picker. */
  region: Schema.optional(DesktopLearnRect),
  /** The learner pressed Check on a step no command can check, so the tutor grades the snap. */
  checkStep: Schema.optional(Schema.Boolean),
});
/** A decoded {@link DesktopLearnSnapRegionInput}. */
export type DesktopLearnSnapRegionInput = typeof DesktopLearnSnapRegionInput.Type;

/**
 * Sent to the window hosting the tutor. `learn-snap` follows a Snap; the tutor takes the capture
 * with `takeSnap`, which hands it out once even when the tutor mounts after the event.
 */
export const DesktopLearnOverlayEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("learn-snap"), capture: DesktopLearnCaptureTargetResult }),
]);
/** A decoded {@link DesktopLearnOverlayEvent}. */
export type DesktopLearnOverlayEvent = typeof DesktopLearnOverlayEvent.Type;

/** A request to flash a ring on screen around a `learn-look` box in the target window. */
export const DesktopLearnShowBeaconInput = Schema.Struct({
  /** The normalized `[x0, y0, x1, y1]` box, each in `0..1` of the image. */
  box: Schema.Tuple([Schema.Number, Schema.Number, Schema.Number, Schema.Number]),
  /** The width, in pixels, of the image the box was measured against. */
  imageWidth: Schema.Number,
  /** The height, in pixels, of the image the box was measured against. */
  imageHeight: Schema.Number,
});
/** A decoded {@link DesktopLearnShowBeaconInput}. */
export type DesktopLearnShowBeaconInput = typeof DesktopLearnShowBeaconInput.Type;

/** Whether the beacon showed, and why not when it did not. */
export const DesktopLearnShowBeaconResult = Schema.Struct({
  /** The ring is on screen. */
  shown: Schema.Boolean,
  /**
   * Why no ring showed: the host cannot draw one here, no locked window is open, the window is
   * minimized or runs exclusive full screen, or its shape changed since the image was taken.
   */
  reason: Schema.optional(
    Schema.Literals(["unsupported", "no-target", "minimized", "fullscreen", "aspect-mismatch"]),
  ),
});
/** A decoded {@link DesktopLearnShowBeaconResult}. */
export type DesktopLearnShowBeaconResult = typeof DesktopLearnShowBeaconResult.Type;

/** One known learnable app found installed or open on this machine. */
export const LearnDiscoveredApp = Schema.Struct({
  /** Canonical slug from the shared Learn app registry (for example `"excel"`, `"blender"`). */
  appId: Schema.String,
  /** Human-readable application name from the shared Learn app registry. */
  displayName: Schema.String,
  /** Surface where the app's skill is practiced. */
  surface: LearnTargetSurface,
  /** Whether a matching installation was detected in OS application records. */
  installed: Schema.Boolean,
  /** Whether a matching open window or browser tab is currently visible. */
  open: Schema.Boolean,
  /** Trimmed version string from the OS registry, `Info.plist`, or window title when available. */
  version: Schema.optional(Schema.String),
  /** Identifier of the matched open `DesktopLearnTargetWindow`. */
  windowId: Schema.optional(Schema.String),
  /** Window title of the matched open `DesktopLearnTargetWindow`. */
  windowTitle: Schema.optional(Schema.String),
  /** Process or application name of the matched open `DesktopLearnTargetWindow`. */
  appName: Schema.optional(Schema.String),
  /** Process identifier of the matched open window when known. */
  processId: Schema.optional(Schema.Number),
  /** PNG data URL of the matched open window's application icon when available. */
  iconDataUrl: Schema.optional(Schema.String),
});
/** A decoded {@link LearnDiscoveredApp}. */
export type LearnDiscoveredApp = typeof LearnDiscoveredApp.Type;

/** Options for on-demand desktop discovery of known learnable apps. */
export const DesktopLearnDiscoverAppsInput = Schema.Struct({
  /** When true, bypasses the desktop session's cached installed-app scan. */
  forceRefresh: Schema.optional(Schema.Boolean),
});
/** A decoded {@link DesktopLearnDiscoverAppsInput}. */
export type DesktopLearnDiscoverAppsInput = typeof DesktopLearnDiscoverAppsInput.Type;

export { DESKTOP_LEARN_SHORTCUTS, DesktopLearnShortcutAction };

export interface DesktopLearnOverlayBridge {
  getState: () => Promise<DesktopLearnOverlayState>;
  startHandsOn: (input: DesktopLearnStartHandsOnInput) => Promise<DesktopLearnOverlayState>;
  endHandsOn: () => Promise<DesktopLearnOverlayState>;
  returnToApp: (input?: DesktopLearnReturnToAppInput) => Promise<void>;
  updateNotch: (input: DesktopLearnNotchUpdateInput) => Promise<DesktopLearnOverlayState>;
  setNotchPosition: (input: DesktopLearnNotchPositionInput) => Promise<DesktopLearnOverlayState>;
  setNotchInteractive: (input: DesktopLearnNotchInteractiveInput) => Promise<void>;
  setNotchShape: (input: DesktopLearnNotchShapeInput) => Promise<void>;
  /** Lets the notch take keyboard focus while its tutor composer is focused (Windows only). */
  setNotchFocusable: (input: DesktopLearnNotchFocusableInput) => Promise<void>;
  updateFocusTimer: (input: DesktopLearnFocusTimerActionInput) => Promise<DesktopLearnOverlayState>;
  listTargetWindows: () => Promise<readonly DesktopLearnTargetWindow[]>;
  /** Discovers known learnable apps that are installed or currently open on this machine. */
  discoverApps: (input?: DesktopLearnDiscoverAppsInput) => Promise<readonly LearnDiscoveredApp[]>;
  setTargetLock: (input: DesktopLearnTargetLockInput | null) => Promise<DesktopLearnOverlayState>;
  /** Turns Quick Help on for a step of the running session, or back to Mastery with null. */
  setQuickHelp: (input: DesktopLearnQuickHelp | null) => Promise<DesktopLearnOverlayState>;
  captureTargetContext: () => Promise<DesktopLearnCaptureTargetResult>;
  /** Evaluates the in-memory observation grant (prompting if needed) and captures once. */
  requestObservationSnapshot: (
    input: DesktopLearnRequestObservationSnapshotInput,
  ) => Promise<DesktopLearnRequestObservationSnapshotResult>;
  /** Settles a pending observation consent prompt with the learner's decision. */
  resolveObservationRequest: (input: DesktopLearnResolveObservationRequestInput) => Promise<void>;
  /** Immediately revokes any active in-memory session observation grant and pending prompt. */
  revokeObservationGrant: () => Promise<DesktopLearnOverlayState>;
  /** Captures the target, opens the tutor, and hands the capture to it as a `learn-snap`. */
  snapToTutor: (input?: DesktopLearnSnapToTutorInput) => Promise<DesktopLearnCaptureTargetResult>;
  /** Captures a selected desktop region while shielding Learn overlays, then routes it as a `learn-snap`. */
  snapRegion: (input?: DesktopLearnSnapRegionInput) => Promise<DesktopLearnCaptureTargetResult>;
  /** The latest Snap the tutor has not taken yet, which this call takes; null when none. */
  takeSnap: () => Promise<DesktopLearnCaptureTargetResult | null>;
  /** Flashes a ring around a `learn-look` box on the target window where it is right now. */
  showBeacon: (input: DesktopLearnShowBeaconInput) => Promise<DesktopLearnShowBeaconResult>;
  onStateChange: (listener: (state: DesktopLearnOverlayState) => void) => () => void;
  onShortcutAction: (listener: (action: DesktopLearnShortcutAction) => void) => () => void;
  /** Delivered to the window hosting the tutor only. */
  onEvent: (listener: (event: DesktopLearnOverlayEvent) => void) => () => void;
  /** Delivered to the main window only, after an overlay asked it to open the lesson. */
  onOpenLesson: (listener: (request: DesktopLearnOpenLessonRequest) => void) => () => void;
}

export interface DesktopBridge {
  isCustomFrontend?: () => boolean;
  restoreBundledFrontend?: () => Promise<void>;
  chooseCustomFrontend?: () => Promise<void>;
  readonly connectConfig?: {
    readonly clerkPublishableKey: string;
    readonly clerkJwtTemplate: string;
    readonly relayUrl: string;
  } | null;
  getAppBranding: () => DesktopAppBranding | null;
  getDatabaseMigrationProgress?: () => Promise<DatabaseMigrationProgress | null>;
  /** `null` until the desktop host has read the login shell's environment; ask again later. */
  getRelayTelemetryEnabled: () => boolean | null;
  getPathForFile: (file: File) => string;
  getClientPlatform: () => string;
  restartAudioService?: () => Promise<boolean>;
  setNotificationBadge: (badge: { count: number; image: string | null }) => Promise<void>;
  onNotificationBadgeClear: (listener: () => void) => () => void;
  onSystemResume: (listener: () => void) => () => void;
  onTrackpadScrollBegin: (listener: () => void) => () => void;
  onTrackpadScrollEnd: (listener: () => void) => () => void;
  /** Chromium can hold a `localStorage` write in memory for up to a minute; this commits it to disk. */
  flushLocalStorage?: () => Promise<void>;
  /**
   * Renderer `window.focus()` cannot raise an Electron window, and on Wayland
   * only the main process can spend a notification click's activation token.
   */
  revealWindow: () => Promise<void>;
  /**
   * A thread pop-out is an empty window this page draws into. The main process refuses
   * `window.open`, so this lets the next `window.open("about:blank", name)` through.
   */
  allowThreadPopout: (name: string) => Promise<void>;
  revealThreadPopout: (name: string) => Promise<void>;
  /**
   * The OS locale as a BCP-47 tag, which the renderer cannot read for itself:
   * the packaged app ships only the `en-US` Chromium locale pak, so
   * `navigator.language` and the default `Intl` locale are pinned to `en-US`
   * regardless of OS settings.
   */
  getSystemLocale: () => string | null;
  /** The OS's preferred languages, most preferred first; `navigator.languages` is pinned like the locale. */
  getPreferredSystemLanguages: () => readonly string[];
  /** False when the OS turned off middle-click PRIMARY paste (`gtk-enable-primary-paste`). */
  getPrimaryPasteEnabled?: () => boolean;
  getLocalEnvironmentBootstraps: () => readonly DesktopEnvironmentBootstrap[];
  getLocalEnvironmentEnabled: () => boolean;
  setLocalEnvironmentEnabled: (enabled: boolean) => Promise<void>;
  /** The environment ID recorded in this app's Heurel home, such as its own machine's background service. */
  getHostEnvironmentId?: () => Promise<string | null>;
  /** `rejectedToken` is one the local server refused: it is replaced, never returned again. */
  getLocalEnvironmentBearerToken: (rejectedToken?: string) => Promise<string>;
  getClientSettings: () => Promise<ClientSettings | null>;
  setClientSettings: (settings: ClientSettings) => Promise<void>;
  getConnectionCatalog: () => Promise<string | null>;
  setConnectionCatalog: (catalog: string, sshTunnelClaim?: string) => Promise<boolean>;
  discoverSshHosts: () => Promise<readonly DesktopDiscoveredSshHost[]>;
  resolveSshHost: (alias: string) => Promise<DesktopSshEnvironmentTarget>;
  requestSnapShotPermissions: (includeAccessibility: boolean) => Promise<void>;
  getSnapShotState: () => Promise<DesktopSnapShotState>;
  setupSnapShot: (action: DesktopSnapShotSetupAction) => Promise<void>;
  previewSnapShotConfig: (
    request: DesktopCaptureConfigRequest,
  ) => Promise<DesktopCaptureConfigPreview | null>;
  applySnapShotConfig: (previewId: string) => Promise<DesktopCaptureConfigApplied>;
  checkSnapShotShortcut: (
    shortcut: SnapShotShortcut,
  ) => Promise<DesktopSnapShotShortcutAvailability>;
  setSnapShotShortcutSuppressed: (suppressed: boolean) => Promise<void>;
  listPendingSnapShots: () => Promise<readonly DesktopPendingSnapShot[]>;
  readSnapShot: (id: string) => Promise<DesktopSnapShot>;
  setSnapShotAnimationDestination: (
    destination: DesktopSnapShotAnimationDestination,
  ) => Promise<void>;
  dismissSnapShotAnimation: (id: DesktopSnapShotId) => Promise<void>;
  acknowledgeSnapShot: (id: string) => Promise<void>;
  ensureSshEnvironment: (
    target: DesktopSshEnvironmentTarget,
    options?: DesktopSshEnvironmentEnsureOptions,
  ) => Promise<DesktopSshEnvironmentBootstrap>;
  releaseSshTunnelClaim: (claim: string) => Promise<void>;
  disconnectSshEnvironment: (target: DesktopSshEnvironmentTarget) => Promise<void>;
  fetchSshEnvironmentDescriptor: (httpBaseUrl: string) => Promise<ExecutionEnvironmentDescriptor>;
  bootstrapSshBearerSession: (
    httpBaseUrl: string,
    credential: string,
  ) => Promise<AuthAccessTokenResult>;
  fetchSshSessionState: (httpBaseUrl: string, bearerToken: string) => Promise<AuthSessionState>;
  onSshPasswordPrompt: (listener: (request: DesktopSshPasswordPromptRequest) => void) => () => void;
  /** Fires with a prompt's request id once it is answered, cancelled, expired or abandoned. */
  onSshPasswordPromptSettled: (listener: (requestId: string) => void) => () => void;
  resolveSshPasswordPrompt: (requestId: string, password: string | null) => Promise<void>;
  getServerExposureState: () => Promise<DesktopServerExposureState>;
  setServerExposureMode: (mode: DesktopServerExposureMode) => Promise<DesktopServerExposureState>;
  setTailscaleServeEnabled: (input: {
    readonly enabled: boolean;
    readonly port?: number;
  }) => Promise<DesktopServerExposureState>;
  getAdvertisedEndpoints: () => Promise<readonly AdvertisedEndpoint[]>;
  getWslState: () => Promise<DesktopWslState>;
  setWslBackendEnabled: (enabled: boolean) => Promise<DesktopWslState>;
  setWslDistro: (distro: string | null) => Promise<DesktopWslState>;
  setWslOnly: (enabled: boolean) => Promise<DesktopWslState>;
  pickFolder: (options?: PickFolderOptions) => Promise<string | null>;
  /** Maps a Windows path to the one a local backend (`primary` or `wsl:…`) sees; null when it cannot. */
  toLocalBackendPath: (backendId: string, windowsPath: string) => Promise<string | null>;
  pickProjectFavicon: (initialPath?: string) => Promise<string | null>;
  pickThemeFiles: () => Promise<readonly PickedThemeFile[] | null>;
  setTheme: (theme: DesktopTheme) => Promise<void>;
  showContextMenu: <T extends string>(
    items: readonly ContextMenuItem<T>[],
    position?: { x: number; y: number },
    source?: ContextMenuSource,
  ) => Promise<T | null>;
  receiveProviderAuthCallback: (authorizationUrl: string) => Promise<string>;
  cancelProviderAuthCallback: (authorizationUrl: string) => Promise<void>;
  startFileDrag: (input: { environmentId: EnvironmentId; path: string }) => Promise<boolean>;
  openExternal: (url: string) => Promise<boolean>;
  /** Reads http(s) media in the main process, outside renderer CORS and CSP; null on network failure. */
  readMedia: (url: string) => Promise<DesktopMediaRead | null>;
  /** Writes a PNG from the main process; the renderer's clipboard rejects writes while the window is unfocused. */
  writeClipboardPng: (png: Uint8Array) => Promise<void>;
  /** Puts a file itself on the OS clipboard; absent in desktop versions without it. */
  copyFile?: (input: DesktopCopyFileInput) => Promise<DesktopCopyFileResult>;
  /** Consumes a native Ctrl+V in a WSL desktop window when Chromium supplied no paste data. */
  takeWslImagePaste?: () => Promise<Uint8Array | null>;
  openSystemSettings: (pane: SystemSettingsPane) => Promise<boolean>;
  checkSystemPermission: (pane: SystemSettingsPane) => Promise<boolean>;
  probeRemoteEditors: () => Promise<readonly EditorId[]>;
  /**
   * Pastes the clipboard in the focused page of the main window, or of the thread pop-out
   * `threadPopoutName`. Does nothing when another window has the keyboard by then.
   */
  pasteAsText: (threadPopoutName?: string) => Promise<void>;
  onMenuAction: (listener: (action: string) => void) => () => void;
  onSnapShotEvent: (listener: (event: DesktopSnapShotEvent) => void) => () => void;
  onQuitShortcut: (listener: (event: QuitShortcutHintEvent) => void) => () => void;
  getWindowFullscreenState: () => boolean;
  /** Hears the main window, or only the thread pop-out `threadPopoutName`. */
  onWindowFullscreenStateChange: (
    listener: (fullscreen: boolean) => void,
    threadPopoutName?: string,
  ) => () => void;
  getWindowZoomFactor: () => number;
  /** Whether the main window is minimized or hidden, which its page cannot see while a pop-out is open. */
  onWindowHiddenStateChange: (listener: (hidden: boolean) => void) => () => void;
  getUpdateState: () => Promise<DesktopUpdateState>;
  /** `minimumVersion` is a track switch's checked release; nothing older is offered after. */
  setUpdateChannel: (
    channel: DesktopUpdateChannel,
    minimumVersion?: string,
  ) => Promise<DesktopUpdateState>;
  checkForUpdate: () => Promise<DesktopUpdateCheckResult>;
  downloadUpdate: () => Promise<DesktopUpdateActionResult>;
  /** With a version, installs only that downloaded build. */
  installUpdate: (expectedVersion?: string) => Promise<DesktopUpdateActionResult>;
  onUpdateState: (listener: (state: DesktopUpdateState) => void) => () => void;
  cliCommand: {
    getState: () => Promise<DesktopCliCommandState>;
    install: () => Promise<DesktopCliCommandState>;
    uninstall: () => Promise<DesktopCliCommandState>;
    addToPath: () => Promise<DesktopCliCommandState>;
  };
  webLinks: {
    setReady: (ready: boolean) => Promise<void>;
    onOpen: (listener: (url: string) => void) => () => void;
  };
  appActivation: {
    setReady: (ready: boolean) => Promise<void>;
    complete: (response: DesktopAppActivationResponse) => Promise<void>;
    onRequest: (listener: (request: DesktopAppActivationRequest) => void) => () => void;
  };
  preview: DesktopPreviewBridge;
  readonly learnOverlay?: DesktopLearnOverlayBridge;
  /** On-device dictation through macOS 26 SpeechAnalyzer; absent in older desktop builds. */
  appleSpeech?: {
    supportedLocales: () => Promise<readonly string[]>;
    prepare: (locale: string) => Promise<DesktopAppleSpeechResult>;
    transcribe: (input: { locale: string; pcm: Uint8Array }) => Promise<DesktopAppleSpeechResult>;
  };
}

/** Renderer callback invoked by Electron with a fresh user gesture before display-media capture. */
export const DESKTOP_PREVIEW_RECORDING_CAPTURE_TRIGGER = "__heurelDesktopPreviewRecordingCapture";

/**
 * Dictation for the annotation editor drawn inside a preview guest. The guest only shows
 * controls and forwards trusted user gestures; the renderer records, with its consent
 * checks, and publishes state back. `shortcuts` are the dictation chords in effect.
 */
export const DesktopPreviewAnnotationVoiceConfigSchema = Schema.Struct({
  sessionId: Schema.String.check(Schema.isMaxLength(64)),
  shortcuts: Schema.Array(KeybindingShortcut).check(Schema.isMaxLength(16)),
});
export type DesktopPreviewAnnotationVoiceConfig =
  typeof DesktopPreviewAnnotationVoiceConfigSchema.Type;

export const DesktopPreviewAnnotationVoiceEventSchema = Schema.Struct({
  sessionId: Schema.String.check(Schema.isMaxLength(64)),
  text: Schema.String.check(Schema.isMaxLength(100_000)),
  cursor: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  selectionEnd: Schema.optional(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  action: Schema.Literals([
    "sync",
    "start",
    "stop",
    "cancel",
    "skip",
    "settings",
    "key",
    "focus",
    "blur",
  ]),
  keyboard: Schema.optional(
    Schema.Struct({
      type: Schema.Literals(["keydown", "keyup"]),
      key: Schema.String.check(Schema.isMaxLength(32)),
      code: Schema.String.check(Schema.isMaxLength(64)),
      metaKey: Schema.Boolean,
      ctrlKey: Schema.Boolean,
      shiftKey: Schema.Boolean,
      altKey: Schema.Boolean,
      repeat: Schema.Boolean,
    }),
  ),
});
export type DesktopPreviewAnnotationVoiceEvent =
  typeof DesktopPreviewAnnotationVoiceEventSchema.Type;

export const DesktopPreviewAnnotationVoiceStateSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  sessionId: Schema.String.check(Schema.isMaxLength(64)),
  available: Schema.Boolean,
  phase: Schema.Literals([
    "idle",
    "preparing",
    "recording",
    "transcribing",
    "post-processing",
    "error",
  ]),
  status: Schema.NullOr(Schema.String),
  errorAction: Schema.NullOr(Schema.Literals(["retry", "settings"])),
  preview: Schema.NullOr(Schema.String),
  level: Schema.Number,
  shortcutLabel: Schema.NullOr(Schema.String),
  freezesEditor: Schema.Boolean,
  blocksSubmission: Schema.Boolean,
  draft: Schema.NullOr(Schema.Struct({ text: Schema.String, cursor: Schema.Int })),
});
export type DesktopPreviewAnnotationVoiceState =
  typeof DesktopPreviewAnnotationVoiceStateSchema.Type;

export const DesktopPreviewPickElementInputSchema = Schema.Struct({
  tabId: DesktopPreviewTabIdSchema,
  voice: Schema.optional(DesktopPreviewAnnotationVoiceConfigSchema),
});

export interface DesktopPreviewBridge {
  setForwardedShortcuts: (shortcuts: ReadonlyArray<PreviewForwardedShortcut>) => Promise<void>;
  createTab: (tabId: string, defaults?: DesktopPreviewTabDefaults) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  registerWebview: (tabId: string, webContentsId: number) => Promise<void>;
  navigate: (tabId: string, url: string) => Promise<void>;
  goBack: (tabId: string) => Promise<void>;
  goForward: (tabId: string) => Promise<void>;
  refresh: (tabId: string) => Promise<void>;
  stopLoading: (tabId: string) => Promise<void>;
  zoomIn: (tabId: string) => Promise<void>;
  zoomOut: (tabId: string) => Promise<void>;
  resetZoom: (tabId: string) => Promise<void>;
  setZoomFactor: (tabId: string, zoomFactor: number) => Promise<void>;
  hardReload: (tabId: string) => Promise<void>;
  setColorScheme: (tabId: string, colorScheme: DesktopPreviewColorScheme) => Promise<void>;
  setAudioMuted: (tabId: string, audioMuted: boolean) => Promise<void>;
  findInPage: (
    tabId: string,
    text: string,
    options: { forward: boolean; newSession: boolean },
  ) => Promise<void>;
  stopFindInPage: (tabId: string) => Promise<void>;
  /** Tells the tab's server whether its webview is on screen. */
  setShown: (tabId: string, shown: boolean) => Promise<void>;
  /** Tells the tab's server whether its webview is drawn at full detail for a capture. */
  setCaptureDrawn: (tabId: string, drawn: boolean) => Promise<void>;
  /** Closes DevTools when they are already open. */
  openDevTools: (tabId: string) => Promise<void>;
  closeDevTools: (tabId: string) => Promise<void>;
  clearCookies: (environmentId: EnvironmentId, profileId?: string) => Promise<void>;
  clearCache: (environmentId: EnvironmentId, profileId?: string) => Promise<void>;
  getPreviewConfig: (
    environmentId: EnvironmentId,
    profileId?: string,
    tunnelLoopback?: boolean,
    learnerOnly?: boolean,
  ) => Promise<DesktopPreviewWebviewConfig>;
  /** Main asks for an environment's tunnel URL once per connection a tunnelled page opens. */
  onTunnelAccessRequest: (
    listener: (request: DesktopPreviewTunnelAccessRequest) => void,
  ) => () => void;
  resolveTunnelAccess: (requestId: string, url: string | null) => Promise<void>;
  /** Forwards an environment's loopback port to this machine until stopped or the app quits. */
  forwardPort: (environmentId: EnvironmentId, remotePort: number) => Promise<DesktopPortForward>;
  stopPortForward: (environmentId: EnvironmentId, remotePort: number) => Promise<void>;
  listPortForwards: () => Promise<ReadonlyArray<DesktopPortForward>>;
  /** Whether the environment runs on this machine, where its ports need no forward. */
  sharesLoopback: (environmentId: EnvironmentId) => Promise<boolean>;
  onPortForwards: (listener: (forwards: ReadonlyArray<DesktopPortForward>) => void) => () => void;
  listBrowserImportSources: () => Promise<ReadonlyArray<BrowserImportSource>>;
  importBrowserCookies: (input: {
    readonly environmentId: EnvironmentId;
    readonly sourceId: BrowserImportSourceId;
    readonly sourceProfileDirectory: string;
    readonly targetProfileId: string;
  }) => Promise<BrowserImportResult>;
  setAnnotationTheme: (theme: DesktopPreviewAnnotationTheme) => Promise<void>;
  setAnnotationSendEnabled: (tabId: string, enabled: boolean) => Promise<void>;
  annotationVoice: {
    onEvent: (
      listener: (tabId: string, event: DesktopPreviewAnnotationVoiceEvent) => void,
    ) => () => void;
    update: (state: DesktopPreviewAnnotationVoiceState) => Promise<void>;
  };
  /** Resolves with the annotation and attach/send intent, or null on cancellation. Rejects if activation fails. */
  pickElement: (
    tabId: string,
    voice?: DesktopPreviewAnnotationVoiceConfig,
  ) => Promise<PreviewAnnotationSubmissionResult | null>;
  cancelPickElement: (tabId: string) => Promise<void>;
  captureScreenshot: (
    tabId: string,
  ) => Promise<DesktopPreviewScreenshotArtifact | PreviewCaptureFailureEncoded>;
  /** Captures one in-memory screenshot (<= 2 MB) without persisting any file on disk. */
  captureMemorySnapshot: (
    tabId: string,
  ) => Promise<DesktopPreviewMemorySnapshot | PreviewCaptureFailureEncoded>;
  revealArtifact: (path: string) => Promise<void>;
  copyArtifactToClipboard: (path: string) => Promise<void>;
  /** Reads a capture this app saved, by its artifact id; rejects files over `maxBytes`. */
  readArtifact: (artifactId: string, maxBytes: number) => Promise<Uint8Array>;
  pictureInPicture: {
    open: (tabId: string) => Promise<void>;
    close: (tabId: string) => Promise<void>;
  };
  recording: {
    onInput: (listener: (event: DesktopPreviewRecordingInputEvent) => void) => () => void;
    startScreencast: (tabId: string) => Promise<void | PreviewCaptureFailureEncoded>;
    stopScreencast: (tabId: string) => Promise<void>;
    save: (
      tabId: string,
      mimeType: string,
      data: Uint8Array,
    ) => Promise<DesktopPreviewRecordingArtifact>;
  };
  onStateChange: (listener: (tabId: string, state: DesktopPreviewTabState) => void) => () => void;
  onPointerEvent: (listener: (event: DesktopPreviewPointerEvent) => void) => () => void;
  onOpenLink: (listener: (event: DesktopPreviewOpenLinkEvent) => void) => () => void;
  onFindResult: (listener: (event: DesktopPreviewFindResultEvent) => void) => () => void;
}

export type ConfirmDialogVariant = "default" | "destructive";

export interface ConfirmDialogOptions {
  readonly variant?: ConfirmDialogVariant;
  /** Which button takes focus on open. Defaults to Cancel; destructive confirms always keep Cancel. */
  readonly initialFocus?: "confirm" | "cancel";
}

export interface LocalApi {
  dialogs: {
    pickFolder: (options?: PickFolderOptions) => Promise<string | null>;
    confirm: (message: string, options?: ConfirmDialogOptions) => Promise<boolean>;
  };
  shell: {
    openExternal: (url: string) => Promise<void>;
    openSystemSettings: (pane: SystemSettingsPane) => Promise<void>;
  };
  contextMenu: {
    show: <T extends string>(
      items: readonly ContextMenuItem<T>[],
      position?: { x: number; y: number },
      source?: ContextMenuSource,
      options?: { minWidth: number },
    ) => Promise<T | null>;
    close: () => Promise<void>;
  };
  persistence: {
    getClientSettings: () => Promise<ClientSettings | null>;
    setClientSettings: (settings: ClientSettings) => Promise<void>;
  };
}
