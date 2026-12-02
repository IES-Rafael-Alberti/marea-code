import { describe, expect, it } from "vitest";

import {
  cancelRequest,
  evaluationFixture,
  evaluationRequest,
  EVALUATION_DRAFT,
  NOW,
  teacher,
} from "../../../test-support/evaluation-fixture.js";
import { student } from "../../../test-support/teaching-integration.fixture.js";

const LATER = "2026-09-09T00:00:00.000Z";

function cancel(test: ReturnType<typeof evaluationFixture>, evaluationId = "evaluation:1") {
  return test.repository.cancel({
    identity: teacher,
    request: cancelRequest(evaluationId),
    now: LATER,
  });
}

describe("teacher cancellation of an evaluation", () => {
  it("turns a running evaluation into a retryable interrupted failure the worker can no longer finish", () => {
    const test = evaluationFixture();
    try {
      test.queue();
      const claim = test.repository.claim("worker:hung", NOW);
      if (claim === null) throw new Error("Expected claimed work.");
      expect(cancel(test)).toMatchObject({
        evaluationId: "evaluation:1",
        state: "failed",
        failure: "interrupted",
        updatedAt: LATER,
      });
      expect(
        test.database.readOne("SELECT worker_token FROM marea_evaluations WHERE id = ?1", [
          "evaluation:1",
        ]),
      ).toEqual({ worker_token: null });
      expect(() => {
        test.repository.finish(claim, EVALUATION_DRAFT, NOW);
      }).toThrow(expect.objectContaining({ code: "request.conflict" }));
      // Repeating the cancellation is harmless and changes nothing.
      expect(cancel(test)).toMatchObject({ state: "failed", updatedAt: LATER });
      expect(
        test.repository.queue({
          identity: teacher,
          request: evaluationRequest("evaluation:1", "generate:2"),
          evaluationId: "evaluation:2",
          now: NOW,
        }),
      ).toMatchObject({ state: "queued", generation: 2 });
    } finally {
      test.database.close();
    }
  });

  it("also cancels a queued evaluation so it is never claimed", () => {
    const test = evaluationFixture();
    try {
      test.queue();
      expect(cancel(test)).toMatchObject({ state: "failed", failure: "interrupted" });
      expect(test.repository.claim("worker:late", NOW)).toBeNull();
    } finally {
      test.database.close();
    }
  });

  it("rejects cancelling an older generation while a newer one is queued", () => {
    const test = evaluationFixture();
    try {
      test.queue();
      cancel(test);
      test.repository.queue({
        identity: teacher,
        request: evaluationRequest("evaluation:1", "generate:2"),
        evaluationId: "evaluation:2",
        now: NOW,
      });
      expect(() => cancel(test)).toThrow(expect.objectContaining({ code: "request.conflict" }));
      expect(test.repository.latest(teacher, "run:b")).toMatchObject({
        evaluationId: "evaluation:2",
        state: "queued",
      });
    } finally {
      test.database.close();
    }
  });

  it("rejects stale, finished and unauthorized cancellations without changing the evaluation", () => {
    const test = evaluationFixture();
    try {
      expect(() => cancel(test)).toThrow(expect.objectContaining({ code: "request.conflict" }));
      test.queue();
      expect(() => cancel(test, "evaluation:other")).toThrow(
        expect.objectContaining({ code: "request.conflict" }),
      );
      for (const [identity, code] of [
        [student, "dashboard.forbidden"],
        [{ ...teacher, userId: "t2" }, "run.unavailable"],
      ] as const)
        expect(() =>
          test.repository.cancel({ identity, request: cancelRequest(), now: LATER }),
        ).toThrow(expect.objectContaining({ code }));
      const claim = test.repository.claim("worker:done", NOW);
      if (claim === null) throw new Error("Expected claimed work.");
      test.repository.finish(claim, EVALUATION_DRAFT, NOW);
      expect(() => cancel(test)).toThrow(expect.objectContaining({ code: "request.conflict" }));
      expect(test.repository.latest(teacher, "run:b")).toMatchObject({
        state: "draft",
        updatedAt: NOW,
      });
    } finally {
      test.database.close();
    }
  });
});
