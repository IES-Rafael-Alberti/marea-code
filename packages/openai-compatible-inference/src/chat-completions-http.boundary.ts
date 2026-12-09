import * as z from "zod";

import { InferenceProviderError } from "@marea/plugin-api";

import { chunkShape, safeCode } from "./chunk-shape.boundary.js";
import type {
  ChatCompletionChunk,
  ChatCompletionsHttpPort,
  ChatCompletionsHttpRequest,
  ChatCompletionsHttpResponse,
  OpenAiCompatibleDialect,
} from "./contracts.js";

const toolCallSchema = z
  .object({
    index: z.number().int().nonnegative(),
    id: z.string().min(1).max(256).optional(),
    function: z
      .object({
        name: z.string().min(1).max(128).optional(),
        arguments: z.string().max(1_048_576).optional(),
      })
      .optional(),
  })
  .transform((call) => ({
    arguments: call.function?.arguments,
    id: call.id,
    index: call.index,
    name: call.function?.name,
  }));

const chunkSchema = z
  .object({
    choices: z
      .array(
        z.object({
          index: z.number().int().nonnegative(),
          delta: z
            .object({
              content: z.string().nullable().optional(),
              tool_calls: z.array(toolCallSchema).max(64).optional(),
            })
            .optional(),
          finish_reason: z.string().max(64).nullable().optional(),
        }),
      )
      .max(1)
      // Metadata and keep-alive chunks carry no choices; they say nothing about the answer.
      .optional(),
    // A failure that happens after streaming began arrives as a chunk with `error`.
    error: z.object({ code: z.unknown().optional() }).loose().optional(),
    usage: z
      .object({
        prompt_tokens: z.number().int().nonnegative(),
        completion_tokens: z.number().int().nonnegative(),
      })
      .nullable()
      .optional(),
  })
  .transform((chunk): ChatCompletionChunk => {
    const choice = chunk.choices?.[0];
    const delta = choice?.delta;
    return {
      delta:
        delta === undefined
          ? undefined
          : {
              content: delta.content,
              toolCalls: delta.tool_calls,
            },
      finishReason: choice?.finish_reason,
      ...(chunk.error === undefined ? {} : { errorCode: safeCode(chunk.error.code) }),
      usage:
        chunk.usage == null
          ? undefined
          : {
              inputTokens: chunk.usage.prompt_tokens,
              outputTokens: chunk.usage.completion_tokens,
            },
    };
  });

interface ChatCompletionMessageBody {
  readonly content: string | null;
  readonly role: string;
  readonly tool_call_id?: string | undefined;
  readonly tool_calls?: readonly ChatCompletionToolCallBody[] | undefined;
}

interface ChatCompletionToolCallBody {
  readonly function: {
    readonly arguments: string;
    readonly name: string;
  };
  readonly id: string;
  readonly type: "function";
}

function createRequestBody(request: ChatCompletionsHttpRequest): string {
  const messages: readonly ChatCompletionMessageBody[] = request.body.messages.map((message) => ({
    content: message.role === "assistant" && message.content.length === 0 ? null : message.content,
    role: message.role,
    tool_call_id: message.toolCallId,
    tool_calls: message.toolCalls?.map((call) => ({
      id: call.callId,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    })),
  }));
  const tools = request.body.tools.map((definition) => ({
    type: "function",
    function: {
      name: definition.name,
      description: definition.description,
      parameters: definition.inputSchema,
    },
  }));
  return JSON.stringify({
    max_tokens: z.number().int().positive().optional().parse(request.body.maxOutputTokens),
    messages,
    model: request.body.upstreamModel,
    stream: true,
    stream_options: { include_usage: true },
    ...(tools.length === 0 ? {} : { tool_choice: "auto", tools }),
  });
}

/** Sends a streaming chat completion with `fetch`, the key as a Bearer token. */
export const chatCompletionsHttp: ChatCompletionsHttpPort = Object.freeze({
  async send(request: ChatCompletionsHttpRequest): Promise<ChatCompletionsHttpResponse> {
    const response = await fetch(request.endpoint, {
      body: createRequestBody(request),
      headers: {
        Accept: "text/event-stream",
        Authorization: `Bearer ${request.apiKey}`,
        // Bun transparently re-sends a POST whose reused connection closes mid-response and
        // splices both bodies; a fresh connection surfaces the loss instead of a paid replay.
        Connection: "close",
        "Content-Type": "application/json",
      },
      method: "POST",
      redirect: "error",
      signal: request.signal,
    });
    return response;
  },
});

/** A chunk in the shared shape, with what the provider's dialect reads from it. */
export function parseChatCompletionChunk(
  input: unknown,
  metadata: OpenAiCompatibleDialect["chunkMetadata"],
): ChatCompletionChunk {
  const chunk = chunkSchema.parse(input);
  // The schema accepted the value, so it is a JSON object. Only the dialect's own fields are kept:
  // it can never replace what the shared schema read.
  const { origin, reference } = metadata(input as object);
  return {
    ...chunk,
    ...(origin === undefined ? {} : { origin }),
    ...(reference === undefined ? {} : { reference }),
  };
}

export function parseChatCompletionData(
  text: string,
  metadata: OpenAiCompatibleDialect["chunkMetadata"],
): ChatCompletionChunk {
  try {
    return parseChatCompletionChunk(JSON.parse(text) as unknown, metadata);
  } catch {
    // A chunk with choices Marea cannot read may carry part of the answer: it is not skipped.
    throw new InferenceProviderError({
      code: "invalid-response",
      message: `The inference provider returned an invalid stream chunk (${chunkShape(text)}).`,
      retryable: false,
    });
  }
}
