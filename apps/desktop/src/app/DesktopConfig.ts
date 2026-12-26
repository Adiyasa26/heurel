import { OtlpHeadersFromString, OtlpProtocol } from "@heurel/shared/observability";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Option from "effect/Option";

const trimNonEmptyOption = (value: string): Option.Option<string> => {
  const trimmed = value.trim();
  return trimmed.length > 0 ? Option.some(trimmed) : Option.none();
};

export const trimmedString = (name: string) =>
  Config.String(name).pipe(Config.option, Config.map(Option.flatMap(trimNonEmptyOption)));

/** The XDG spec ignores relative base directories; using one would follow the working directory. */
export const xdgBaseDirectory = (name: string) =>
  trimmedString(name).pipe(Config.map(Option.filter((value) => value.startsWith("/"))));

const optionalBoolean = (name: string) =>
  Config.Boolean(name).pipe(Config.option, Config.map(Option.getOrElse(() => false)));

const commaSeparatedStrings = (name: string) =>
  trimmedString(name).pipe(
    Config.map(
      Option.match({
        onNone: () => [],
        onSome: (value) =>
          value
            .split(",")
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0),
      }),
    ),
  );

const compactEnv = (env: Readonly<Record<string, string | undefined>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );

export const DesktopConfig = Config.all({
  appDataDirectory: trimmedString("APPDATA"),
  xdgConfigHome: xdgBaseDirectory("XDG_CONFIG_HOME"),
  xdgDataHome: xdgBaseDirectory("XDG_DATA_HOME"),
  heurelHome: trimmedString("HEUREL_HOME"),
  devServerUrl: Config.URL("VITE_DEV_SERVER_URL").pipe(Config.option),
  /** Development only: its own profile, so side-by-side dev windows don't share one or its lock. */
  userDataDirectoryOverride: trimmedString("HEUREL_DESKTOP_USER_DATA_DIR"),
  appUserModelIdOverride: trimmedString("HEUREL_DESKTOP_APP_USER_MODEL_ID"),
  devRemoteHeurelServerEntryPath: trimmedString("HEUREL_DEV_REMOTE_HEUREL_SERVER_ENTRY_PATH"),
  configuredBackendPort: Config.Port("HEUREL_PORT").pipe(Config.option),
  commitHashOverride: trimmedString("HEUREL_COMMIT_HASH"),
  desktopLanHostOverride: trimmedString("HEUREL_DESKTOP_LAN_HOST"),
  desktopHttpsEndpointUrls: commaSeparatedStrings("HEUREL_DESKTOP_HTTPS_ENDPOINTS"),
  otlpTracesUrl: trimmedString("HEUREL_OTLP_TRACES_URL"),
  otlpMetricsUrl: trimmedString("HEUREL_OTLP_METRICS_URL"),
  otlpLogsUrl: trimmedString("HEUREL_OTLP_LOGS_URL"),
  otlpExportIntervalMs: Config.Int("HEUREL_OTLP_EXPORT_INTERVAL_MS").pipe(
    Config.withDefault(10_000),
  ),
  otlpHeaders: Config.schema(OtlpHeadersFromString, "HEUREL_OTLP_HEADERS").pipe(Config.option),
  otlpProtocol: Config.schema(OtlpProtocol, "HEUREL_OTLP_PROTOCOL").pipe(
    Config.withDefault("http/json"),
  ),
  desktopLauncherPath: trimmedString("HEUREL_DESKTOP_LAUNCHER_PATH"),
  appImagePath: trimmedString("APPIMAGE"),
  disableAutoUpdate: optionalBoolean("HEUREL_DISABLE_AUTO_UPDATE"),
  mockUpdates: optionalBoolean("HEUREL_DESKTOP_MOCK_UPDATES"),
  mockUpdateServerPort: Config.Port("HEUREL_DESKTOP_MOCK_UPDATE_SERVER_PORT").pipe(
    Config.withDefault(3000),
  ),
});

export const layerTest = (env: Readonly<Record<string, string | undefined>>) =>
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: compactEnv(env) }));
