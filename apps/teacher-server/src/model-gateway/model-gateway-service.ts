import {
  type InferenceMessage,
  type InferenceProviderEvent,
  type InferenceProviderRequest,
} from "@marea/plugin-api";
import {
  ModelGatewayStreamChunkSchema,
  type ModelGatewayMessage,
  type ModelGatewayRequest,
  type ModelGatewayStreamChunk,
} from "@marea/protocol";

import type {
  ModelGateway,
  ModelGatewayClock,
  ModelGatewayRetryScheduler,
  PrivateModelRoute,
} from "./contracts.js";
import { withOpeningTurn } from "./opening-turn.js";
import { providerStream, type ProviderFailure } from "./provider-stream.boundary.js";

export interface ModelGatewayServiceOptions {
  readonly clock: ModelGatewayClock;
  readonly retry: ModelGatewayRetryScheduler;
  readonly route: PrivateModelRoute;
}

function inferenceMessage(message: ModelGatewayMessage): InferenceMessage {
  switch (message.role) {
    case "student":
      return { content: message.content, role: "user" };
    case "system":
      return { content: message.content, role: "system" };
    case "assistant":
      return {
        content: message.content,
        role: "assistant",
        toolCalls: message.toolCalls.map((call) => ({
          arguments: call.arguments,
          callId: call.callId,
          name: call.tool,
        })),
      };
    case "tool":
      return {
        content: message.content,
        role: "tool",
        toolCallId: message.callId,
      };
  }
}

function providerRequest(
  request: ModelGatewayRequest,
  route: PrivateModelRoute,
): InferenceProviderRequest {
  return Object.freeze({
    messages: withOpeningTurn(request.messages.map(inferenceMessage)),
    requestId: request.requestId,
    tools: request.tools.map((tool) => ({
      description: tool.description,
      inputSchema: tool.inputSchema,
      name: tool.name,
    })),
    upstreamModel: route.upstreamModel,
  });
}

const MAX_DELTA_LENGTH = 16_384;

/** One provider delta may exceed the chunk limit; it is sent as several chunks, in order. */
function splitDelta(text: string): readonly string[] {
  const pieces: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + MAX_DELTA_LENGTH, text.length);
    const last = text.charCodeAt(end - 1);
    // Never cut a surrogate pair in half.
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    pieces.push(text.slice(start, end));
    start = end;
  }
  return pieces;
}

/** What reaches the student: a provider reference is recorded by the ledger, never streamed. */
type StreamedEvent = Exclude<
  InferenceProviderEvent,
  { readonly type: "completed" } | { readonly type: "provider-reference" }
>;

function splitEvent(event: StreamedEvent): readonly StreamedEvent[] {
  if (event.type !== "text-delta") return [event];
  return splitDelta(event.text).map((text) => ({ text, type: "text-delta" as const }));
}

interface StreamState {
  readonly sequence: number;
  readonly usage: {
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly contextWindowTokens?: number;
  } | null;
}

function eventChunk(
  request: ModelGatewayRequest,
  clock: ModelGatewayClock,
  sequence: number,
  event: StreamedEvent,
  state: StreamState,
): { readonly chunk: ModelGatewayStreamChunk | null; readonly state: StreamState } {
  const base = {
    emittedAt: clock.now(),
    modelAlias: request.modelAlias,
    protocolVersion: request.protocolVersion,
    requestId: request.requestId,
    sequence,
  };
  if (event.type === "usage") {
    return {
      chunk: null,
      state: {
        ...state,
        usage: {
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
          ...(request.contextWindow === true && event.contextWindowTokens !== undefined
            ? { contextWindowTokens: event.contextWindowTokens }
            : {}),
        },
      },
    };
  }
  if (event.type === "text-delta") {
    return {
      chunk: ModelGatewayStreamChunkSchema.parse({
        ...base,
        event: "text-delta",
        delta: event.text,
      }),
      state: { ...state, sequence: sequence + 1 },
    };
  }
  return {
    chunk: ModelGatewayStreamChunkSchema.parse({
      ...base,
      event: "tool-call",
      arguments: event.arguments,
      callId: event.callId,
      tool: event.name,
      ...(request.diagnostics === true && event.repair !== undefined
        ? {
            repair: {
              causes: event.repair.causes,
              rawName: event.repair.rawName?.slice(0, 256) ?? null,
              rawArguments: event.repair.rawArguments.slice(0, 4_096),
            },
          }
        : {}),
    }),
    state: { ...state, sequence: sequence + 1 },
  };
}

function failedChunk(
  request: ModelGatewayRequest,
  clock: ModelGatewayClock,
  sequence: number,
  failure: ProviderFailure,
): ModelGatewayStreamChunk {
  return ModelGatewayStreamChunkSchema.parse({
    code: failure.code,
    emittedAt: clock.now(),
    event: "failed",
    message: failure.message,
    modelAlias: request.modelAlias,
    protocolVersion: request.protocolVersion,
    requestId: request.requestId,
    retryable: failure.retryable,
    sequence,
  });
}

export class ModelGatewayService implements ModelGateway {
  readonly #options: ModelGatewayServiceOptions;

  public constructor(options: ModelGatewayServiceOptions) {
    this.#options = options;
  }

  public async *stream(
    request: ModelGatewayRequest,
    signal: AbortSignal,
  ): AsyncIterable<ModelGatewayStreamChunk> {
    let state: StreamState = {
      sequence: 1,
      usage: null,
    };
    yield ModelGatewayStreamChunkSchema.parse({
      emittedAt: this.#options.clock.now(),
      event: "started",
      modelAlias: request.modelAlias,
      protocolVersion: request.protocolVersion,
      requestId: request.requestId,
      sequence: 0,
    });
    for await (const result of providerStream(
      providerRequest(request, this.#options.route),
      this.#options.route,
      this.#options.retry,
      signal,
    )) {
      if (result.type === "failure") {
        yield failedChunk(request, this.#options.clock, state.sequence, result.failure);
        return;
      }
      const event = result.event;
      if (event.type === "provider-reference") continue;
      if (event.type === "completed") {
        if (state.usage === null) {
          yield failedChunk(request, this.#options.clock, state.sequence, {
            code: "inference-failed",
            message: "The inference request failed.",
            retryable: false,
          });
          return;
        }
        yield ModelGatewayStreamChunkSchema.parse({
          emittedAt: this.#options.clock.now(),
          event: "completed",
          finishReason: event.finishReason,
          modelAlias: request.modelAlias,
          protocolVersion: request.protocolVersion,
          requestId: request.requestId,
          sequence: state.sequence,
          usage: state.usage,
        });
        return;
      }
      for (const piece of splitEvent(event)) {
        const translated = eventChunk(request, this.#options.clock, state.sequence, piece, state);
        state = translated.state;
        if (translated.chunk !== null) yield translated.chunk;
      }
    }
    yield failedChunk(request, this.#options.clock, state.sequence, {
      code: "inference-failed",
      message: "The inference request failed.",
      retryable: false,
    });
  }
}
