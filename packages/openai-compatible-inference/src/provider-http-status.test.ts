import { expect, it } from "vitest";

import { createOpenAiCompatibleProvider } from "./provider.js";
import {
  collect,
  httpResponse,
  REQUEST,
  TestCancellation,
  TestHttp,
  createTestProvider,
  TEST_DIALECT,
} from "./openai-compatible.fixture.js";

const CONFIGURATION = Object.freeze({
  apiKey: "k",
  endpoint: "https://inference.example/v1/chat/completions",
});

const failure = (
  status: number,
  headers: Readonly<Record<string, string>> = {},
  content = "private body",
) =>
  collect(
    createTestProvider(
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

// A request that does not fit the model is refused with HTTP 400: compaction can fix it.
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

it("asks the provider's dialect whether a refusal is about the context window", async () => {
  const responses: number[] = [];
  const provider = createOpenAiCompatibleProvider({
    configuration: CONFIGURATION,
    dialect: {
      ...TEST_DIALECT,
      contextExceeded: (response) => {
        responses.push(response.status);
        return Promise.resolve(response.status === 413);
      },
    },
    http: new TestHttp(httpResponse("too long", { status: 413 })),
  });
  await expect(collect(provider.stream(REQUEST, new TestCancellation()))).rejects.toMatchObject({
    code: "context-exceeded",
  });
  expect(responses).toEqual([413]);
});

it.each(["", "OpenRouter", "-router", "with space", "x".repeat(65)])(
  "refuses a dialect whose reference provider name %j could never name a call",
  (provider) => {
    expect(() =>
      createOpenAiCompatibleProvider({
        configuration: CONFIGURATION,
        dialect: { ...TEST_DIALECT, references: { ...TEST_DIALECT.references, provider } },
        http: new TestHttp(httpResponse("")),
      }),
    ).toThrow(
      new TypeError(
        `The dialect's reference provider name is invalid (${provider.replaceAll(" ", "").slice(0, 32) || "unknown"}): use lowercase letters, digits and hyphens.`,
      ),
    );
  },
);

it("accepts the longest reference provider name a reference can carry", () => {
  const references = { ...TEST_DIALECT.references, provider: `a${"-".repeat(63)}` };
  expect(() =>
    createOpenAiCompatibleProvider({
      configuration: CONFIGURATION,
      dialect: { ...TEST_DIALECT, references },
      http: new TestHttp(httpResponse("")),
    }),
  ).not.toThrow();
});
