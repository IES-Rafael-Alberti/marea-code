import { sse } from "@marea/openai-compatible-inference/testing";
import { describe, expect, it } from "vitest";

import { openRouterChunkMetadata } from "./chunk-metadata.boundary.js";
import { answerFromOpenRouter, openRouterChunk } from "./openrouter.fixture.js";

const generation = (id: string) => ({ type: "provider-reference", provider: "openrouter", id });

describe("OpenRouter generation ids", () => {
  it("are told from the X-Generation-Id header and from the id of each chunk", async () => {
    const events = await answerFromOpenRouter(
      sse(openRouterChunk({ id: "gen-header" }), openRouterChunk({ id: "gen-chunk" }, "stop")),
      { headers: { "X-Generation-Id": "gen-header" } },
    );
    expect(events.filter((event) => event.type === "provider-reference")).toEqual([
      generation("gen-header"),
      generation("gen-chunk"),
    ]);
  });

  it("name a refusal by its header", async () => {
    await expect(
      answerFromOpenRouter('{"error":{"code":1}}', {
        headers: { "x-generation-id": "gen-refused" },
        status: 429,
      }),
    ).rejects.toMatchObject({
      code: "rate-limited",
      reference: { provider: "openrouter", id: "gen-refused" },
    });
  });

  it("are read from a chunk trimmed and bounded", () => {
    expect(openRouterChunkMetadata({ id: " gen-1 " }).reference).toBe("gen-1");
    expect(openRouterChunkMetadata({ id: "g".repeat(128) }).reference).toBe("g".repeat(128));
    expect(openRouterChunkMetadata({ id: "g".repeat(129) })).not.toHaveProperty("reference");
    expect(openRouterChunkMetadata({ id: 7 })).not.toHaveProperty("reference");
    expect(openRouterChunkMetadata({})).toEqual({});
  });
});

it("reports a context-length refusal as context-exceeded, so compaction can fix it", async () => {
  const refusal = { code: 400, metadata: { error_type: "context_length_exceeded" } };
  await expect(
    answerFromOpenRouter(JSON.stringify({ error: refusal }), { status: 400 }),
  ).rejects.toMatchObject({ code: "context-exceeded", retryable: false });
});
