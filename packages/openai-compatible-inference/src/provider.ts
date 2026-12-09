import type { AdmittedRequest } from "./context-preflight.js";
import { CallReferences } from "./call-references.js";
import type {
  InferenceCancellation,
  InferenceFinishReason,
  InferenceProvider,
  InferenceProviderEvent,
  InferenceProviderRequest,
} from "@marea/plugin-api";
import { InferenceProviderError, inferenceProviderReference } from "@marea/plugin-api";

import type {
  ChatCompletionChunk,
  ChatCompletionsHttpPort,
  ChatCompletionsHttpResponse,
  OpenAiCompatibleConfiguration,
  OpenAiCompatibleDialect,
} from "./contracts.js";
import { sendFailure, streamFailure } from "./connection-failure.boundary.js";
import { parseChatCompletionData } from "./chat-completions-http.boundary.js";
import { safeCode } from "./chunk-shape.boundary.js";
import { readSseData } from "./sse.boundary.js";
import { ToolCallAccumulator } from "./tool-calls.boundary.js";

function providerError(
  code: InferenceProviderError["code"],
  message: string,
  retryable: boolean,
  retryAfterMs?: number,
): InferenceProviderError {
  return new InferenceProviderError({
    code,
    message,
    retryable,
    // Stryker disable next-line ConditionalExpression: the error exposes undefined in both cases.
    ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
  });
}

function retryAfterMilliseconds(headers: Headers): number | undefined {
  // Stryker disable next-line StringLiteral: every nonnumeric fallback yields no retry delay.
  const value = headers.get("retry-after") ?? "";
  if (!/^\d+$/u.test(value)) {
    return undefined;
  }
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) && seconds <= 86_400 ? seconds * 1_000 : undefined;
}

/** Statuses that say what went wrong; none of them is fixed by sending the request again. */
const FINAL_STATUSES: ReadonlyMap<number, readonly [InferenceProviderError["code"], string]> =
  new Map([
    [401, ["authentication-failed", "The inference provider rejected its server credential."]],
    [403, ["authentication-failed", "The inference provider rejected its server credential."]],
    [402, ["credit-exhausted", "The inference provider account has no credit left."]],
    [400, ["request-rejected", "The inference provider rejected the request."]],
    [404, ["model-unavailable", "The inference provider has no route for the selected model."]],
  ]);

async function httpError(
  response: ChatCompletionsHttpResponse,
  dialect: OpenAiCompatibleDialect,
): Promise<InferenceProviderError> {
  if (await dialect.contextExceeded(response))
    return providerError(
      "context-exceeded",
      "The inference provider reported that the request exceeds the model context window.",
      false,
    );
  const final = FINAL_STATUSES.get(response.status);
  if (final !== undefined) return providerError(final[0], final[1], false);
  const retryAfterMs = retryAfterMilliseconds(response.headers);
  if (response.status === 429) {
    return providerError(
      "rate-limited",
      "The inference provider rate limit was reached.",
      true,
      retryAfterMs,
    );
  }
  if (response.status === 408) {
    return providerError("unavailable", "The inference provider timed out.", true, retryAfterMs);
  }
  return response.status >= 500
    ? providerError("unavailable", "The inference provider is unavailable.", true)
    : providerError("invalid-response", "The inference provider rejected the request.", false);
}

/** Reasons that end a response without being a normal completion; handled after usage. */
type AbnormalFinish = "content_filter" | "error";

/** Shown in place of an answer the provider's filter blocked; the turn still completes. */
const CONTENT_FILTER_NOTICE =
  "El proveedor del modelo ha bloqueado esta respuesta con su filtro de contenido. Reformula tu mensaje e inténtalo de nuevo.";

function finishReason(
  value: string | null | undefined,
): InferenceFinishReason | AbnormalFinish | undefined {
  if (value == null) {
    return undefined;
  }
  if (value === "tool_calls") {
    return "tool-call";
  }
  if (value === "stop" || value === "length" || value === "content_filter" || value === "error") {
    return value;
  }
  // An answer that ended for a reason Marea does not know may be incomplete, as with
  // DeepSeek's `insufficient_system_resource`: a new answer can succeed.
  throw providerError(
    "unavailable",
    `The inference provider ended the answer with an unsupported finish reason (${safeCode(value)}).`,
    true,
  );
}

/** A response the provider cut short: an error is retried; a filtered one ends with a notice. */
function* abnormalCompletion(
  reason: AbnormalFinish,
  streamedText: boolean,
): Generator<InferenceProviderEvent> {
  if (reason === "error") {
    throw providerError(
      "unavailable",
      "The inference provider reported an error while answering.",
      true,
    );
  }
  // Calls cut off by the filter are dropped: the student cannot review half a request.
  yield Object.freeze({
    text: `${streamedText ? "\n\n" : ""}${CONTENT_FILTER_NOTICE}`,
    type: "text-delta",
  });
  yield Object.freeze({ finishReason: "stop", type: "completed" });
}

/** Tells who answers once, from the first chunk that names it. */
function originReporter(onOrigin: InferenceProviderRequest["onOrigin"]) {
  let reported = false;
  return (origin: ChatCompletionChunk["origin"]): void => {
    if (reported || origin === undefined) return;
    reported = true;
    onOrigin?.(origin);
  };
}

async function* translateStream(
  response: ChatCompletionsHttpResponse,
  { contextWindowTokens, onOrigin, requestId }: AdmittedRequest,
  references: CallReferences,
  dialect: OpenAiCompatibleDialect,
): AsyncIterable<InferenceProviderEvent> {
  if (response.body === null) {
    throw providerError(
      "invalid-response",
      "The inference provider returned no stream body.",
      false,
    );
  }
  const calls = new ToolCallAccumulator(requestId);
  let completed = false;
  const reportOrigin = originReporter(onOrigin);
  let reason: InferenceFinishReason | AbnormalFinish | undefined;
  let streamedText = false;
  let usage: InferenceProviderEvent | undefined;
  for await (const data of readSseData(response.body)) {
    if (data === "[DONE]") {
      completed = true;
      break;
    }
    const chunk = parseChatCompletionData(data, dialect.chunkMetadata);
    reportOrigin(chunk.origin);
    yield* references.observe(chunk.reference);
    if (chunk.errorCode !== undefined) {
      throw providerError(
        "unavailable",
        `The inference provider reported an error while streaming (${chunk.errorCode}).`,
        true,
      );
    }
    const text = chunk.delta?.content;
    if (text !== undefined && text !== null && text.length > 0) {
      streamedText = true;
      yield Object.freeze({ text, type: "text-delta" });
    }
    if (chunk.delta?.toolCalls !== undefined) {
      calls.add(chunk.delta.toolCalls);
    }
    reason = finishReason(chunk.finishReason) ?? reason;
    if (chunk.usage !== undefined) {
      usage = Object.freeze({
        ...chunk.usage,
        ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
        type: "usage",
      });
    }
  }
  if (!completed)
    throw providerError("unavailable", "The inference provider stream was interrupted.", true);
  // Usage first: what the provider charged is accounted for even if a later step fails.
  if (usage !== undefined) {
    yield usage;
  }
  if (reason === undefined) {
    // The stream closed normally but never said the answer was finished: it was cut short.
    throw providerError(
      "unavailable",
      "The inference provider stream ended before completion.",
      true,
    );
  }
  if (reason === "error" || reason === "content_filter") {
    yield* abnormalCompletion(reason, streamedText);
    return;
  }
  for (const event of calls.finish()) {
    yield event;
  }
  yield Object.freeze({ finishReason: reason, type: "completed" });
}

function aborted(): InferenceProviderError {
  return providerError("aborted", "The inference request was cancelled.", false);
}

/** Admits a request before it is sent, such as against the model's context window. */
export type Preflight = (
  request: InferenceProviderRequest,
  signal: AbortSignal,
) => Promise<AdmittedRequest>;

export interface OpenAiCompatibleProviderOptions {
  readonly configuration: OpenAiCompatibleConfiguration;
  readonly dialect: OpenAiCompatibleDialect;
  readonly http: ChatCompletionsHttpPort;
  readonly preflight?: Preflight | undefined;
}

/** An inference provider for a server that streams OpenAI-compatible chat completions. */
export function createOpenAiCompatibleProvider({
  configuration,
  dialect,
  http,
  preflight,
}: OpenAiCompatibleProviderOptions): InferenceProvider {
  // A name references cannot carry would silently drop every identifier of every call.
  if (inferenceProviderReference(dialect.references.provider, "call") === undefined) {
    throw new TypeError(
      `The dialect's reference provider name is invalid (${safeCode(dialect.references.provider)}): use lowercase letters, digits and hyphens.`,
    );
  }
  return Object.freeze({
    async *stream(
      request: InferenceProviderRequest,
      cancellation: InferenceCancellation,
    ): AsyncIterable<InferenceProviderEvent> {
      if (cancellation.aborted) {
        throw aborted();
      }
      const controller = new AbortController();
      const unsubscribe = cancellation.subscribe(() => {
        controller.abort();
      });
      try {
        const admitted: AdmittedRequest =
          preflight === undefined ? request : await preflight(request, controller.signal);
        let response: ChatCompletionsHttpResponse;
        request.onDispatch?.();
        try {
          response = await http.send({
            apiKey: configuration.apiKey,
            body: admitted,
            endpoint: configuration.endpoint,
            signal: controller.signal,
          });
        } catch (error) {
          throw controller.signal.aborted ? aborted() : sendFailure(error);
        }
        const references = new CallReferences(dialect.references);
        const named = references.fromHeaders(response.headers);
        if (!response.ok) {
          throw references.name(await httpError(response, dialect));
        }
        try {
          yield* named;
          yield* translateStream(response, admitted, references, dialect);
        } catch (error) {
          if (controller.signal.aborted) throw references.name(aborted());
          throw references.name(error instanceof InferenceProviderError ? error : streamFailure());
        }
      } finally {
        unsubscribe();
      }
    },
  });
}
