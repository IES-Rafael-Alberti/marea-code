import type { InferenceProviderError } from "@marea/plugin-api";

import type { ModelGatewayRetryScheduler } from "../../model-gateway/contracts.js";

/**
 * Waits before a retryable provider attempt: the provider's requested delay when present,
 * otherwise the configured delay doubled after each failed attempt. Up to half as much again is
 * added at random, so a whole class failing together does not retry together. The wait is never
 * longer than the configured maximum.
 */
export function createRetryScheduler(
  options: { readonly delayMs: number; readonly maxDelayMs: number },
  random: () => number = Math.random,
): ModelGatewayRetryScheduler {
  return Object.freeze({
    wait(error: InferenceProviderError, signal: AbortSignal, attempt: number): Promise<void> {
      const base = error.retryAfterMs ?? options.delayMs * 2 ** (attempt - 1);
      const delay = Math.min(base + Math.floor((random() * base) / 2), options.maxDelayMs);
      return new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason as Error);
          return;
        }
        const onAbort = () => {
          clearTimeout(timer);
          reject(signal.reason as Error);
        };
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", onAbort);
          resolve();
        }, delay);
        signal.addEventListener("abort", onAbort);
      });
    },
  });
}
