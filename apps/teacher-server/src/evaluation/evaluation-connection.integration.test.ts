import { InferenceProviderError, type InferenceProviderEvent } from "@marea/plugin-api";
import { afterEach, describe, expect, it } from "vitest";

import { evaluationFixture, NOW, teacher } from "../../test-support/evaluation-fixture.js";
import { SYNTHETIC_ROUTE_BUDGET } from "../../test-support/usage-fixture.js";
import { SqliteUsageLedger } from "../platform/persistence/sqlite-usage-ledger.js";
import { EvaluationDraftGenerator } from "./draft-generator.boundary.js";
import { response } from "./draft-generator.fixture.js";
import { EvaluationWorker } from "./evaluation-worker.js";

const account = { runId: "run:b", purpose: "evaluation" as const };
const opened: ReturnType<typeof evaluationFixture>["database"][] = [];
afterEach(() => {
  for (const database of opened.splice(0)) database.close();
});

const failed = (connection?: "none" | "lost") =>
  new InferenceProviderError({
    code: "unavailable",
    ...(connection === undefined ? {} : { connection }),
    message: "The inference provider is unavailable.",
    retryable: true,
  });

/** One queued evaluation and a provider that answers each request with the next outcome. */
function setup(
  outcomes: (InferenceProviderError | readonly InferenceProviderEvent[])[],
  maxRequests?: number,
) {
  const test = evaluationFixture();
  opened.push(test.database);
  if (maxRequests !== undefined)
    test.database.execute(
      "UPDATE marea_run_snapshots SET provider_route_json = json_set(provider_route_json, '$.budget', json(?1))",
      [
        JSON.stringify({
          ...SYNTHETIC_ROUTE_BUDGET,
          evaluation: { ...SYNTHETIC_ROUTE_BUDGET.evaluation, maxRequests },
        }),
      ],
    );
  test.queue();
  const ledger = new SqliteUsageLedger(test.database);
  let id = 0;
  const clock = { now: () => NOW };
  /** A new worker each time, as after a restart. */
  const run = () =>
    new EvaluationWorker({
      repository: test.repository,
      clock,
      ids: { createId: () => `event:${String(++id)}` },
      generator: new EvaluationDraftGenerator({
        ledger,
        clock,
        createReservationId: () => `reservation:${String(++id)}`,
        providers: {
          resolve: () => ({
            async *stream() {
              await Promise.resolve();
              const outcome = outcomes.shift();
              if (outcome === undefined) throw new Error("Unexpected request.");
              if (outcome instanceof Error) throw outcome;
              yield* outcome;
            },
          }),
        },
      }),
    }).runNext(new AbortController().signal);
  return {
    attempts: () =>
      test.database.readAll(
        "SELECT CAST(attempt AS TEXT) AS attempt, state FROM marea_usage_attempts ORDER BY marea_usage_attempts.attempt",
      ),
    ledger,
    run,
    state: () => {
      const evaluation = test.repository.latest(teacher, "run:b");
      return evaluation?.state === "failed" ? evaluation.failure : evaluation?.state;
    },
  };
}

describe("evaluations without a connection", () => {
  it("waits as long as needed without spending budget or leaving usage behind", async () => {
    const test = setup([...Array.from({ length: 20 }, () => failed("none")), response()], 1);
    for (let tick = 0; tick < 20; tick++) {
      expect(await test.run()).toBe(false);
      expect(test.state()).toBe("queued");
    }
    expect(test.attempts()).toEqual([]);
    expect(await test.run()).toBe(true);
    expect(test.state()).toBe("draft");
    expect(test.attempts()).toEqual([{ attempt: "1", state: "settled" }]);
  });

  it("repeats a request whose connection broke once, and keeps both attempts", async () => {
    const test = setup([failed("lost"), response()]);
    expect(await test.run()).toBe(false);
    expect(test.state()).toBe("queued");
    expect(await test.run()).toBe(true);
    expect(test.state()).toBe("draft");
    expect(test.attempts()).toEqual([
      { attempt: "1", state: "unknown" },
      { attempt: "2", state: "settled" },
    ]);
    expect(test.ledger.lastAttempt(account, "evaluation:1")).toBe(2);
    expect(test.ledger.lastAttempt(account, "evaluation:other")).toBe(0);
    expect(test.ledger.lastAttempt({ ...account, purpose: "tutoring" }, "evaluation:1")).toBe(0);
  });

  it("fails when the connection breaks a second time, even after waiting in between", async () => {
    const test = setup([failed("lost"), failed("none"), failed("lost")]);
    for (const state of ["queued", "queued", "inference-failed"]) {
      expect(await test.run()).toBe(false);
      expect(test.state()).toBe(state);
    }
    expect(test.attempts()).toEqual([
      { attempt: "1", state: "unknown" },
      { attempt: "2", state: "unknown" },
    ]);
  });

  it("still fails at once when the provider was reached and refused", async () => {
    const test = setup([failed()]);
    expect(await test.run()).toBe(true);
    expect(test.state()).toBe("inference-failed");
  });

  it("forgets only attempts whose outcome is unknown", async () => {
    const test = setup([response()]);
    await test.run();
    test.ledger.discardUnsent("reservation:2");
    expect(test.attempts()).toEqual([{ attempt: "1", state: "settled" }]);
  });
});
