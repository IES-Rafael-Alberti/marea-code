import * as z from "zod";

/** Enough for any OpenRouter error envelope; a larger body is not read further. */
const MAX_ERROR_BODY_BYTES = 16_384;
const errorTypeSchema = z.string().max(64);
const ErrorBodySchema = z.object({
  error: z.object({
    code: z.unknown().optional(),
    metadata: z.object({ error_type: errorTypeSchema.optional() }).loose().nullish(),
  }),
});

async function boundedText(body: ReadableStream<Uint8Array>): Promise<string | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      size += part.value.length;
      if (size > MAX_ERROR_BODY_BYTES) return null;
      chunks.push(part.value);
    }
    return new TextDecoder().decode(Buffer.concat(chunks));
  } finally {
    await reader.cancel();
  }
}

/**
 * The typed reason OpenRouter gives for a refused request (`error.metadata.error_type`, or an
 * upstream string `error.code` such as OpenAI's), or null when the body is absent, too large or
 * not an error envelope. Only this bounded token is kept; the message is never read.
 */
export async function errorTypeOf(body: ReadableStream<Uint8Array> | null): Promise<string | null> {
  if (body === null) return null;
  try {
    const text = await boundedText(body);
    if (text === null) return null;
    const parsed = ErrorBodySchema.safeParse(JSON.parse(text));
    if (!parsed.success) return null;
    const typed = parsed.data.error.metadata?.error_type;
    if (typed !== undefined) return typed;
    const code = errorTypeSchema.safeParse(parsed.data.error.code);
    return code.success ? code.data : null;
  } catch {
    return null;
  }
}
