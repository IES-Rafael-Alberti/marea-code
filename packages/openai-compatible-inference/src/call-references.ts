import {
  inferenceProviderReference,
  InferenceProviderError,
  type InferenceProviderEvent,
  type InferenceProviderReference,
} from "@marea/plugin-api";

import type { CallReferenceSource } from "./contracts.js";

/** A call has one identifier, maybe two; an endpoint inventing more is not told about. */
export const MAX_CALL_REFERENCES = 8;

/**
 * A provider's identifiers of one call: its response header and the reference of stream chunks.
 * Each new one is told once, up to a bound that keeps memory constant however many ids a stream
 * sends; the latest one, even a repeated one, names any failure of the call.
 */
export class CallReferences {
  #latest: InferenceProviderReference | undefined;
  readonly #seen = new Set<string>();
  readonly #source: CallReferenceSource;

  public constructor(source: CallReferenceSource) {
    this.#source = source;
  }

  public fromHeaders(headers: Headers): readonly InferenceProviderEvent[] {
    return this.observe(headers.get(this.#source.header));
  }

  public observe(id: string | null | undefined): readonly InferenceProviderEvent[] {
    const reference = inferenceProviderReference(this.#source.provider, id);
    if (reference === undefined) return [];
    this.#latest = reference;
    if (this.#seen.has(reference.id) || this.#seen.size === MAX_CALL_REFERENCES) return [];
    this.#seen.add(reference.id);
    return [Object.freeze({ type: "provider-reference", ...reference })];
  }

  /** The failure, naming the call when the provider already identified it. */
  public name(error: InferenceProviderError): InferenceProviderError {
    return error.withReference(this.#latest);
  }
}
