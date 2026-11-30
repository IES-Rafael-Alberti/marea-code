import { expect, it, vi } from "vitest";

import { createContextPreflight } from "./context-preflight.js";

const request = {
  messages: [{ role: "system" as const, content: "instructions" }],
  tools: [],
  requestId: "request:1",
  upstreamModel: "model",
};
const model = { id: "model", name: "Model", pricing: null, contextWindowTokens: 128_000 };
const signal = () => new AbortController().signal;
const outage = () => new Error("HTTP 502 from the model catalog");

it("keeps admitting turns with the last good catalog while the catalog is down", async () => {
  let now = 0;
  const models = vi.fn().mockResolvedValueOnce([model]).mockRejectedValue(outage());
  const preflight = createContextPreflight(models, () => now);
  await preflight(request, signal());
  now = 300_000;
  await expect(preflight(request, signal())).resolves.toMatchObject({
    contextWindowTokens: 128_000,
  });
  await expect(preflight(request, signal())).resolves.toMatchObject({
    contextWindowTokens: 128_000,
  });
  expect(models).toHaveBeenCalledTimes(2);
});

it("refreshes an expired catalog once for concurrent turns", async () => {
  let now = 0;
  const models = vi.fn().mockResolvedValue([model]);
  const preflight = createContextPreflight(models, () => now);
  await preflight(request, signal());
  now = 299_999;
  await preflight(request, signal());
  expect(models).toHaveBeenCalledTimes(1);
  now = 300_000;
  await Promise.all(Array.from({ length: 30 }, () => preflight(request, signal())));
  expect(models).toHaveBeenCalledTimes(2);
});

it("loads the first catalog once for concurrent turns and uses it", async () => {
  const models = vi.fn().mockResolvedValue([{ ...model, contextWindowTokens: 64_000 }]);
  const preflight = createContextPreflight(models, () => 0);
  const admitted = await Promise.all([preflight(request, signal()), preflight(request, signal())]);
  expect(admitted.map((value) => value.contextWindowTokens)).toEqual([64_000, 64_000]);
  expect(models).toHaveBeenCalledTimes(1);
});

it("uses a refreshed catalog once it has loaded", async () => {
  let now = 0;
  const models = vi
    .fn()
    .mockResolvedValueOnce([model])
    .mockResolvedValue([{ ...model, contextWindowTokens: 200_000 }]);
  const preflight = createContextPreflight(models, () => now);
  await preflight(request, signal());
  now = 300_000;
  await preflight(request, signal());
  await expect(preflight(request, signal())).resolves.toMatchObject({
    contextWindowTokens: 200_000,
  });
});

it("assumes a 256 000-token context while no catalog has ever loaded", async () => {
  let now = 0;
  const models = vi.fn().mockRejectedValueOnce(outage()).mockResolvedValue([model]);
  const preflight = createContextPreflight(models, () => now);
  await expect(preflight(request, signal())).resolves.toMatchObject({
    contextWindowTokens: 256_000,
    maxOutputTokens: 8192,
  });
  // A failed catalog is not asked again on every turn.
  now = 59_999;
  await preflight(request, signal());
  expect(models).toHaveBeenCalledTimes(1);
  now = 60_000;
  await expect(preflight(request, signal())).resolves.toMatchObject({
    contextWindowTokens: 128_000,
  });
  expect(models).toHaveBeenCalledTimes(2);
});

it("stops waiting for the first catalog when the turn is cancelled, without cancelling it", async () => {
  let finish: (value: readonly (typeof model)[]) => void = () => undefined;
  const models = vi.fn(
    (catalogSignal: AbortSignal) =>
      new Promise<readonly (typeof model)[]>((resolve) => {
        expect(catalogSignal.aborted).toBe(false);
        finish = resolve;
      }),
  );
  const preflight = createContextPreflight(models, () => 0);
  const controller = new AbortController();
  const cancelled = preflight(request, controller.signal);
  const waiting = preflight(request, signal());
  controller.abort(new Error("turn cancelled"));
  await expect(cancelled).rejects.toThrow("turn cancelled");
  finish([model]);
  await expect(waiting).resolves.toMatchObject({ contextWindowTokens: 128_000 });
  expect(models).toHaveBeenCalledTimes(1);
  expect(models.mock.calls[0]?.[0].aborted).toBe(false);
});
