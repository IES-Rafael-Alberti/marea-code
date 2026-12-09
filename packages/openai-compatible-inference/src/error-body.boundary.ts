import * as z from "zod";

import type { ChatCompletionsHttpResponse } from "./contracts.js";

/** Enough for any provider error envelope; a larger body is not read further. */
const MAX_ERROR_BODY_BYTES = 16_384;
const errorTypeSchema = z.string().max(64);
const ErrorBodySchema = z.object({
  error: z.object({
    code: z.unknown().optional(),
    metadata: z.object({ error_type: errorTypeSchema.optional() }).loose().nullish(),
  }),
});

/** The body as text; a body above the bound is cancelled unread and rejected. */
async function boundedText(body: ReadableStream<Uint8Array>): Promise<string> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > MAX_ERROR_BODY_BYTES) {
      await reader.cancel();
      throw new RangeError();
    }
    chunks.push(part.value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/**
 * The typed reason a provider gives for a refused request (a router's `error.metadata.error_type`,
 * such as OpenRouter's, or a string `error.code` such as OpenAI's), or null when the body is
 * absent, too large or not an error envelope. Only this bounded token is kept; the message is
 * never read.
 */
export async function errorTypeOf(body: ReadableStream<Uint8Array> | null): Promise<string | null> {
  // Stryker disable next-line ConditionalExpression: a missing body also fails to read below.
  if (body === null) return null;
  try {
    const { error } = ErrorBodySchema.parse(JSON.parse(await boundedText(body)));
    const typed = error.metadata?.error_type;
    if (typed !== undefined) return typed;
    const code = errorTypeSchema.safeParse(error.code);
    return code.success ? code.data : null;
  } catch {
    return null;
  }
}

/**
 * A refusal because the request does not fit the model's context window: HTTP 400 with the typed
 * reason `context_length_exceeded`, as OpenAI and OpenRouter report it. Unlike other refusals, a
 * smaller request (after compaction) can succeed.
 */
export async function contextLengthExceeded(
  response: ChatCompletionsHttpResponse,
): Promise<boolean> {
  return (
    response.status === 400 && (await errorTypeOf(response.body)) === "context_length_exceeded"
  );
}
