import type { InferenceOrigin } from "@marea/plugin-api";
import { REQUEST, sse } from "@marea/openai-compatible-inference/testing";
import { expect, it, vi } from "vitest";

import { openRouterChunkMetadata } from "./chunk-metadata.boundary.js";
import { answerFromOpenRouter, openRouterChunk } from "./openrouter.fixture.js";

async function originsOf(...chunks: readonly string[]) {
  const onOrigin = vi.fn<(origin: InferenceOrigin) => void>();
  const events = await answerFromOpenRouter(sse(...chunks), {}, { ...REQUEST, onOrigin });
  return { events, origins: onOrigin.mock.calls.map(([origin]) => origin) };
}

it("tells who OpenRouter routed the call to, from its chunk fields", async () => {
  const { origins } = await originsOf(
    openRouterChunk({ provider: " Provider One ", model: "vendor/model-1017" }, "stop"),
  );
  expect(origins).toEqual([{ provider: "Provider One", model: "vendor/model-1017" }]);
});

it("never rejects an answer because of unusual metadata", async () => {
  const { events, origins } = await originsOf(
    openRouterChunk({ provider: 7, model: { id: "x" } }),
    openRouterChunk({ provider: "  ", model: null }, "stop"),
  );
  expect(events).toContainEqual({ type: "completed", finishReason: "stop" });
  expect(origins).toEqual([]);
});

it("bounds and trims the names it reads", () => {
  const origin = (metadata: object) => openRouterChunkMetadata(metadata).origin;
  const longest = { provider: "p".repeat(128), model: "m".repeat(256) };
  expect(origin(longest)).toEqual(longest);
  expect(origin({ provider: " Provider One ", model: "m".repeat(257) })).toEqual({
    provider: "Provider One",
    model: undefined,
  });
  expect(origin({ provider: "p".repeat(129), model: "vendor/model" })).toEqual({
    provider: undefined,
    model: "vendor/model",
  });
  expect(openRouterChunkMetadata({ id: "gen-1" })).not.toHaveProperty("origin");
});
