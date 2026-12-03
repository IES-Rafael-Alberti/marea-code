import type { InferenceOrigin } from "@marea/plugin-api";
import { expect, it, vi } from "vitest";

import {
  collect,
  httpResponse,
  REQUEST,
  sse,
  TestCancellation,
  TestHttp,
} from "./openrouter.fixture.js";
import { parseOpenRouterData } from "./openrouter-http.boundary.js";
import { createOpenRouterProviderWith } from "./provider.js";

const chunk = (metadata: object, finish: string | null = null) =>
  JSON.stringify({
    ...metadata,
    choices: [{ index: 0, delta: { content: "Hi" }, finish_reason: finish }],
  });

function answer(...chunks: readonly string[]) {
  const onOrigin = vi.fn<(origin: InferenceOrigin) => void>();
  const provider = createOpenRouterProviderWith(
    { apiKey: "server-secret", endpoint: "https://openrouter.example/api" },
    new TestHttp(httpResponse(sse(...chunks))),
  );
  return {
    events: collect(provider.stream({ ...REQUEST, onOrigin }, new TestCancellation())),
    onOrigin,
  };
}

it("tells once who is answering, from the first chunk that names it", async () => {
  const named = { provider: "Provider One", model: "vendor/model-1017" };
  const { events, onOrigin } = answer(
    chunk({}),
    chunk(named),
    chunk({ ...named, provider: "Provider Two" }, "stop"),
  );
  await events;
  expect(onOrigin.mock.calls).toEqual([[named]]);
});

it("names who is answering even when the answer then fails", async () => {
  const { events, onOrigin } = answer(
    JSON.stringify({ provider: "Provider One", choices: [], error: { code: 502 } }),
  );
  await expect(events).rejects.toMatchObject({ code: "unavailable" });
  expect(onOrigin.mock.calls).toEqual([[{ provider: "Provider One", model: undefined }]]);
});

it("never rejects an answer because of unusual metadata", async () => {
  const { events, onOrigin } = answer(
    chunk({ provider: 7, model: { id: "x" } }),
    chunk({ provider: "  ", model: null }, "stop"),
  );
  await expect(events).resolves.toContainEqual({ type: "completed", finishReason: "stop" });
  expect(onOrigin).not.toHaveBeenCalled();
});

it("bounds and trims the names it reads", () => {
  const origin = (metadata: object) => parseOpenRouterData(chunk(metadata)).origin;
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
  expect(parseOpenRouterData(chunk({}))).not.toHaveProperty("origin");
});
