import type { ProjectId } from "@heurel/contracts/baseSchemas";
import { DEFAULT_MODEL_BY_PROVIDER } from "@heurel/contracts/model";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import type { ProviderInstanceId } from "@heurel/contracts/providerInstance";
import { isProviderAvailable } from "@heurel/contracts/server";
import {
  resolveProjectProviderInstanceEnabled,
  type ServerSettings as ServerSettingsValue,
} from "@heurel/contracts/settings";
import {
  type LegacyProjectSettingsFields,
  resolveProjectSettings,
} from "@heurel/shared/projectSettings";
import * as Effect from "effect/Effect";

import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";

/** A coding agent that is on, installed, signed in, and allowed in the course project. */
export const usableLearnAgent = Effect.fnUntraced(function* (
  settings: ServerSettingsValue,
  instanceId: ProviderInstanceId,
  projectId: ProjectId | null = null,
) {
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const instance = yield* providers.getInstance(instanceId);
  if (instance === undefined || !instance.enabled) return undefined;
  if (!resolveProjectProviderInstanceEnabled(settings, projectId, instanceId)) return undefined;
  const snapshot = yield* instance.snapshot.getSnapshot;
  const usable =
    snapshot.enabled &&
    snapshot.installed &&
    snapshot.auth.status !== "unauthenticated" &&
    snapshot.status !== "error" &&
    isProviderAvailable(snapshot);
  return usable ? { instance, snapshot } : undefined;
});

/** Whether `selection`'s provider is usable in `projectId` and still exposes `selection.model`. */
export const isUsableLearnModelSelection = Effect.fnUntraced(function* (
  settings: ServerSettingsValue | undefined,
  selection: ModelSelection,
  projectId: ProjectId | null = null,
) {
  if (settings === undefined) return false;
  const usable = yield* usableLearnAgent(settings, selection.instanceId, projectId);
  if (usable === undefined) return false;
  const models = usable.snapshot.models;
  return models.length === 0 || models.some((model) => model.slug === selection.model);
});

/**
 * The project's or environment's default agent when it can run, else the first agent that can.
 * Never the text generation model: that may be an API-only text generator, which cannot author a
 * course.
 */
export const defaultLearnAgentSelection = Effect.fnUntraced(function* (
  settings: ServerSettingsValue | undefined,
  projectId: ProjectId | null,
  project?: LegacyProjectSettingsFields | null,
) {
  if (settings === undefined) return undefined;
  const providers = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const preferred = resolveProjectSettings(settings, projectId, project).settings
    .defaultModelSelection;
  if (preferred != null && (yield* isUsableLearnModelSelection(settings, preferred, projectId))) {
    return preferred;
  }
  for (const instance of yield* providers.listInstances) {
    const usable = yield* usableLearnAgent(settings, instance.instanceId, projectId);
    if (usable === undefined) continue;
    const models = usable.snapshot.models.map((model) => model.slug);
    const driverDefault = DEFAULT_MODEL_BY_PROVIDER[instance.driverKind];
    const model =
      driverDefault !== undefined && (models.length === 0 || models.includes(driverDefault))
        ? driverDefault
        : models[0];
    if (model !== undefined) {
      return { instanceId: instance.instanceId, model } satisfies ModelSelection;
    }
  }
  return undefined;
});
