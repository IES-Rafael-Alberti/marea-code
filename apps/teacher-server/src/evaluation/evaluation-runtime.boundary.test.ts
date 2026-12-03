import { afterEach, describe, expect, it, vi } from "vitest";

import { EvaluationRuntime } from "./evaluation-runtime.boundary.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("hosted evaluation scheduling", () => {
  it.each([1, 2_147_483_647])("accepts timer boundary %s", async (intervalMs) => {
    vi.useFakeTimers();
    const worker = {
      discoverClosedRuns: vi.fn(() => 0),
      runNext: vi.fn().mockResolvedValue(false),
    };
    const runtime = new EvaluationRuntime({ worker, intervalMs, onError: vi.fn() });
    runtime.start();
    await vi.advanceTimersByTimeAsync(intervalMs);
    expect(worker.runNext).toHaveBeenCalledTimes(4);
    await runtime.stop();
    runtime.start();
    await vi.advanceTimersByTimeAsync(intervalMs);
    expect(worker.runNext).toHaveBeenCalledTimes(8);
    await runtime.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("fills four slots outside requests, starts once and waits for every slot before stopping", async () => {
    vi.useFakeTimers();
    const finishes: (() => void)[] = [];
    const signals: AbortSignal[] = [];
    const worker = {
      discoverClosedRuns: vi.fn(() => 1),
      runNext: vi.fn((input: AbortSignal) => {
        signals.push(input);
        return new Promise<boolean>((resolve) => {
          finishes.push(() => {
            resolve(false);
          });
        });
      }),
    };
    const runtime = new EvaluationRuntime({ worker, intervalMs: 10, onError: vi.fn() });
    runtime.start();
    runtime.start();
    expect(worker.runNext).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    expect(worker.discoverClosedRuns).toHaveBeenCalledTimes(1);
    expect(worker.runNext).toHaveBeenCalledTimes(4);
    // Busy slots are never doubled, while discovery keeps running every tick.
    await vi.advanceTimersByTimeAsync(100);
    expect(worker.runNext).toHaveBeenCalledTimes(4);
    expect(worker.discoverClosedRuns).toHaveBeenCalledTimes(11);
    let stopped = false;
    const stopping = runtime.stop().then(() => {
      stopped = true;
    });
    expect(signals.every((signal) => signal.aborted)).toBe(true);
    for (const finish of finishes.slice(0, 3)) finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    finishes[3]?.();
    await stopping;
    await vi.advanceTimersByTimeAsync(100);
    expect(worker.runNext).toHaveBeenCalledTimes(4);
    await runtime.stop();
    runtime.start();
    await Promise.all([runtime.stop(), runtime.stop()]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps closing abandoned runs and evaluating in the other slots while one evaluation never ends", async () => {
    vi.useFakeTimers();
    const beforeTick = vi.fn();
    let release = (): void => undefined;
    const hung = new Promise<boolean>((resolve) => {
      release = () => {
        resolve(false);
      };
    });
    const worker = {
      discoverClosedRuns: vi.fn(() => 0),
      runNext: vi.fn().mockReturnValueOnce(hung).mockResolvedValue(false),
    };
    const runtime = new EvaluationRuntime({
      worker,
      beforeTick,
      intervalMs: 60_000,
      onError: vi.fn(),
    });
    runtime.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(beforeTick).toHaveBeenCalledTimes(1);
    expect(worker.runNext).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(beforeTick).toHaveBeenCalledTimes(11);
    expect(worker.discoverClosedRuns).toHaveBeenCalledTimes(11);
    // The hung slot stays occupied; the three others are refilled on every tick.
    expect(worker.runNext).toHaveBeenCalledTimes(4 + 10 * 3);
    release();
    await runtime.stop();
  });

  it("starts the next evaluation as soon as one ends, never more than four at once", async () => {
    vi.useFakeTimers();
    let queued = 10;
    let active = 0;
    let most = 0;
    const worker = {
      discoverClosedRuns: vi.fn(() => 0),
      runNext: vi.fn(async () => {
        if (queued === 0) return false;
        queued -= 1;
        active += 1;
        most = Math.max(most, active);
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        active -= 1;
        return true;
      }),
    };
    const runtime = new EvaluationRuntime({ worker, intervalMs: 60_000, onError: vi.fn() });
    runtime.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([queued, active]).toEqual([6, 4]);
    // Ten evaluations of one second end in three seconds, long before the next tick.
    await vi.advanceTimersByTimeAsync(3_000);
    expect([queued, active, most]).toEqual([0, 0, 4]);
    expect(worker.discoverClosedRuns).toHaveBeenCalledOnce();
    // The emptied slots are free again for the following tick.
    queued = 1;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queued).toBe(0);
    await runtime.stop();
  });

  it("reports safe failures of a slot and refills it on the next tick", async () => {
    vi.useFakeTimers();
    const worker = {
      discoverClosedRuns: vi.fn(() => 0),
      runNext: vi
        .fn()
        .mockRejectedValueOnce(new Error("private provider data"))
        .mockResolvedValue(false),
    };
    const onError = vi.fn();
    const runtime = new EvaluationRuntime({ worker, intervalMs: 10, onError });
    runtime.start();
    await vi.advanceTimersByTimeAsync(20);
    expect(worker.runNext).toHaveBeenCalledTimes(8);
    expect(onError.mock.calls).toEqual([[]]);
    await runtime.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("runs housekeeping before discovery and evaluation in every tick", async () => {
    vi.useFakeTimers();
    const order: string[] = [];
    const worker = {
      discoverClosedRuns: vi.fn(() => {
        order.push("discover");
        return 0;
      }),
      runNext: vi.fn(() => {
        order.push("slot");
        return Promise.resolve(false);
      }),
    };
    const runtime = new EvaluationRuntime({
      worker,
      beforeTick: () => {
        order.push("housekeeping");
      },
      intervalMs: 10,
      onError: vi.fn(),
    });
    runtime.start();
    await vi.advanceTimersByTimeAsync(20);
    await runtime.stop();
    const tick = ["housekeeping", "discover", "slot", "slot", "slot", "slot"];
    expect(order).toEqual([...tick, ...tick]);
  });

  it("reports failed housekeeping and discovery and still evaluates queued work", async () => {
    vi.useFakeTimers();
    const worker = {
      discoverClosedRuns: vi.fn(() => {
        throw new Error("private discovery detail");
      }),
      runNext: vi.fn().mockResolvedValue(false),
    };
    const onError = vi.fn();
    const runtime = new EvaluationRuntime({
      worker,
      beforeTick: () => {
        throw new Error("private database detail");
      },
      intervalMs: 10,
      onError,
    });
    runtime.start();
    await vi.advanceTimersByTimeAsync(10);
    await runtime.stop();
    expect(onError.mock.calls).toEqual([[], []]);
    expect(worker.discoverClosedRuns).toHaveBeenCalledOnce();
    expect(worker.runNext).toHaveBeenCalledTimes(4);
  });

  it.each([0, -1, 1.5, 2_147_483_648, Number.MAX_SAFE_INTEGER + 1])(
    "rejects invalid interval %s",
    (intervalMs) => {
      expect(
        () =>
          new EvaluationRuntime({
            worker: { discoverClosedRuns: () => 0, runNext: () => Promise.resolve(false) },
            intervalMs,
            onError: () => undefined,
          }),
      ).toThrow(
        new TypeError("The evaluation worker interval must be an integer from 1 to 2147483647."),
      );
    },
  );
});
