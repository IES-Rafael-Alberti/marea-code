import { expect, it, vi } from "vitest";

import { lastGoodModels } from "./last-good-models.js";

const model = (contextWindowTokens: number) => [
  { id: "m", name: "M", pricing: null, contextWindowTokens },
];

it("keeps one shared catalog per connection, loaded with an uncancelled signal", async () => {
  let now = 0;
  const catalogs = lastGoodModels(() => now);
  const first = vi.fn((signal: AbortSignal) => {
    expect(signal.aborted).toBe(false);
    return Promise.resolve(model(32_000));
  });
  const other = vi.fn(() => Promise.resolve(model(1)));
  expect(await catalogs("a", first)).toEqual(model(32_000));
  expect(await catalogs("a", other)).toEqual(model(32_000));
  expect(other).not.toHaveBeenCalled();
  expect(await catalogs("b", other)).toEqual(model(1));
  // The catalog's clock decides when the shared load refreshes.
  now = 300_000;
  await catalogs("a", other);
  expect(first).toHaveBeenCalledTimes(2);
});

it("defaults to the system clock", async () => {
  const catalogs = lastGoodModels();
  expect(await catalogs("a", () => Promise.resolve(model(8_000)))).toEqual(model(8_000));
});
