import { createInferenceProviderResolver } from "./provider-resolver.js";
import type {
  InferenceProvider,
  InferenceProviderCatalogEntry,
  InferenceProviderConfiguration,
} from "@marea/plugin-api";
import type { InferenceProviderResolver } from "../product-http/contracts.js";
import { connectionConfiguration, type ModelCatalogs } from "./model-catalogs.js";

/** New admissions use the current revision; admitted streams retain their provider instance. */
export function managedProviderResolver(
  catalog: readonly InferenceProviderCatalogEntry[],
  read: () => {
    revision: number;
    connections: Readonly<Record<string, Readonly<Record<string, string>>>>;
  } | null,
  legacy: Readonly<Record<string, InferenceProviderConfiguration>>,
  catalogs?: ModelCatalogs,
): InferenceProviderResolver {
  const fallback = read() === null ? createInferenceProviderResolver(catalog, legacy) : undefined;
  let revision: number | undefined;
  const cache = new Map<string, InferenceProvider>();
  return {
    resolve(id) {
      const state = read();
      if (state === null) return fallback?.resolve(id);
      const next = state.revision;
      if (revision !== next) {
        cache.clear();
        revision = next;
      }
      const cached = cache.get(id);
      if (cached !== undefined) return cached;
      const fields = state.connections[id];
      const entry = catalog.find((item) => item.manifest.id === id);
      if (fields === undefined || entry === undefined) return undefined;
      const config = connectionConfiguration(fields);
      // Admission shares the connection's catalog with the server's own context lookups.
      const models = catalogs?.catalogFor(entry, config);
      const provider = entry.create(models === undefined ? config : { ...config, models });
      cache.set(id, provider);
      return provider;
    },
  };
}
