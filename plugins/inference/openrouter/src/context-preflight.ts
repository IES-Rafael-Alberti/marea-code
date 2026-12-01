import {
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  estimateTokens,
  InferenceProviderError,
  type InferenceProviderRequest,
  type ProviderModel,
} from "@marea/plugin-api";

/** Admission with Marea's shared token estimate plus framing, the same one the student's
 * compaction uses. Never truncate messages. Reserve output explicitly, including on unlimited
 * budget routes. A model without a known window is assumed to have the default one.
 */
const DEFAULT_OUTPUT_TOKENS = 8192;
/** An admitted request, with the capacity of the model it was admitted for. */
export type AdmittedRequest = InferenceProviderRequest & { readonly contextWindowTokens?: number };

export function createContextPreflight(
  models: (signal: AbortSignal) => Promise<readonly ProviderModel[]>,
  now: () => number = Date.now,
): (request: InferenceProviderRequest, signal: AbortSignal) => Promise<AdmittedRequest> {
  let catalog: readonly ProviderModel[] | undefined;
  let expiresAt = 0;
  return async (request, signal) => {
    signal.throwIfAborted();
    if (catalog === undefined || now() >= expiresAt) {
      try {
        catalog = await models(signal);
      } catch {
        throw new InferenceProviderError({
          code: "context-unavailable",
          message: "The model context capacity could not be verified. Retry before continuing.",
          retryable: true,
        });
      }
      expiresAt = now() + 300_000;
    }
    const model = catalog.find((model) => model.id === request.upstreamModel);
    const capacity = model?.contextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
    const requested = request.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS;
    const output =
      request.preferModelMaxOutput === true
        ? (model?.maxOutputTokens ?? requested)
        : Math.min(requested, model?.maxOutputTokens ?? DEFAULT_OUTPUT_TOKENS);
    const input =
      estimateTokens(JSON.stringify({ messages: request.messages, tools: request.tools })) + 4096;
    // Up to the default, the whole reservation must fit as before. Room asked beyond it is a
    // preference that shrinks to the space left, so a larger request never refuses more input.
    if (input + Math.min(output, DEFAULT_OUTPUT_TOKENS) > capacity) {
      throw new InferenceProviderError({
        code: "context-exceeded",
        message:
          "The complete session exceeds the model context. Marea compacts the conversation and retries; if the class materials alone exceed it, ask your teacher to reduce them or select a model with a larger context.",
        retryable: false,
      });
    }
    signal.throwIfAborted();
    return {
      ...request,
      maxOutputTokens: Math.min(output, capacity - input),
      contextWindowTokens: capacity,
    };
  };
}
