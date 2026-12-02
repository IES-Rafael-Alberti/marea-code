import { createModelCatalog, type ProviderModel } from "@marea/plugin-api";

type ModelList = readonly ProviderModel[];
type Catalog = (signal: AbortSignal) => Promise<ModelList | undefined>;

/**
 * Model catalogs per provider connection for the teacher's context lookups, with the same
 * last-good, single-flight behaviour as inference admission: only the first load is awaited, so
 * a configuration read never waits on a refresh once a list is known. Undefined only while no
 * list has ever loaded.
 */
export function lastGoodModels(now: () => number = Date.now) {
  const catalogs = new Map<string, Catalog>();
  return (key: string, load: (signal: AbortSignal) => Promise<ModelList>) => {
    const catalog = catalogs.get(key) ?? createModelCatalog(load, now);
    catalogs.set(key, catalog);
    return catalog(new AbortController().signal);
  };
}
