import { afterEach, describe, expect, it } from "vitest";

import {
  cancelRequest,
  EVALUATION_DRAFT,
  evaluationFixture,
  NOW,
  teacher,
} from "../../../test-support/evaluation-fixture.js";

const LATER = "2026-09-20T10:00:00.000Z";
const opened: ReturnType<typeof evaluationFixture>["database"][] = [];
afterEach(() => {
  for (const database of opened.splice(0)) database.close();
});

/** Three queued evaluations, oldest first by creation and not by identifier. */
function queue() {
  const test = evaluationFixture();
  opened.push(test.database);
  test.queue();
  for (const [index, id] of ["evaluation:c", "evaluation:b"].entries())
    test.database.execute(
      `INSERT INTO marea_evaluations (id, run_id, generation, action_owner, action_key,
        request_fingerprint, input_json, input_digest, state, created_at, updated_at)
        SELECT ?1, run_id, ?2, 'owner', ?1, request_fingerprint, input_json, input_digest,
          'queued', ?3, updated_at FROM marea_evaluations WHERE id = 'evaluation:1'`,
      [id, index + 2, `2026-09-1${String(index + 4)}T10:00:00.000Z`],
    );
  const claim = (token: string) => {
    const work = test.repository.claim(token, NOW);
    if (work === null) throw new Error("Expected queued work.");
    return work;
  };
  const order = () => {
    const ids = [claim("order:1"), claim("order:2"), claim("order:3")];
    expect(test.repository.claim("order:4", NOW)).toBeNull();
    return ids.map(({ evaluationId, resumed }) => [evaluationId, resumed]);
  };
  return { ...test, claim, order };
}

describe("evaluations that return to the queue", () => {
  it("keeps the original order and allows any number of waits", () => {
    const test = queue();
    for (let round = 0; round < 3; round++) {
      const [first, second] = [test.claim("worker:1"), test.claim("worker:2")];
      test.repository.requeue(second, "waiting", LATER);
      test.repository.requeue(first, "waiting", LATER);
    }
    expect(test.order()).toEqual([
      ["evaluation:1", false],
      ["evaluation:c", false],
      ["evaluation:b", false],
    ]);
  });

  it("remembers a cut through later waits, shows no failure meanwhile and forgets it on success", () => {
    const test = queue();
    test.repository.requeue(test.claim("worker:1"), "cut", LATER);
    const again = test.claim("worker:2");
    expect(again).toMatchObject({ evaluationId: "evaluation:1", resumed: true });
    test.repository.requeue(again, "waiting", LATER);
    const shown = test.database.readOne(
      "SELECT state, worker_token, updated_at, failure_code FROM marea_evaluations WHERE id = 'evaluation:1'",
    );
    expect(shown).toEqual({
      state: "queued",
      worker_token: null,
      updated_at: LATER,
      failure_code: "interrupted",
    });
    const last = test.claim("worker:3");
    expect(last).toMatchObject({ evaluationId: "evaluation:1", resumed: true });
    test.repository.finish(last, EVALUATION_DRAFT, LATER);
    expect(
      test.database.readOne(
        "SELECT state, failure_code FROM marea_evaluations WHERE id = 'evaluation:1'",
      ),
    ).toEqual({ state: "draft", failure_code: null });
  });

  it("resumes everything that was running after an abrupt end, in order, only once", () => {
    const test = queue();
    test.claim("worker:1");
    test.claim("worker:2");
    test.repository.recoverInterrupted(LATER);
    expect(test.order()).toEqual([
      ["evaluation:1", true],
      ["evaluation:c", true],
      ["evaluation:b", false],
    ]);
    test.repository.recoverInterrupted(LATER);
    expect(
      test.database.readAll("SELECT id, state FROM marea_evaluations ORDER BY created_at"),
    ).toEqual([
      { id: "evaluation:1", state: "failed" },
      { id: "evaluation:c", state: "failed" },
      { id: "evaluation:b", state: "queued" },
    ]);
  });

  it("never brings back what a teacher cancelled or another worker owns", () => {
    const test = evaluationFixture();
    opened.push(test.database);
    test.queue();
    const claim = test.repository.claim("worker:1", NOW);
    if (claim === null) throw new Error("Expected queued work.");
    test.repository.requeue({ ...claim, workerToken: "worker:other" }, "cut", LATER);
    expect(test.repository.latest(teacher, "run:b")).toMatchObject({ state: "running" });
    test.repository.cancel({ identity: teacher, request: cancelRequest(), now: NOW });
    test.repository.requeue(claim, "waiting", LATER);
    test.repository.recoverInterrupted(LATER);
    expect(test.repository.latest(teacher, "run:b")).toMatchObject({
      state: "failed",
      failure: "interrupted",
      updatedAt: NOW,
    });
    expect(test.repository.claim("worker:2", NOW)).toBeNull();
  });
});
