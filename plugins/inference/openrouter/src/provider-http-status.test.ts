import { expect, it } from "vitest";

import {
  collect,
  httpResponse,
  REQUEST,
  TestCancellation,
  TestHttp,
} from "./openrouter.fixture.js";
import { createOpenRouterProviderWith } from "./provider.js";

const CONFIGURATION = Object.freeze({ apiKey: "k", endpoint: "https://openrouter.example/api" });

const failure = (
  status: number,
  headers: Readonly<Record<string, string>> = {},
  content = "private body",
) =>
  collect(
    createOpenRouterProviderWith(
      CONFIGURATION,
      new TestHttp(httpResponse(content, { headers, status })),
    ).stream(REQUEST, new TestCancellation()),
  );
const refusal = (errorType: string) =>
  JSON.stringify({
    error: { code: 400, message: "Refused.", metadata: { error_type: errorType } },
  });

// Before, every status but 401, 403, 429 and 5xx was "invalid-response": retried by the gateway
// and the student's terminal, and shown as an unreadable answer.
it.each([
  [402, "credit-exhausted", false, "The inference provider account has no credit left."],
  [400, "request-rejected", false, "The inference provider rejected the request."],
  [404, "model-unavailable", false, "The inference provider has no route for the selected model."],
  [408, "unavailable", true, "The inference provider timed out."],
] as const)("classifies HTTP %i by what it means", async (status, code, retryable, message) => {
  await expect(failure(status)).rejects.toMatchObject({ code, retryable, message });
});

it("honours the provider's delay on a timeout", async () => {
  await expect(failure(408, { "retry-after": "2" })).rejects.toMatchObject({
    retryAfterMs: 2_000,
  });
});

// OpenRouter reports a request that does not fit the model as HTTP 400: compaction can fix it.
it("reports a context-length refusal as context-exceeded, not as a rejected request", async () => {
  await expect(failure(400, {}, refusal("context_length_exceeded"))).rejects.toMatchObject({
    code: "context-exceeded",
    retryable: false,
    message: "The inference provider reported that the request exceeds the model context window.",
  });
  await expect(failure(400, {}, refusal("invalid_request"))).rejects.toMatchObject({
    code: "request-rejected",
  });
  await expect(failure(413, {}, refusal("context_length_exceeded"))).rejects.toMatchObject({
    code: "invalid-response",
  });
});
