/**
 * Marea's single token estimate, shared by the provider admission check, the student's session
 * compaction and the teacher's materials warning so they never disagree.
 *
 * Real tokenizers average about 4 UTF-8 bytes per token for English prose and 3.5 to 4 for
 * Spanish prose and source code. Three bytes per token stays conservative (it overestimates)
 * without the fourfold error of counting one byte as one token. Accented letters take two bytes,
 * so non-ASCII text is estimated even more conservatively.
 */
export const ESTIMATED_BYTES_PER_TOKEN = 3;

/** The context window assumed for a model whose provider does not report one. */
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 256_000;

/** Estimated tokens for text sent to a model. */
export function estimateTokens(text: string): number {
  return Math.ceil(new TextEncoder().encode(text).byteLength / ESTIMATED_BYTES_PER_TOKEN);
}

/**
 * Estimated tokens of a model request as providers admit it: its messages and tools serialized
 * as JSON, escaping, roles and separators included. Framing and output are reserved apart.
 */
export function estimateRequestTokens(request: {
  readonly messages: readonly object[];
  readonly tools: readonly object[];
}): number {
  return estimateTokens(JSON.stringify({ messages: request.messages, tools: request.tools }));
}
