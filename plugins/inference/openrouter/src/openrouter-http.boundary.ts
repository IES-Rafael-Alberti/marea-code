import * as z from "zod";

import { InferenceProviderError } from "@marea/plugin-api";

import { chunkShape, safeCode } from "./chunk-shape.boundary.js";
import type { OpenRouterChunk, OpenRouterHttpPort, OpenRouterHttpResponse } from "./contracts.js";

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

/** Informative metadata: an unexpected value is dropped, never a reason to reject the answer. */
const metadataText = (length: number) =>
  z.string().trim().min(1).max(length).optional().catch(undefined);

const chunkSchema = z
  .object({
    // The generation id of the response, the reference OpenRouter support and logs know it by.
    id: metadataText(128),
    provider: metadataText(128),
    model: metadataText(256),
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
    // OpenRouter reports a failure that happens after streaming began as a chunk with `error`.
    error: z.object({ code: z.unknown().optional() }).loose().optional(),
    usage: z
      .object({
        prompt_tokens: z.number().int().nonnegative(),
        completion_tokens: z.number().int().nonnegative(),
      })
      .nullable()
      .optional(),
  })
  .transform((chunk): OpenRouterChunk => {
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
      ...(chunk.provider === undefined && chunk.model === undefined
        ? {}
        : { origin: { provider: chunk.provider, model: chunk.model } }),
      ...(chunk.error === undefined ? {} : { errorCode: safeCode(chunk.error.code) }),
      ...(chunk.id === undefined ? {} : { reference: chunk.id }),
      usage:
        chunk.usage == null
          ? undefined
          : {
              inputTokens: chunk.usage.prompt_tokens,
              outputTokens: chunk.usage.completion_tokens,
            },
    };
  });

interface OpenRouterMessageBody {
  readonly content: string | null;
  readonly role: string;
  readonly tool_call_id?: string | undefined;
  readonly tool_calls?: readonly OpenRouterMessageToolCallBody[] | undefined;
}

interface OpenRouterMessageToolCallBody {
  readonly function: {
    readonly arguments: string;
    readonly name: string;
  };
  readonly id: string;
  readonly type: "function";
}

function createRequestBody(request: Parameters<OpenRouterHttpPort["send"]>[0]): string {
  const messages: readonly OpenRouterMessageBody[] = request.body.messages.map((message) => ({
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

export const openRouterHttp: OpenRouterHttpPort = Object.freeze({
  async send(request: Parameters<OpenRouterHttpPort["send"]>[0]): Promise<OpenRouterHttpResponse> {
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

export function parseOpenRouterChunk(input: unknown): OpenRouterChunk {
  return chunkSchema.parse(input);
}

export function parseOpenRouterData(text: string): OpenRouterChunk {
  try {
    return parseOpenRouterChunk(JSON.parse(text) as unknown);
  } catch {
    // A chunk with choices Marea cannot read may carry part of the answer: it is not skipped.
    throw new InferenceProviderError({
      code: "invalid-response",
      message: `The inference provider returned an invalid stream chunk (${chunkShape(text)}).`,
      retryable: false,
    });
  }
}
