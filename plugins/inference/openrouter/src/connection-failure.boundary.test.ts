import { describe, expect, it } from "vitest";

import { sendFailure } from "./connection-failure.boundary.js";
import {
  collect,
  httpResponse,
  REQUEST,
  TestCancellation,
  TestHttp,
} from "./openrouter.fixture.js";
import { createOpenRouterProviderWith } from "./provider.js";

const CONFIGURATION = { apiKey: "server-secret", endpoint: "https://openrouter.example/api" };
const coded = (code: string | number) => Object.assign(new Error("private detail"), { code });

describe("connection failures", () => {
  it.each([
    "ConnectionRefused",
    "ECONNREFUSED",
    "EAI_AGAIN",
    "EHOSTUNREACH",
    "ENETDOWN",
    "ENETUNREACH",
    "ENOTFOUND",
    "FailedToOpenSocket",
  ])("knows that nothing was sent after %s", (code) => {
    expect(sendFailure(coded(code))).toMatchObject({
      code: "unavailable",
      connection: "none",
      message: "The inference provider is unavailable.",
      retryable: true,
    });
  });

  it.each([
    coded("ECONNRESET"),
    coded("ETIMEDOUT"),
    coded(23),
    new Error("no code"),
    "ENOTFOUND",
    undefined,
  ])("assumes the provider may have received the request after %s", (error) => {
    expect(sendFailure(error).connection).toBe("lost");
  });

  it("reports how a request failed to be sent", async () => {
    const provider = createOpenRouterProviderWith(CONFIGURATION, {
      send: () => Promise.reject(coded("ENOTFOUND")),
    });
    await expect(collect(provider.stream(REQUEST, new TestCancellation()))).rejects.toMatchObject({
      connection: "none",
    });
  });

  it("reports an answer that stops arriving as a lost connection", async () => {
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(coded("ENOTFOUND"));
      },
    });
    const provider = createOpenRouterProviderWith(
      CONFIGURATION,
      new TestHttp(new Response(body, { status: 200 })),
    );
    await expect(collect(provider.stream(REQUEST, new TestCancellation()))).rejects.toMatchObject({
      code: "unavailable",
      connection: "lost",
      message: "The inference provider stream was interrupted.",
      retryable: true,
    });
  });

  it("does not blame the connection when the provider answers with an error", async () => {
    for (const status of [402, 429, 500]) {
      const provider = createOpenRouterProviderWith(
        CONFIGURATION,
        new TestHttp(httpResponse("", { status })),
      );
      await expect(collect(provider.stream(REQUEST, new TestCancellation()))).rejects.toMatchObject(
        { connection: undefined },
      );
    }
  });
});
