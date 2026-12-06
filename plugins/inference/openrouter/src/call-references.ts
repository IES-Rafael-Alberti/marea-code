import {
  inferenceProviderReference,
  InferenceProviderError,
  type InferenceProviderEvent,
  type InferenceProviderReference,
} from "@marea/plugin-api";

/** OpenRouter sends the generation id of every response in this header, errors included. */
const GENERATION_HEADER = "x-generation-id";

/** A call has one generation id, maybe two; an endpoint inventing more is not told about. */
export const MAX_CALL_REFERENCES = 8;

/**
 * OpenRouter's identifiers of one call: the `X-Generation-Id` header and the `id` of stream
 * chunks (`gen-…`). Each new one is told once, up to a bound that keeps memory constant however
 * many ids a stream sends; the latest one, even a repeated one, names any failure of the call.
 */
export class CallReferences {
  #latest: InferenceProviderReference | undefined;
  readonly #seen = new Set<string>();

  public fromHeaders(headers: Headers): readonly InferenceProviderEvent[] {
    return this.observe(headers.get(GENERATION_HEADER));
  }

  public observe(id: string | null | undefined): readonly InferenceProviderEvent[] {
    const reference = inferenceProviderReference("openrouter", id);
    if (reference === undefined) return [];
    this.#latest = reference;
    if (this.#seen.has(reference.id) || this.#seen.size === MAX_CALL_REFERENCES) return [];
    this.#seen.add(reference.id);
    return [Object.freeze({ type: "provider-reference", ...reference })];
  }

  /** The failure, naming the call when OpenRouter already identified it. */
  public name(error: InferenceProviderError): InferenceProviderError {
    return error.withReference(this.#latest);
  }
}
