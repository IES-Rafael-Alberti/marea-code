import { InferenceProviderError } from "@marea/plugin-api";

/**
 * Codes a request fails with before any connection exists: no network, no name resolution or
 * nobody listening. Bun uses its own names for some of them. Anything else, including a reset or
 * a timeout, may have happened after the provider received the request.
 */
const NEVER_CONNECTED: ReadonlySet<string> = new Set([
  "ConnectionRefused",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "FailedToOpenSocket",
]);

/** The failure of a request whose response never started. */
export function sendFailure(error: unknown): InferenceProviderError {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return new InferenceProviderError({
    code: "unavailable",
    connection: typeof code === "string" && NEVER_CONNECTED.has(code) ? "none" : "lost",
    message: "The inference provider is unavailable.",
    retryable: true,
  });
}

/** The failure of a response that stopped arriving. */
export function streamFailure(): InferenceProviderError {
  return new InferenceProviderError({
    code: "unavailable",
    connection: "lost",
    message: "The inference provider stream was interrupted.",
    retryable: true,
  });
}
