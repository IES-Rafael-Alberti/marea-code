import type { InferenceOrigin } from "@marea/plugin-api";
import { expect, it, vi } from "vitest";

import {
  collect,
  httpResponse,
  REQUEST,
  sse,
  TestCancellation,
  TestHttp,
  createTestProvider,
} from "./openai-compatible.fixture.js";

const chunk = (metadata: object, finish: string | null = null) =>
  JSON.stringify({
    ...metadata,
    choices: [{ index: 0, delta: { content: "Hi" }, finish_reason: finish }],
  });

function answer(...chunks: readonly string[]) {
  const onOrigin = vi.fn<(origin: InferenceOrigin) => void>();
  const provider = createTestProvider(
    { apiKey: "server-secret", endpoint: "https://inference.example/v1/chat/completions" },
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
