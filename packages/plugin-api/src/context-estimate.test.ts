import { expect, it } from "vitest";

import {
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  ESTIMATED_BYTES_PER_TOKEN,
  estimateRequestTokens,
  estimateTokens,
} from "./context-estimate.js";

it("estimates three UTF-8 bytes per token, rounding up", () => {
  expect(ESTIMATED_BYTES_PER_TOKEN).toBe(3);
  expect(estimateTokens("")).toBe(0);
  expect(estimateTokens("abc")).toBe(1);
  expect(estimateTokens("abcd")).toBe(2);
  // "á" is two bytes and "🧪" four: non-ASCII text is estimated more conservatively.
  expect(estimateTokens("á🧪")).toBe(2);
  expect(estimateTokens("x".repeat(60_000))).toBe(20_000);
});

it("assumes a 256,000-token window when the provider reports none", () => {
  expect(DEFAULT_CONTEXT_WINDOW_TOKENS).toBe(256_000);
});

it("estimates a request as its serialized messages and tools, escaping included", () => {
  const request = {
    messages: [{ role: "user", content: 'say "hi"\\\n' }],
    tools: [],
  };
  expect(estimateRequestTokens(request)).toBe(
    Math.ceil(new TextEncoder().encode(JSON.stringify(request)).byteLength / 3),
  );
  // Each quote takes two bytes once escaped.
  const framing = JSON.stringify({ messages: [{ content: "" }], tools: [] }).length;
  expect(estimateRequestTokens({ messages: [{ content: '"'.repeat(300) }], tools: [] })).toBe(
    Math.ceil((300 * 2 + framing) / 3),
  );
});
