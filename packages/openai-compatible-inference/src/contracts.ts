import type { InferenceOrigin, InferenceProviderRequest } from "@marea/plugin-api";

/** Where a provider serves `/chat/completions` and the credential it expects as a Bearer token. */
export interface OpenAiCompatibleConfiguration {
  readonly apiKey: string;
  readonly endpoint: string;
}

export interface ChatCompletionsHttpRequest {
  readonly apiKey: string;
  readonly body: InferenceProviderRequest;
  readonly endpoint: string;
  readonly signal: AbortSignal;
}

export interface ChatCompletionsHttpResponse {
  readonly body: ReadableStream<Uint8Array> | null;
  readonly headers: Headers;
  readonly ok: boolean;
  readonly status: number;
}

export interface ChatCompletionsHttpPort {
  send(request: ChatCompletionsHttpRequest): Promise<ChatCompletionsHttpResponse>;
}

interface ChatCompletionDelta {
  readonly content?: string | null | undefined;
  readonly toolCalls?: readonly ToolCallDelta[] | undefined;
}

export interface ToolCallDelta {
  readonly arguments?: string | undefined;
  readonly id?: string | undefined;
  readonly index: number;
  readonly name?: string | undefined;
}

/** What a provider adds to a standard stream chunk, read by its dialect. */
export interface ChunkMetadata {
  /** The company serving the request and the exact model version, when the chunk names them. */
  readonly origin?: InferenceOrigin;
  /** The provider's identifier of the response, when the chunk carries one; unchecked. */
  readonly reference?: string;
}

export interface ChatCompletionChunk extends ChunkMetadata {
  readonly delta?: ChatCompletionDelta | undefined;
  /** Present when the provider reported a failure inside the stream; sanitized. */
  readonly errorCode?: string;
  readonly finishReason?: string | null | undefined;
  readonly usage?: ChatCompletionUsage | undefined;
}

interface ChatCompletionUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** How a provider names its calls: the reference provider and the response header. */
export interface CallReferenceSource {
  /** The `provider` of every reference told, such as `openrouter`. */
  readonly provider: string;
  /** A response header carrying the call's identifier, read on success and refusal alike. */
  readonly header: string;
}

/**
 * What differs between servers that speak the same chat-completions protocol. Everything else
 * (request body, stream, tool calls, finish reasons, HTTP statuses) is shared.
 */
export interface OpenAiCompatibleDialect {
  /**
   * Reads the provider's own fields of a chunk the shared schema already accepted, from the raw
   * JSON object. It must not throw: an unusual metadata value is dropped, never a failed answer.
   */
  readonly chunkMetadata: (chunk: object) => ChunkMetadata;
  /** Whether a refused response says the request does not fit the model's context window. */
  readonly contextExceeded: (response: ChatCompletionsHttpResponse) => Promise<boolean>;
  readonly references: CallReferenceSource;
}
