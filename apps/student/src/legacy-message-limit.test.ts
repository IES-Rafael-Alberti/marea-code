import type { MareaModelGateway } from "@marea/deepagents-adapter";
import {
  LARGE_MESSAGES_CAPABILITY,
  ModelGatewayRequestSchema,
  type ModelGatewayRequest,
} from "@marea/protocol";
import { expect, it, vi } from "vitest";

import { legacyMessageLimit, reportingTo } from "./legacy-message-limit.js";

const request = (content: string): ModelGatewayRequest =>
  ModelGatewayRequestSchema.parse({
    kind: "model-gateway-request",
    protocolVersion: "0.1",
    requestId: "request:large",
    modelAlias: "marea",
    messages: [
      { role: "system", content: "Teach." },
      { role: "student", content },
    ],
    tools: [],
  });

function upstream() {
  const stream = vi.fn<MareaModelGateway["stream"]>(() => ({
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.resolve({ done: true, value: undefined }),
    }),
  }));
  return { stream };
}

it("sends messages of any size to servers announcing large messages", () => {
  const gateway = upstream();
  const limited = legacyMessageLimit(gateway);
  limited.reportCapabilities(["marea.runs.events", LARGE_MESSAGES_CAPABILITY]);
  const large = request("x".repeat(200_000));
  const signal = new AbortController().signal;
  limited.stream(large, signal);
  expect(gateway.stream).toHaveBeenCalledWith(large, signal);
});

it("keeps the old refusal, before sending, for a server without large messages", () => {
  const gateway = upstream();
  const limited = legacyMessageLimit(gateway);
  const signal = new AbortController().signal;
  limited.stream(request("x".repeat(65_536)), signal);
  expect(gateway.stream).toHaveBeenCalledOnce();
  expect(() => limited.stream(request("x".repeat(65_537)), signal)).toThrow(
    expect.objectContaining({
      name: "ModelStreamError",
      streamCode: "context-exceeded",
      streamRetryable: false,
      streamMessage:
        "The full prompt exceeds the message size this server accepts. Update the server or ask your teacher to reduce the materials.",
    }),
  );
  limited.reportCapabilities(["marea.runs.events"]);
  expect(() => limited.stream(request("x".repeat(65_537)), signal)).toThrow("failed stream");
  expect(gateway.stream).toHaveBeenCalledOnce();
});

it("delivers one capability report to every listener in order", () => {
  const seen: string[] = [];
  reportingTo(
    (all) => seen.push(`first ${all.join(",")}`),
    (all) => seen.push(`second ${all.join(",")}`),
  )(["marea.a.b"]);
  expect(seen).toEqual(["first marea.a.b", "second marea.a.b"]);
});
