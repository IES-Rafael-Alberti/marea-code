import type { ChunkMetadata } from "@marea/openai-compatible-inference";
import * as z from "zod";

/** Informative metadata: an unexpected value is dropped, never a reason to reject the answer. */
const metadataText = (length: number) =>
  z.string().trim().min(1).max(length).optional().catch(undefined);

const ChunkMetadataSchema = z.object({
  // The generation id of the response (`gen-…`), the reference OpenRouter support and logs know.
  id: metadataText(128),
  // The upstream company OpenRouter routed the call to, and the exact model it served.
  provider: metadataText(128),
  model: metadataText(256),
});

/** Who answered a chunk and its generation id, read from OpenRouter's own chunk fields. */
export function openRouterChunkMetadata(chunk: object): ChunkMetadata {
  const { id, provider, model } = ChunkMetadataSchema.parse(chunk);
  return {
    ...(provider === undefined && model === undefined ? {} : { origin: { provider, model } }),
    ...(id === undefined ? {} : { reference: id }),
  };
}
