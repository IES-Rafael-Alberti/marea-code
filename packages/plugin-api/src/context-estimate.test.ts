import { expect, it } from "vitest";

import {
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  ESTIMATED_BYTES_PER_TOKEN,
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
