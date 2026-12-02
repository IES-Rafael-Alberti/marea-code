import type { ProviderModel } from "@marea/plugin-api";

type ModelList = readonly ProviderModel[];

/** How long a loaded list is current, and how long a failed load waits before the next one. */
const FRESH_MS = 300_000;
const RETRY_MS = 60_000;

interface Connection {
  list?: ModelList;
  refreshAt: number;
  loading?: Promise<void>;
}

/**
 * Model lists per provider connection for the teacher's context lookups, kept like the inference
 * catalog: one load at a time per connection, the last good list kept when a refresh fails, and
 * only the first load awaited, so a configuration read never waits for a refresh once a list is
 * known. Undefined only while no list has ever loaded.
 */
export function lastGoodModels(now: () => number = Date.now) {
  const connections = new Map<string, Connection>();
  return async (key: string, load: () => Promise<ModelList>): Promise<ModelList | undefined> => {
    const connection = connections.get(key) ?? { refreshAt: Number.NEGATIVE_INFINITY };
    connections.set(key, connection);
    if (now() >= connection.refreshAt) {
      connection.loading ??= load().then(
        (list) => {
          connection.list = list;
          connection.refreshAt = now() + FRESH_MS;
          delete connection.loading;
        },
        () => {
          connection.refreshAt = now() + RETRY_MS;
          delete connection.loading;
        },
      );
      if (connection.list === undefined) await connection.loading;
    }
    return connection.list;
  };
}
