import { expect, it, vi } from "vitest";

import { createModelCatalog } from "./model-catalog.js";

const list = (contextWindowTokens: number) => [
  { id: "m", name: "M", pricing: null, contextWindowTokens },
];
const live = () => new AbortController().signal;

it("loads once for concurrent callers and answers from the loaded list", async () => {
  const load = vi.fn().mockResolvedValue(list(64_000));
  const catalog = createModelCatalog(load, () => 0);
  expect(await Promise.all([catalog(live()), catalog(live())])).toEqual([
    list(64_000),
    list(64_000),
  ]);
  expect(load).toHaveBeenCalledOnce();
});

it("answers the last good list, without waiting, while a refresh runs or fails", async () => {
  let now = 0;
  const load = vi
    .fn()
    .mockResolvedValueOnce(list(32_000))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(list(48_000));
  const catalog = createModelCatalog(load, () => now);
  await catalog(live());
  now = 299_999;
  expect(await catalog(live())).toEqual(list(32_000));
  expect(load).toHaveBeenCalledOnce();
  now = 300_000;
  expect(await catalog(live())).toEqual(list(32_000));
  await Promise.resolve();
  // A failed refresh is retried only a minute later.
  now = 359_999;
  expect(await catalog(live())).toEqual(list(32_000));
  expect(load).toHaveBeenCalledTimes(2);
  now = 360_000;
  await catalog(live());
  await Promise.resolve();
  expect(await catalog(live())).toEqual(list(48_000));
  expect(load).toHaveBeenCalledTimes(3);
});

it("answers undefined while no list has ever loaded", async () => {
  const catalog = createModelCatalog(
    () => Promise.reject(new Error("offline")),
    () => 0,
  );
  expect(await catalog(live())).toBeUndefined();
});

it("never waits for a refresh once a list has loaded", async () => {
  let now = 0;
  const load = vi.fn(() =>
    now === 0 ? Promise.resolve(list(8_000)) : new Promise<never>(() => undefined),
  );
  const catalog = createModelCatalog(load, () => now);
  await catalog(live());
  now = 600_000;
  expect(await catalog(live())).toEqual(list(8_000));
  expect(await catalog(live())).toEqual(list(8_000));
  expect(load).toHaveBeenCalledTimes(2);
});

it("lets a caller stop waiting for the first load without cancelling it for others", async () => {
  let finish: (value: ReturnType<typeof list>) => void = () => undefined;
  const load = vi.fn(
    (shared: AbortSignal) =>
      new Promise<ReturnType<typeof list>>((resolve) => {
        expect(shared.aborted).toBe(false);
        finish = resolve;
      }),
  );
  const catalog = createModelCatalog(load, () => 0);
  const controller = new AbortController();
  const leaving = catalog(controller.signal);
  const staying = catalog(live());
  controller.abort(new Error("caller left"));
  await expect(leaving).rejects.toThrow("caller left");
  finish(list(16_000));
  expect(await staying).toEqual(list(16_000));
  expect(load.mock.calls[0]?.[0].aborted).toBe(false);
});

it("refuses an already cancelled caller and releases a caller's cancellation listener", async () => {
  const cancelled = new AbortController();
  cancelled.abort(new Error("gone"));
  const catalog = createModelCatalog(
    () => Promise.resolve(list(1)),
    () => 0,
  );
  await expect(catalog(cancelled.signal)).rejects.toThrow("gone");
  const caller = live();
  const added = vi.spyOn(caller, "addEventListener");
  const removed = vi.spyOn(caller, "removeEventListener");
  await catalog(caller);
  expect(removed).toHaveBeenCalledWith("abort", added.mock.calls[0]?.[1]);
});

it("stops waiting when starting the first load cancelled the caller", async () => {
  const controller = new AbortController();
  const catalog = createModelCatalog(
    () => {
      controller.abort(new Error("cancelled while starting"));
      return new Promise(() => undefined);
    },
    () => 0,
  );
  await expect(catalog(controller.signal)).rejects.toThrow("cancelled while starting");
});
