import { readFileSync } from "node:fs";

import { inferenceProviderCatalog } from "@marea/plugin-runtime";

import { managedProviderResolver } from "../../model-gateway/managed-provider-resolver.js";
import type { ModelCatalogs } from "../../model-gateway/model-catalogs.js";
import type { TeacherHostConfig } from "./teacher-host-config.js";

/**
 * The host's inference providers: saved connections, else the installation's credential files,
 * admitting with the connection catalogs the server's own context lookups share.
 */
export function hostProviders(
  providers: TeacherHostConfig["providers"],
  read: Parameters<typeof managedProviderResolver>[1],
  models: ModelCatalogs,
) {
  return managedProviderResolver(
    inferenceProviderCatalog,
    read,
    Object.fromEntries(
      providers.map(({ pluginId, credentialPath, ...configuration }) => [
        pluginId,
        { ...configuration, apiKey: readFileSync(credentialPath, "utf8") },
      ]),
    ),
    models,
  );
}
