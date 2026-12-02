import type { EvaluationDraft } from "@marea/protocol";
import { describe, expect, it, vi } from "vitest";

import { EVALUATION_DRAFT, evaluationFixture, NOW } from "../../test-support/evaluation-fixture.js";
import type { EvaluationClaim } from "./contracts.js";
import { EVALUATION_CONCURRENCY, EvaluationWorker } from "./evaluation-worker.js";

/** A repository that hands each queued evaluation to exactly one caller, in order. */
function setup(
  queued: number,
  generate: (claim: EvaluationClaim, signal: AbortSignal) => Promise<EvaluationDraft>,
) {
  const fixture = evaluationFixture();
  fixture.queue();
  const template = fixture.repository.claim("worker:template", NOW);
  if (template === null) throw new Error("Expected a template claim");
  let next = 0;
  const claim = vi.spyOn(fixture.repository, "claim").mockImplementation((workerToken) =>
    next < queued
      ? ({
          ...template,
          evaluationId: `evaluation:${String(next++)}`,
          workerToken,
        } satisfies EvaluationClaim)
      : null,
  );
  const finish = vi.spyOn(fixture.repository, "finish").mockImplementation(() => {
    // Results are observed through the spy instead of being stored.
  });
  let id = 0;
  const worker = new EvaluationWorker({
    repository: fixture.repository,
    generator: { generate },
    clock: { now: () => NOW },
    ids: { createId: () => `event:${String(++id)}` },
  });
  return {
    claim,
    finish,
    worker,
    close: () => {
      fixture.database.close();
    },
  };
}

describe("evaluation worker slots", () => {
  it("claims each queued evaluation exactly once, in order, across independent slots", async () => {
    expect(EVALUATION_CONCURRENCY).toBe(4);
    const started: string[] = [];
    const releases: (() => void)[] = [];
    const test = setup(2, async (claim) => {
      started.push(claim.evaluationId);
      await new Promise<void>((resolve) => releases.push(resolve));
      return EVALUATION_DRAFT;
    });
    try {
      const signal = new AbortController().signal;
      const slots = [test.worker.runNext(signal), test.worker.runNext(signal)];
      expect(await test.worker.runNext(signal)).toBe(false);
      expect(started).toEqual(["evaluation:0", "evaluation:1"]);
      releases[1]?.();
      expect(await slots[1]).toBe(true);
      expect(test.finish.mock.calls.map(([claim]) => claim.evaluationId)).toEqual(["evaluation:1"]);
      releases[0]?.();
      expect(await slots[0]).toBe(true);
      expect(test.finish).toHaveBeenCalledTimes(2);
    } finally {
      test.close();
    }
  });

  it("claims nothing once stopped", async () => {
    const test = setup(3, () => Promise.resolve(EVALUATION_DRAFT));
    try {
      const controller = new AbortController();
      controller.abort();
      expect(await test.worker.runNext(controller.signal)).toBe(false);
      expect(test.claim).not.toHaveBeenCalled();
    } finally {
      test.close();
    }
  });

  it("records a stopped generation as interrupted without waiting for a provider that ignores it", async () => {
    let seen: AbortSignal | undefined;
    const test = setup(1, (_claim, signal) => {
      seen = signal;
      return new Promise<EvaluationDraft>(() => undefined);
    });
    try {
      const controller = new AbortController();
      const slot = test.worker.runNext(controller.signal);
      await vi.waitFor(() => {
        expect(seen).toBeDefined();
      });
      controller.abort();
      expect(seen?.aborted).toBe(true);
      expect(await slot).toBe(true);
      expect(test.finish.mock.calls.map(([claim, result]) => [claim.evaluationId, result])).toEqual(
        [["evaluation:0", "interrupted"]],
      );
    } finally {
      test.close();
    }
  });

  it("releases a cancelled slot at once and leaves the outcome the teacher recorded", async () => {
    const signals: AbortSignal[] = [];
    const resolvers: ((draft: EvaluationDraft) => void)[] = [];
    const test = setup(
      2,
      (_claim, signal) =>
        new Promise<EvaluationDraft>((resolve) => {
          signals.push(signal);
          resolvers.push(resolve);
        }),
    );
    try {
      const signal = new AbortController().signal;
      const cancelled = test.worker.runNext(signal);
      const other = test.worker.runNext(signal);
      await vi.waitFor(() => {
        expect(signals).toHaveLength(2);
      });
      test.worker.cancel("evaluation:unknown");
      test.worker.cancel("evaluation:0");
      expect(signals.map((item) => item.aborted)).toEqual([true, false]);
      expect(await cancelled).toBe(true);
      expect(test.finish).not.toHaveBeenCalled();
      // A late answer from the cancelled request changes nothing.
      resolvers[0]?.(EVALUATION_DRAFT);
      resolvers[1]?.(EVALUATION_DRAFT);
      expect(await other).toBe(true);
      expect(test.finish.mock.calls.map(([claim, result]) => [claim.evaluationId, result])).toEqual(
        [["evaluation:1", EVALUATION_DRAFT]],
      );
      // Cancelling after it finished is a no-op.
      test.worker.cancel("evaluation:1");
    } finally {
      test.close();
    }
  });

  it("records a generation that settles after a stop as interrupted", async () => {
    const controller = new AbortController();
    const test = setup(1, () => {
      controller.abort();
      return Promise.resolve(EVALUATION_DRAFT);
    });
    try {
      expect(await test.worker.runNext(controller.signal)).toBe(true);
      expect(test.finish.mock.calls[0]?.[1]).toBe("interrupted");
    } finally {
      test.close();
    }
  });

  it("reports a storage failure after the generation settles", async () => {
    const test = setup(1, () => Promise.resolve(EVALUATION_DRAFT));
    try {
      test.finish.mockImplementationOnce(() => {
        throw new Error("storage failed");
      });
      await expect(test.worker.runNext(new AbortController().signal)).rejects.toThrow(
        "storage failed",
      );
    } finally {
      test.close();
    }
  });
});
