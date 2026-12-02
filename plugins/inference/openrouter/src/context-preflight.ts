import {
  createModelCatalog,
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  estimateTokens,
  InferenceProviderError,
  type InferenceProviderRequest,
  type ModelCatalog,
  type ProviderModel,
} from "@marea/plugin-api";

/** Admission with Marea's shared token estimate plus framing, the same one the student's
 * compaction uses. Never truncate messages. Reserve output explicitly, including on unlimited
 * budget routes. A model without a known window, or a catalog that never loaded, is assumed to
 * have the default window.
 */
const DEFAULT_OUTPUT_TOKENS = 8192;
/** An admitted request, with the capacity of the model it was admitted for. */
export type AdmittedRequest = InferenceProviderRequest & { readonly contextWindowTokens?: number };

/** Admission with a catalog of its own, loaded with `models`. */
export function createContextPreflight(
  models: (signal: AbortSignal) => Promise<readonly ProviderModel[]>,
  now: () => number = Date.now,
): (request: InferenceProviderRequest, signal: AbortSignal) => Promise<AdmittedRequest> {
  return admitWith(createModelCatalog(models, now));
}

/** Admission against `current`, a catalog the host may share with its own lookups. */
export function admitWith(
  current: ModelCatalog,
): (request: InferenceProviderRequest, signal: AbortSignal) => Promise<AdmittedRequest> {
  return async (request, signal) => {
    const catalog = await current(signal);
    const model = catalog?.find((model) => model.id === request.upstreamModel);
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
