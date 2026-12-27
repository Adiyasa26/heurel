import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import type { ModelSelection } from "@heurel/contracts/modelSelection";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { getCustomModelOptionsByInstance } from "~/modelSelection";
import { providerInstanceEntriesFor } from "~/providerInstances";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { EMPTY_SERVER_PROVIDERS } from "~/state/server";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { getTriggerDisplayModelName } from "../chat/providerIconUtils";

/** Names a course's agent for `LearnPaperStack`: its provider's icon and the model's short name. */
export function useLearnAgent(environmentId: EnvironmentId) {
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const models = getCustomModelOptionsByInstance(settings, providers);
  return (selection: ModelSelection | null | undefined) => {
    const entry = entries.find((item) => item.instanceId === selection?.instanceId);
    if (!selection || !entry) return undefined;
    const model = models.get(entry.instanceId)?.find((item) => item.slug === selection.model);
    return {
      icon: (
        <ProviderInstanceIcon
          driverKind={entry.driverKind}
          displayName={entry.displayName}
          accentColor={entry.accentColor}
          acpRegistryAgentId={entry.acpRegistryAgentId}
          acpRegistryIconUrl={entry.acpRegistryIconUrl}
          iconClassName="size-[1.15em]"
        />
      ),
      label: model ? getTriggerDisplayModelName(model, entry.driverKind) : selection.model,
    };
  };
}
