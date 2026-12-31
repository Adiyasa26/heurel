import type { EnvironmentId, ProjectId } from "@heurel/contracts/baseSchemas";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { useState } from "react";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import {
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "~/providerInstances";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS } from "~/state/server";

/** The tutor for a new course: what was picked here, then what is saved, then the defaults. */
export function useLearnTutorChoice(
  environmentId: EnvironmentId,
  projectId: ProjectId | null = null,
  saved?: ModelSelection | null,
) {
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const [model, setModel] = useState<ModelSelection>();
  const instanceEntries = providerInstanceEntriesFor(providers, settings, projectId);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(settings, providers);
  const selectable = (selection: ModelSelection | null | undefined) =>
    selection &&
    instanceEntries.some(
      (entry) => entry.instanceId === selection.instanceId && entry.enabled && entry.isAvailable,
    ) &&
    modelOptionsByInstance
      .get(selection.instanceId)
      ?.some((option) => option.slug === selection.model && !option.isUnavailable)
      ? selection
      : null;
  return {
    modelSelection:
      selectable(model) ??
      selectable(saved) ??
      selectable(settings.defaultModelSelection) ??
      selectable(resolveProjectDefaultProviderModelSelection(providers, settings, projectId)),
    setModel,
    instanceEntries,
    modelOptionsByInstance,
  };
}
