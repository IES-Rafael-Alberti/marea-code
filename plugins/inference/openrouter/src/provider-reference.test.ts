import { InferenceProviderError, type InferenceProviderEvent } from "@marea/plugin-api";
import { describe, expect, it } from "vitest";

import type { OpenRouterHttpResponse } from "./contracts.js";
import { CallReferences, MAX_CALL_REFERENCES } from "./call-references.js";
import {
  collect,
  httpResponse,
  REQUEST,
  sse,
  TestCancellation,
  TestHttp,
} from "./openrouter.fixture.js";
import { parseOpenRouterChunk } from "./openrouter-http.boundary.js";
import { createOpenRouterProviderWith } from "./provider.js";

const text = (id: string | null, content: string, finish: string | null = null) =>
  JSON.stringify({
    ...(id === null ? {} : { id }),
    choices: [{ index: 0, delta: { content }, finish_reason: finish }],
  });

const named = (id: string): InferenceProviderEvent => ({
  type: "provider-reference",
  provider: "openrouter",
  id,
});

function stream(response: OpenRouterHttpResponse, cancellation = new TestCancellation()) {
  return collect(
    createOpenRouterProviderWith(
      { apiKey: "server-secret", endpoint: "https://openrouter.example/api" },
      new TestHttp(response),
    ).stream(REQUEST, cancellation),
  );
}

async function failure(response: OpenRouterHttpResponse, cancellation?: TestCancellation) {
  let error: InferenceProviderError | undefined;
  try {
    await stream(response, cancellation);
  } catch (caught) {
    if (caught instanceof InferenceProviderError) error = caught;
  }
  if (error === undefined) throw new Error("The answer did not fail as a provider error.");
  return error;
}

describe("OpenRouter generation ids", () => {
  it("names the call from its header and each new chunk id, once, before the answer", async () => {
    const events = await stream(
      httpResponse(
        sse(text("gen-header", "Hi"), text("gen-header", " there"), text("gen-other", "", "stop")),
        { headers: { "X-Generation-Id": "gen-header" } },
      ),
    );
    expect(events).toEqual([
      named("gen-header"),
      { type: "text-delta", text: "Hi" },
      { type: "text-delta", text: " there" },
      named("gen-other"),
      { type: "completed", finishReason: "stop" },
    ]);
  });

  it("drops identifiers that do not look like one", async () => {
    const events = await stream(
      httpResponse(sse(text("gen 1", "Hi"), text(`g${"x".repeat(127)}`, "", "stop")), {
        headers: { "X-Generation-Id": "bad/id" },
      }),
    );
    expect(events).toEqual([
      { type: "text-delta", text: "Hi" },
      named(`g${"x".repeat(127)}`),
      { type: "completed", finishReason: "stop" },
    ]);
  });

  it.each([
    [429, "rate-limited"],
    [400, "request-rejected"],
    [500, "unavailable"],
  ] as const)("names an HTTP %s refusal by its header", async (status, code) => {
    const error = await failure(
      httpResponse('{"error":{"code":1,"message":"private"}}', {
        status,
        headers: { "x-generation-id": "gen-refused" },
      }),
    );
    expect(error).toMatchObject({
      code,
      reference: { provider: "openrouter", id: "gen-refused" },
    });
  });

  it("leaves a refusal without a header unnamed", async () => {
    const error = await failure(httpResponse("{}", { status: 503 }));
    expect(error.reference).toBeUndefined();
  });

  it("names a mid-stream error by the id of the chunk that reported it", async () => {
    const error = await failure(
      httpResponse(
        sse(text("gen-1", "Hi"), JSON.stringify({ id: "cmpl-9", error: { code: 502 } })),
      ),
    );
    expect(error).toMatchObject({
      code: "unavailable",
      message: "The inference provider reported an error while streaming (502).",
      reference: { provider: "openrouter", id: "cmpl-9" },
    });
  });

  it("names an interrupted or cancelled answer by the last id it saw", async () => {
    const body = (cancellation?: TestCancellation) => {
      let sent = false;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (!sent) {
            sent = true;
            controller.enqueue(new TextEncoder().encode(`data: ${text("gen-7", "Hi")}\n\n`));
            return;
          }
          cancellation?.abort();
          controller.error(new Error("socket"));
        },
      });
    };
    const reference = { provider: "openrouter", id: "gen-7" };
    expect(
      await failure({ body: body(), headers: new Headers(), ok: true, status: 200 }),
    ).toMatchObject({ code: "unavailable", reference });
    const cancellation = new TestCancellation();
    expect(
      await failure(
        { body: body(cancellation), headers: new Headers(), ok: true, status: 200 },
        cancellation,
      ),
    ).toMatchObject({ code: "aborted", reference });
  });

  it("reads the generation id of a chunk, bounded", () => {
    expect(parseOpenRouterChunk({ id: " gen-1 " }).reference).toBe("gen-1");
    expect(parseOpenRouterChunk({ id: "g".repeat(128) }).reference).toBe("g".repeat(128));
    expect(parseOpenRouterChunk({ id: "g".repeat(129) })).not.toHaveProperty("reference");
    expect(parseOpenRouterChunk({ id: 7 })).not.toHaveProperty("reference");
    expect(parseOpenRouterChunk({})).not.toHaveProperty("reference");
  });

  it("names a failure by the latest id, even one it already told", () => {
    const references = new CallReferences();
    const error = new InferenceProviderError({
      code: "unavailable",
      message: "U.",
      retryable: true,
    });
    expect(references.name(error)).toBe(error);
    expect(references.observe("gen-1")).toEqual([named("gen-1")]);
    expect(references.observe("gen-2")).toEqual([named("gen-2")]);
    expect(references.name(error).reference).toEqual({ provider: "openrouter", id: "gen-2" });
    expect(references.observe("gen-1")).toEqual([]);
    expect(references.name(error).reference).toEqual({ provider: "openrouter", id: "gen-1" });
    expect(references.observe("bad id")).toEqual([]);
    expect(references.name(error).reference).toEqual({ provider: "openrouter", id: "gen-1" });
  });

  it("tells at most a bounded number of ids, however many a stream invents", () => {
    const references = new CallReferences();
    const told = Array.from({ length: MAX_CALL_REFERENCES + 5 }, (_, index) =>
      references.observe(`gen-${String(index)}`),
    ).flat();
    expect(MAX_CALL_REFERENCES).toBe(8);
    expect(told).toEqual(Array.from({ length: 8 }, (_, index) => named(`gen-${String(index)}`)));
    expect(references.observe("gen-0")).toEqual([]);
    const error = new InferenceProviderError({
      code: "unavailable",
      message: "U.",
      retryable: true,
    });
    expect(references.name(error).reference).toEqual({ provider: "openrouter", id: "gen-0" });
    references.observe("gen-99");
    expect(references.name(error).reference).toEqual({ provider: "openrouter", id: "gen-99" });
  });
});

describe("OpenRouter dispatch", () => {
  const configuration = { apiKey: "server-secret", endpoint: "https://openrouter.example/api" };

  it("tells the host once, right before sending the request", async () => {
    const order: string[] = [];
    const http = new TestHttp(httpResponse(sse(text(null, "Hi", "stop"))));
    const send = http.send.bind(http);
    http.send = (request) => {
      order.push("send");
      return send(request);
    };
    await collect(
      createOpenRouterProviderWith(configuration, http, (request) => {
        order.push("admitted");
        return Promise.resolve(request);
      }).stream(
        {
          ...REQUEST,
          onDispatch: () => {
            order.push("dispatched");
          },
        },
        new TestCancellation(),
      ),
    );
    expect(order).toEqual(["admitted", "dispatched", "send"]);
  });

  it("never tells it for a request its admission refused", async () => {
    const http = new TestHttp(httpResponse(sse()));
    let dispatched = 0;
    const refusal = new InferenceProviderError({
      code: "context-exceeded",
      message: "Too long.",
      retryable: false,
    });
    await expect(
      collect(
        createOpenRouterProviderWith(configuration, http, () => Promise.reject(refusal)).stream(
          { ...REQUEST, onDispatch: () => (dispatched += 1) },
          new TestCancellation(),
        ),
      ),
    ).rejects.toBe(refusal);
    expect(dispatched).toBe(0);
    expect(http.requests).toEqual([]);
  });
});
