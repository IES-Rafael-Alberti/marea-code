import type { ProviderModel } from "./provider-models.js";

/** How long a loaded catalog is current before it is refreshed. */
const FRESH_MS = 300_000;
/** How long after a failed refresh the next one waits, so an outage is not asked every turn. */
const RETRY_AFTER_FAILURE_MS = 60_000;

type Catalog = readonly ProviderModel[];

/** A connection's model catalog: the last good list, or undefined before any has loaded. */
export type ModelCatalog = (signal: AbortSignal) => Promise<Catalog | undefined>;

/** Resolves with the refresh, or rejects as soon as this caller's request is cancelled. */
function untilAborted(refresh: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      reject(signal.reason as Error);
    };
    signal.addEventListener("abort", abort);
    // Starting the refresh may itself have cancelled the request.
    if (signal.aborted) abort();
    void refresh.then(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    });
  });
}

/**
 * A provider's model catalog, shared by every request of one provider connection: inference
 * admission and the teacher's context lookups keep it the same way. A single refresh runs
 * at a time and every concurrent request joins it. A failed refresh keeps the last good catalog;
 * the result is undefined only while no catalog has ever loaded. Only the first load is awaited:
 * once a catalog exists, an expired one is refreshed in the background while requests keep it.
 */
export function createModelCatalog(
  models: (signal: AbortSignal) => Promise<Catalog>,
  now: () => number,
): ModelCatalog {
  let catalog: Catalog | undefined;
  // Nothing is current before the first load, whatever the clock reads.
  let refreshAt = Number.NEGATIVE_INFINITY;
  let refreshing: Promise<void> | undefined;
  const refresh = (): Promise<void> => {
    // The shared refresh outlives any one request, so no request's cancellation stops it.
    refreshing ??= models(new AbortController().signal).then(
      (loaded) => {
        catalog = loaded;
        refreshAt = now() + FRESH_MS;
        refreshing = undefined;
      },
      () => {
        refreshAt = now() + RETRY_AFTER_FAILURE_MS;
        refreshing = undefined;
      },
    );
    return refreshing;
  };
  return async (signal) => {
    signal.throwIfAborted();
    if (now() < refreshAt) return catalog;
    const pending = refresh();
    if (catalog === undefined) await untilAborted(pending, signal);
    return catalog;
  };
}
