import { AuthFilesystemReadScope } from "@heurel/contracts/auth";
import type { EnvironmentId } from "@heurel/contracts/baseSchemas";
import {
  formatLearnProfileForPrompt,
  LEARN_PROFILE_CONTEXT_MAX_CHARS,
} from "@heurel/shared/learnProfile";

import { learnProfileQuery } from "~/rpc/learn";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQueryData } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";

/**
 * Reads the environment's private learner profile (when supported and readable) and formats it
 * for a lesson tutor's `LearnContextRecord`. Returns `undefined` when empty, off, or unavailable.
 */
export function useLearnProfilePrompt(environmentId: EnvironmentId | null): string | undefined {
  const configs = useServerConfigs();
  const supported =
    environmentId !== null &&
    configs.get(environmentId)?.environment.capabilities.learnProfile === true;
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const atom =
    environmentId !== null && supported && canRead
      ? learnProfileQuery({ environmentId, input: {} })
      : null;
  const data = useEnvironmentQueryData(atom);
  return data ? formatLearnProfileForPrompt(data, LEARN_PROFILE_CONTEXT_MAX_CHARS) : undefined;
}
