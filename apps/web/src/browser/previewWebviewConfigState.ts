import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { DesktopPreviewBridge, DesktopPreviewWebviewConfig } from "@heurel/contracts/ipc";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

import { previewBridge } from "~/components/preview/previewBridge";
import { environmentCatalog } from "~/connection/catalog";

import { tunnelsEnvironmentLoopback } from "./browserTargetResolver";

const PREVIEW_CONFIG_STALE_TIME_MS = 5 * 60_000;
const PREVIEW_CONFIG_IDLE_TTL_MS = 10 * 60_000;

export class PreviewWebviewBridgeUnavailableError extends Schema.TaggedError<PreviewWebviewBridgeUnavailableError>()(
  "PreviewWebviewBridgeUnavailableError",
  { environmentId: Schema.String },
) {
  override get message(): string {
    return `Desktop preview configuration is unavailable for environment "${this.environmentId}".`;
  }
}

export class PreviewWebviewConfigLoadError extends Schema.TaggedError<PreviewWebviewConfigLoadError>()(
  "PreviewWebviewConfigLoadError",
  {
    environmentId: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to load desktop preview configuration for environment "${this.environmentId}".`;
  }
}

export const PreviewWebviewConfigError = Schema.Union([
  PreviewWebviewBridgeUnavailableError,
  PreviewWebviewConfigLoadError,
]);
export type PreviewWebviewConfigError = typeof PreviewWebviewConfigError.Type;

type PreviewConfigBridge = Pick<DesktopPreviewBridge, "getPreviewConfig">;

const loadPreviewWebviewConfig = (
  environmentId: EnvironmentId,
  profileId: string | undefined,
  tunnelLoopback: boolean,
  learnerOnly = false,
  bridge: PreviewConfigBridge | null = previewBridge,
): Effect.Effect<DesktopPreviewWebviewConfig, PreviewWebviewConfigError> => {
  if (bridge === null) {
    return Effect.fail(new PreviewWebviewBridgeUnavailableError({ environmentId }));
  }

  return Effect.tryPromise({
    try: () =>
      bridge.getPreviewConfig(
        environmentId,
        profileId,
        learnerOnly ? false : tunnelLoopback,
        learnerOnly ? true : undefined,
      ),
    catch: (cause) => new PreviewWebviewConfigLoadError({ environmentId, cause }),
  });
};

// Atom.family needs a primitive key; keep profile last so delimiter-containing ids round-trip.
const CONFIG_KEY_DELIMITER = "\u0000";

const configKey = (
  environmentId: EnvironmentId,
  profileId: string | undefined,
  learnerOnly = false,
): string =>
  `${environmentId}${CONFIG_KEY_DELIMITER}${learnerOnly ? "1" : "0"}${CONFIG_KEY_DELIMITER}${profileId ?? ""}`;

const parseConfigKey = (
  key: string,
): { environmentId: EnvironmentId; learnerOnly: boolean; profileId?: string } => {
  const first = key.indexOf(CONFIG_KEY_DELIMITER);
  const environmentId = (first === -1 ? key : key.slice(0, first)) as EnvironmentId;
  const rest = first === -1 ? "" : key.slice(first + CONFIG_KEY_DELIMITER.length);
  const second = rest.indexOf(CONFIG_KEY_DELIMITER);
  const learnerOnly = second !== -1 && rest.slice(0, second) === "1";
  const profileId = second === -1 ? rest : rest.slice(second + CONFIG_KEY_DELIMITER.length);
  return {
    environmentId,
    learnerOnly,
    ...(profileId === "" ? {} : { profileId }),
  };
};

const previewWebviewConfigAtom = Atom.family((key: string) => {
  const { environmentId, learnerOnly, profileId } = parseConfigKey(key);
  // The catalog knows the target before the environment connects, and a change re-routes the partition.
  return Atom.make((get) =>
    loadPreviewWebviewConfig(
      environmentId,
      profileId,
      tunnelsEnvironmentLoopback(
        get(environmentCatalog.catalogValueAtom).entries.get(environmentId)?.target,
      ),
      learnerOnly,
    ),
  ).pipe(
    Atom.swr({
      staleTime: PREVIEW_CONFIG_STALE_TIME_MS,
      revalidateOnMount: true,
    }),
    Atom.setIdleTTL(PREVIEW_CONFIG_IDLE_TTL_MS),
    Atom.withLabel(`preview:webview-config:${key}`),
  );
});

export function usePreviewWebviewConfig(
  environmentId: EnvironmentId,
  profileId?: string,
  learnerOnly = false,
): DesktopPreviewWebviewConfig | null {
  const result = useAtomValue(
    previewWebviewConfigAtom(configKey(environmentId, profileId, learnerOnly)),
  );
  return AsyncResult.getOrElse(result, () => null);
}
