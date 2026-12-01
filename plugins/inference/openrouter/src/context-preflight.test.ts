import type { InferenceProviderRequest, ProviderModel } from "@marea/plugin-api";
import { describe, expect, it, vi } from "vitest";
import { createContextPreflight } from "./context-preflight.js";

const request = {
  messages: [{ role: "system" as const, content: "mandatory instructions" }],
  tools: [],
  requestId: "request:1",
  upstreamModel: "model",
};
const model = { id: "model", name: "Model", pricing: null, contextWindowTokens: 128_000 };
const signal = () => new AbortController().signal;

it("admits full material and reserves output even without a configured output cap", async () => {
  const preflight = createContextPreflight(() => Promise.resolve([model]));
  expect(await preflight(request, signal())).toEqual({
    ...request,
    maxOutputTokens: 8192,
    contextWindowTokens: 128_000,
  });
  expect(await preflight({ ...request, maxOutputTokens: 12 }, signal())).toEqual({
    ...request,
    maxOutputTokens: 12,
    contextWindowTokens: 128_000,
  });
});
it("blocks oversized prompts without changing their contents", async () => {
  const small = createContextPreflight(() =>
    Promise.resolve([{ ...model, contextWindowTokens: 10 }]),
  );
  await expect(small(request, signal())).rejects.toMatchObject({
    code: "context-exceeded",
    retryable: false,
    message:
      "The complete session exceeds the model context. Marea compacts the conversation and retries; if the class materials alone exceed it, ask your teacher to reduce them or select a model with a larger context.",
  });
  expect(request.messages[0]?.content).toBe("mandatory instructions");
});
it("refreshes cached capacity and retries failed catalog reads", async () => {
  let now = 1;
  const models = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([model]);
  const preflight = createContextPreflight(models, () => now);
  await expect(preflight(request, signal())).rejects.toMatchObject({
    code: "context-unavailable",
    retryable: true,
    message: "The model context capacity could not be verified. Retry before continuing.",
  });
  await preflight(request, signal());
  await preflight(request, signal());
  expect(models).toHaveBeenCalledTimes(2);
  now += 300_000;
  await preflight(request, signal());
  expect(models).toHaveBeenCalledTimes(3);
});
it("does not fetch after cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  const models = vi.fn();
  await expect(createContextPreflight(models)(request, controller.signal)).rejects.toThrow();
  expect(models).not.toHaveBeenCalled();
});

it("reserves no more than the provider output ceiling", async () => {
  const preflight = createContextPreflight(() =>
    Promise.resolve([{ ...model, maxOutputTokens: 1024 }]),
  );
  expect((await preflight(request, signal())).maxOutputTokens).toBe(1024);
});

it("selects the requested model and assumes the default window for one it cannot find", async () => {
  const other = { ...model, id: "different", contextWindowTokens: 1, maxOutputTokens: 10 };
  await expect(
    createContextPreflight(() => Promise.resolve([other, model]))(request, signal()),
  ).resolves.toMatchObject({ maxOutputTokens: 8192, contextWindowTokens: 128_000 });
  await expect(
    createContextPreflight(() => Promise.resolve([other]))(request, signal()),
  ).resolves.toMatchObject({ maxOutputTokens: 8192, contextWindowTokens: 256_000 });
  await expect(
    createContextPreflight(() => Promise.resolve([other]))(
      { ...request, maxOutputTokens: 32_768, preferModelMaxOutput: true },
      signal(),
    ),
  ).resolves.toMatchObject({ maxOutputTokens: 32_768 });
});

it("includes UTF-8 messages, tools, framing and output at the exact admission boundary", async () => {
  const turn = {
    ...request,
    messages: [{ role: "system" as const, content: "Explica 🧪 y á" }],
    tools: [
      {
        name: "read",
        description: "Read a resource",
        inputSchema: { type: "object" as const, properties: {} },
      },
    ],
    maxOutputTokens: 100,
  };
  const payloadBytes = Buffer.byteLength(
    JSON.stringify({ messages: turn.messages, tools: turn.tools }),
    "utf8",
  );
  const capacity = Math.ceil(payloadBytes / 3) + 4096 + 100;
  const preflight = (limit: number) =>
    createContextPreflight(() => Promise.resolve([{ ...model, contextWindowTokens: limit }]));
  await expect(preflight(capacity)(turn, signal())).resolves.toEqual({
    ...turn,
    contextWindowTokens: capacity,
  });
  await expect(preflight(capacity - 1)(turn, signal())).rejects.toMatchObject({
    code: "context-exceeded",
  });
});

it("shrinks output asked beyond the default to the room left, never below the default", async () => {
  const input =
    Math.ceil(Buffer.byteLength(JSON.stringify({ messages: request.messages, tools: [] })) / 3) +
    4096;
  const preflight = (capacity: number) =>
    createContextPreflight(() =>
      Promise.resolve([{ ...model, contextWindowTokens: capacity, maxOutputTokens: 943_718 }]),
    );
  const wide = { ...request, maxOutputTokens: 32_768 };
  await expect(preflight(input + 32_768)(wide, signal())).resolves.toMatchObject({
    maxOutputTokens: 32_768,
  });
  await expect(preflight(input + 20_000)(wide, signal())).resolves.toMatchObject({
    maxOutputTokens: 20_000,
  });
  await expect(preflight(input + 8192)(wide, signal())).resolves.toMatchObject({
    maxOutputTokens: 8192,
  });
  await expect(preflight(input + 8191)(wide, signal())).rejects.toMatchObject({
    code: "context-exceeded",
  });
});

it("honors cancellation while the model catalog is loading", async () => {
  const controller = new AbortController();
  const preflight = createContextPreflight(() => {
    controller.abort(new Error("catalog cancelled"));
    return Promise.resolve([model]);
  });
  await expect(preflight(request, controller.signal)).rejects.toThrow("catalog cancelled");
});

it("loads the first catalog regardless of the injected clock origin", async () => {
  const models = vi.fn().mockResolvedValue([model]);
  const preflight = createContextPreflight(models, () => -1);
  await expect(preflight(request, signal())).resolves.toMatchObject({ maxOutputTokens: 8192 });
  expect(models).toHaveBeenCalledTimes(1);
});

describe("requests for the model maximum output", () => {
  const prefer: InferenceProviderRequest = {
    ...request,
    maxOutputTokens: 32_768,
    preferModelMaxOutput: true,
  };
  const admit = (candidate: ProviderModel, asked = prefer) =>
    createContextPreflight(() => Promise.resolve([candidate]))(asked, signal());
  it("asks for the declared maximum, even above the fallback or the 8192 default", async () => {
    expect((await admit({ ...model, maxOutputTokens: 65_536 })).maxOutputTokens).toBe(65_536);
    expect((await admit({ ...model, maxOutputTokens: 4096 })).maxOutputTokens).toBe(4096);
  });
  it("uses the request's own value when the model declares no maximum", async () => {
    expect((await admit(model)).maxOutputTokens).toBe(32_768);
    expect((await admit(model, { ...request, preferModelMaxOutput: true })).maxOutputTokens).toBe(
      8192,
    );
  });
  it("clamps the maximum to what is left of a small context", async () => {
    const small = { ...model, contextWindowTokens: 20_000, maxOutputTokens: 65_536 };
    const admitted = await admit(small);
    const input = Math.ceil(
      new TextEncoder().encode(JSON.stringify({ messages: request.messages, tools: request.tools }))
        .byteLength / 3,
    );
    expect(admitted.maxOutputTokens).toBe(20_000 - input - 4096);
  });
  it("without the preference still caps the request by the model maximum", async () => {
    const capped = await admit(
      { ...model, maxOutputTokens: 65_536 },
      { ...prefer, preferModelMaxOutput: false },
    );
    expect(capped.maxOutputTokens).toBe(32_768);
  });
});

describe("realistic token estimate", () => {
  const page = "x".repeat(8_192);
  it("admits a 40-message session of file reads that one byte per token refused", async () => {
    const preflight = createContextPreflight(() => Promise.resolve([model]));
    const messages: InferenceProviderRequest["messages"] = [
      { role: "system", content: "s".repeat(30_000) },
      ...Array.from({ length: 13 }, (_, index) => [
        { role: "user" as const, content: "¿Qué hace este fichero?" },
        {
          role: "assistant" as const,
          content: "",
          toolCalls: [
            { callId: `c${String(index)}`, name: "read_file", arguments: { file_path: "a.js" } },
          ],
        },
        { role: "tool" as const, toolCallId: `c${String(index)}`, content: page },
      ]).flat(),
    ];
    await expect(preflight({ ...request, messages }, signal())).resolves.toMatchObject({
      contextWindowTokens: 128_000,
    });
  });
  it("admits three 60,000-character tool results on a 163,840-token model", async () => {
    const preflight = createContextPreflight(() =>
      Promise.resolve([{ ...model, contextWindowTokens: 163_840 }]),
    );
    const messages = [0, 1, 2].map((index) => ({
      role: "tool" as const,
      toolCallId: `c${String(index)}`,
      content: "y".repeat(60_000),
    }));
    await expect(preflight({ ...request, messages }, signal())).resolves.toBeDefined();
  });
  it("assumes a 256,000-token window for a listed model without a known window", async () => {
    const preflight = createContextPreflight(() =>
      Promise.resolve([{ id: "model", name: "Unknown", pricing: null }]),
    );
    await expect(preflight(request, signal())).resolves.toMatchObject({
      contextWindowTokens: 256_000,
    });
  });
});
