import { expect, it, vi } from "vitest";

import { lastGoodModels } from "./last-good-models.js";

const model = (contextWindowTokens: number) => [
  { id: "m", name: "M", pricing: null, contextWindowTokens },
];

it("awaits only the first load and shares it between concurrent lookups", async () => {
  const catalogs = lastGoodModels(() => 0);
  let finish: (list: ReturnType<typeof model>) => void = () => undefined;
  const load = vi.fn(
    () =>
      new Promise<ReturnType<typeof model>>((resolve) => {
        finish = resolve;
      }),
  );
  const first = catalogs("connection", load);
  const second = catalogs("connection", load);
  finish(model(32_000));
  expect(await first).toEqual(model(32_000));
  expect(await second).toEqual(model(32_000));
  expect(load).toHaveBeenCalledOnce();
});

it("keeps the last good list, unawaited, while a refresh runs or fails", async () => {
  let now = 0;
  const catalogs = lastGoodModels(() => now);
  await catalogs("connection", () => Promise.resolve(model(32_000)));
  now = 299_999;
  const fresh = vi.fn(() => Promise.resolve(model(1)));
  expect(await catalogs("connection", fresh)).toEqual(model(32_000));
  expect(fresh).not.toHaveBeenCalled();
  now = 300_000;
  const failing = vi.fn(() => Promise.reject(new Error("offline")));
  expect(await catalogs("connection", failing)).toEqual(model(32_000));
  expect(await catalogs("connection", failing)).toEqual(model(32_000));
  expect(failing).toHaveBeenCalledOnce();
  // A failed refresh waits a minute before the next one.
  now = 359_999;
  const later = vi.fn(() => Promise.resolve(model(64_000)));
  await catalogs("connection", later);
  expect(later).not.toHaveBeenCalled();
  now = 360_000;
  expect(await catalogs("connection", later)).toEqual(model(32_000));
  await Promise.resolve();
  expect(await catalogs("connection", later)).toEqual(model(64_000));
  expect(later).toHaveBeenCalledOnce();
});

it("answers undefined until any list loads, and keeps connections apart", async () => {
  const catalogs = lastGoodModels(() => 0);
  expect(await catalogs("a", () => Promise.reject(new Error("offline")))).toBeUndefined();
  expect(await catalogs("b", () => Promise.resolve(model(8_000)))).toEqual(model(8_000));
  expect(await catalogs("a", () => Promise.resolve(model(1)))).toBeUndefined();
});

it("defaults to the system clock", async () => {
  const catalogs = lastGoodModels();
  expect(await catalogs("a", () => Promise.resolve(model(8_000)))).toEqual(model(8_000));
});
