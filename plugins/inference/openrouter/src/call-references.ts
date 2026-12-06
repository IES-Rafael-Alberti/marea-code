import {
  inferenceProviderReference,
  InferenceProviderError,
  type InferenceProviderEvent,
  type InferenceProviderReference,
} from "@marea/plugin-api";

/** OpenRouter sends the generation id of every response in this header, errors included. */
const GENERATION_HEADER = "x-generation-id";

/**
 * OpenRouter's identifiers of one call: the `X-Generation-Id` header and the `id` of stream
 * chunks (`gen-…`). Each new one is told once; the latest names any failure of the call.
 */
export class CallReferences {
  #latest: InferenceProviderReference | undefined;
  readonly #seen = new Set<string>();

  public fromHeaders(headers: Headers): readonly InferenceProviderEvent[] {
    return this.observe(headers.get(GENERATION_HEADER));
  }

  public observe(id: string | null | undefined): readonly InferenceProviderEvent[] {
    const reference = inferenceProviderReference("openrouter", id);
    if (reference === undefined || this.#seen.has(reference.id)) return [];
    this.#seen.add(reference.id);
    this.#latest = reference;
    return [Object.freeze({ type: "provider-reference", ...reference })];
  }

  /** The failure, naming the call when OpenRouter already identified it. */
  public name(error: InferenceProviderError): InferenceProviderError {
    return error.withReference(this.#latest);
  }
}
