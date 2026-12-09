import { expect, it } from "vitest";

import { providerStream } from "../../apps/teacher-server/src/model-gateway/provider-stream.boundary.js";
import {
  httpResponse,
  REQUEST,
  TestHttp,
} from "../../packages/openai-compatible-inference/src/openai-compatible.fixture.js";
import { createOpenRouterProviderWith } from "../../plugins/inference/openrouter/src/provider.js";

const configuration = Object.freeze({ apiKey: "k", endpoint: "https://openrouter.example/api" });

async function gatewayOutcome(errorType: string) {
  const body = JSON.stringify({
    error: { code: 400, message: "Refused.", metadata: { error_type: errorType } },
  });
  const http = new TestHttp(httpResponse(body, { status: 400 }));
  const waits: number[] = [];
  const results = [];
  for await (const result of providerStream(
    REQUEST,
    { provider: createOpenRouterProviderWith(configuration, http), upstreamModel: "m" },
    { wait: (_error, _signal, attempt) => Promise.resolve(void waits.push(attempt)) },
    new AbortController().signal,
  ))
    results.push(result);
  return { results, waits, sent: http.requests.length };
}

// OpenRouter's context-length refusal reaches the client as context-exceeded, which compaction
// recovers from; any other HTTP 400 stays a final refusal. Neither is retried unchanged.
it("carries OpenRouter's structured context refusal through the gateway", async () => {
  await expect(gatewayOutcome("context_length_exceeded")).resolves.toEqual({
    results: [
      {
        type: "failure",
        failure: {
          code: "context-exceeded",
          message:
            "The inference provider reported that the request exceeds the model context window.",
          retryable: false,
        },
      },
    ],
    waits: [],
    sent: 1,
  });
  await expect(gatewayOutcome("invalid_request")).resolves.toMatchObject({
    results: [{ failure: { code: "request-rejected", retryable: false } }],
    waits: [],
    sent: 1,
  });
});
