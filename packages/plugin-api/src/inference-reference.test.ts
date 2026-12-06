import { describe, expect, it } from "vitest";

import { InferenceProviderError, inferenceProviderReference } from "./inference-provider.js";

describe("provider references", () => {
  it.each([
    ["openrouter", "gen-1733-AbC.def:ghi_9"],
    ["a", "g"],
    ["9", "0"],
    ["x-", "z-"],
    [`a${"b".repeat(63)}`, `g${"h".repeat(127)}`],
  ])("keeps the identifier %s/%s", (provider, id) => {
    const reference = inferenceProviderReference(provider, id);
    expect(reference).toEqual({ provider, id });
    expect(Object.isFrozen(reference)).toBe(true);
  });

  it.each([
    ["openrouter", undefined],
    ["openrouter", null],
    ["openrouter", ""],
    ["openrouter", "-gen"],
    ["openrouter", ".gen"],
    ["openrouter", "gen 1"],
    ["openrouter", "gen-1\n"],
    ["openrouter", " gen-1"],
    ["openrouter", "gen/1"],
    ["openrouter", `g${"h".repeat(128)}`],
    ["", "gen-1"],
    ["-openrouter", "gen-1"],
    ["OpenRouter", "gen-1"],
    ["open router", "gen-1"],
    ["open.router", "gen-1"],
    ["openrouter\n", "gen-1"],
    [" openrouter", "gen-1"],
    [`a${"b".repeat(64)}`, "gen-1"],
  ])("drops the unsafe pair %s/%s", (provider, id) => {
    expect(inferenceProviderReference(provider, id)).toBeUndefined();
  });

  it("keeps the reference a provider error carries, and none by default", () => {
    const reference = { provider: "openrouter", id: "gen-1" };
    expect(
      new InferenceProviderError({
        code: "unavailable",
        message: "Unavailable.",
        reference,
        retryable: true,
      }).reference,
    ).toBe(reference);
    expect(
      new InferenceProviderError({ code: "unavailable", message: "U.", retryable: true }).reference,
    ).toBeUndefined();
  });

  it("names a failure after the call once, keeping every other field", () => {
    const first = { provider: "openrouter", id: "gen-1" };
    const error = new InferenceProviderError({
      code: "rate-limited",
      connection: "lost",
      message: "Slow down.",
      retryAfterMs: 2_000,
      retryable: true,
    });
    expect(error.withReference(undefined)).toBe(error);
    const named = error.withReference(first);
    expect(named).toBeInstanceOf(InferenceProviderError);
    expect(named).not.toBe(error);
    expect(named).toMatchObject({
      code: "rate-limited",
      connection: "lost",
      message: "Slow down.",
      name: "InferenceProviderError",
      reference: first,
      retryAfterMs: 2_000,
      retryable: true,
    });
    expect(named.withReference({ provider: "openrouter", id: "gen-2" })).toBe(named);
  });
});
