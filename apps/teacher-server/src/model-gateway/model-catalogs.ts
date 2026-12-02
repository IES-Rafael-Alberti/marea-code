import {
  createModelCatalog,
  ProviderModelListSchema,
  type InferenceProviderCatalogEntry,
  type InferenceProviderConfiguration,
  type ModelCatalog,
} from "@marea/plugin-api";

/** A saved connection's fields as the configuration its provider plugin receives. */
export function connectionConfiguration(
  fields: Readonly<Record<string, string>>,
): InferenceProviderConfiguration {
  return {
    apiKey: fields.apiKey ?? "",
    ...(fields.endpoint ? { endpoint: fields.endpoint } : {}),
    settings: fields,
  };
}

/**
 * One model catalog per provider connection, shared by inference admission and the server's
 * context lookups (learning notes and the materials warning): one last-good list and one refresh
 * per connection, kept apart by credentials and settings.
 */
export class ModelCatalogs {
  readonly #catalogs = new Map<string, ModelCatalog>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Undefined for a provider that does not list its models. */
  catalogFor(
    entry: InferenceProviderCatalogEntry,
    configuration: InferenceProviderConfiguration,
  ): ModelCatalog | undefined {
    const list = entry.listModels;
    if (list === undefined) return undefined;
    const key = JSON.stringify([
      entry.manifest.id,
      configuration.apiKey,
      configuration.endpoint,
      configuration.settings,
    ]);
    const catalog =
      this.#catalogs.get(key) ??
      createModelCatalog(
        async (signal) => ProviderModelListSchema.parse(await list(configuration, signal)),
        this.now,
      );
    this.#catalogs.set(key, catalog);
    return catalog;
  }
}
