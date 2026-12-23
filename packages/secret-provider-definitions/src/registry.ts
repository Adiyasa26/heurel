import { makeSecretProviderDefinitionRegistry } from "@heurel/secret-provider-core/shared/definition";
import * as OnePassword from "@heurel/secret-provider-onepassword/shared/definition";

export const builtInSecretProviderDefinitions = makeSecretProviderDefinitionRegistry([
  OnePassword.definition,
]);
