import { expect, it, vi } from "vitest";

import { errorTypeOf } from "./error-body.boundary.js";

const body = (text: string) => new Response(text).body;
const envelope = (error: object) => body(JSON.stringify({ error }));

it("reads the typed reason of a router or OpenAI refusal", async () => {
  await expect(
    errorTypeOf(
      envelope({
        code: 400,
        message: "Too long",
        metadata: { error_type: "context_length_exceeded" },
      }),
    ),
  ).resolves.toBe("context_length_exceeded");
  await expect(errorTypeOf(envelope({ code: "context_length_exceeded" }))).resolves.toBe(
    "context_length_exceeded",
  );
  await expect(
    errorTypeOf(envelope({ code: "fallback", metadata: { error_type: "invalid_request" } })),
  ).resolves.toBe("invalid_request");
});

it.each([
  ["no body", null],
  ["a numeric code only", envelope({ code: 400, message: "Bad request" })],
  ["null metadata", envelope({ code: 400, metadata: null })],
  ["metadata without a type", envelope({ code: 400, metadata: {} })],
  ["an overlong code", envelope({ code: "x".repeat(65) })],
  ["an overlong type", envelope({ metadata: { error_type: "x".repeat(65) } })],
  ["no error envelope", body(JSON.stringify({ message: "context_length_exceeded" }))],
  ["text that is not JSON", body("context_length_exceeded")],
  ["a body above 16 KiB", envelope({ code: "context_length_exceeded", pad: "x".repeat(16_400) })],
])("finds no typed reason in %s", async (_case, value) => {
  await expect(errorTypeOf(value)).resolves.toBeNull();
});

it("reads a body of exactly 16 KiB", async () => {
  const prefix = JSON.stringify({ error: { code: "context_length_exceeded", pad: "" } });
  const text = JSON.stringify({
    error: { code: "context_length_exceeded", pad: "x".repeat(16_384 - prefix.length) },
  });
  expect(new TextEncoder().encode(text)).toHaveLength(16_384);
  await expect(errorTypeOf(body(text))).resolves.toBe("context_length_exceeded");
});

it("cancels an oversized body instead of reading it to the end", async () => {
  const cancel = vi.fn();
  let pulls = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls += 1;
      controller.enqueue(new Uint8Array(4_096));
    },
    cancel,
  });
  await expect(errorTypeOf(endless)).resolves.toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
  expect(pulls).toBeLessThan(10);
});

it("finds no typed reason when reading the body fails", async () => {
  const failing = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(new Error("connection reset"));
    },
  });
  await expect(errorTypeOf(failing)).resolves.toBeNull();
  const aborted = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"error":'));
      controller.error(new DOMException("The request was aborted.", "AbortError"));
    },
  });
  await expect(errorTypeOf(aborted)).resolves.toBeNull();
});
