import {
  InferenceProviderError,
  type InferenceOrigin,
  type InferenceProviderEvent,
  type InferenceProviderRequest,
} from "@marea/plugin-api";
import { MAX_MODEL_CALLS, SessionExportQuerySchema } from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setup } from "../../test-support/history-fixture.js";
import { teacher } from "../../test-support/teaching-integration.fixture.js";
import { USAGE_REQUEST as request } from "../../test-support/usage-fixture.js";
import { SqliteSessionExportRepository } from "../platform/persistence/sqlite-session-export.js";
import { SessionExportService } from "../session-export/service.boundary.js";
import { AnswerRecord } from "./answer-record.js";
import { BudgetedInferenceProvider } from "./budgeted-provider.boundary.js";
import { cancellation, collect, completed, fixture, usage } from "./budgeted-provider.fixture.js";

const opened: ReturnType<typeof setup>["database"][] = [];
afterEach(() => {
  for (const database of opened.splice(0)) database.close();
});

const ORIGIN = { model: "vendor/model-1017", provider: "Provider One" };

/** One metered call whose provider names `origin` and then sends `events`. */
function call(
  origin: InferenceOrigin | null,
  events: readonly (InferenceProviderEvent | Error)[],
  options: { readonly column: boolean } = { column: true },
) {
  const f = fixture();
  opened.push(f.database);
  if (options.column)
    f.database.execute("ALTER TABLE marea_usage_attempts ADD COLUMN response_json TEXT", []);
  const metered = new BudgetedInferenceProvider({
    ...f.options,
    provider: {
      async *stream(received: InferenceProviderRequest) {
        await Promise.resolve();
        if (origin !== null) received.onOrigin?.(origin);
        for (const event of events) {
          if (event instanceof Error) throw event;
          yield event;
        }
      },
    },
  });
  const repository = new SqliteSessionExportRepository(f.database);
  return {
    answers: () =>
      repository.modelCalls(teacher, "run:a").map(({ finishReason, servedBy, servedModel }) => ({
        finishReason,
        servedBy,
        servedModel,
      })),
    exported: () =>
      repository.read(
        teacher,
        SessionExportQuerySchema.parse({ identities: "names", runId: "run:a" }),
      )[0]?.usage[0],
    database: f.database,
    repository,
    result: collect(metered.stream(request, cancellation())),
  };
}

describe("who answered a model call", () => {
  it("keeps the provider, the exact model and an answer cut by its length limit", async () => {
    const test = call(ORIGIN, [usage, { type: "completed", finishReason: "length" }]);
    await expect(test.result).resolves.toHaveLength(2);
    const answer = {
      finishReason: "length",
      servedBy: "Provider One",
      servedModel: "vendor/model-1017",
    };
    expect(test.answers()).toEqual([answer]);
    expect(test.exported()).toMatchObject({ ...answer, inputTokens: 5, outputTokens: 6 });
  });

  it("names the provider of a call that failed", async () => {
    const failure = new InferenceProviderError({
      code: "unavailable",
      message: "Interrupted.",
      retryable: false,
    });
    const test = call(ORIGIN, [failure]);
    await expect(test.result).rejects.toBe(failure);
    expect(test.answers()).toEqual([
      { finishReason: null, servedBy: "Provider One", servedModel: "vendor/model-1017" },
    ]);
  });

  it("keeps why the answer ended when the provider does not say who answered", async () => {
    const test = call(null, [usage, completed]);
    await test.result;
    expect(test.answers()).toEqual([{ finishReason: "stop", servedBy: null, servedModel: null }]);
  });

  it("never fails or changes a call when the note cannot be stored", async () => {
    const test = call(ORIGIN, [usage, completed], { column: false });
    await expect(test.result).resolves.toHaveLength(2);
    expect(test.answers()).toEqual([{ finishReason: null, servedBy: null, servedModel: null }]);
    expect(test.exported()).toMatchObject({ state: "settled", outputTokens: 6 });
  });

  it("stores nothing when nothing is known or the provider sends an unusable name", () => {
    const recordAnswer = vi.fn();
    const empty = new AnswerRecord();
    empty.save({ recordAnswer }, "attempt:1");
    const unusable = new AnswerRecord();
    unusable.from({ provider: "x".repeat(129) });
    unusable.save({ recordAnswer }, "attempt:1");
    expect(recordAnswer).not.toHaveBeenCalled();
  });
});

describe("model calls a teacher can see", () => {
  it("lists them newest first with their use and tokens", async () => {
    const test = call(ORIGIN, [usage, completed]);
    await test.result;
    expect(test.repository.modelCalls(teacher, "run:a")).toEqual([
      {
        finishReason: "stop",
        id: "attempt:1",
        inputTokens: 5,
        outputTokens: 6,
        purpose: "tutoring",
        servedBy: "Provider One",
        servedModel: "vendor/model-1017",
        startedAt: "2026-09-07T12:00:00.000Z",
      },
    ]);
  });

  it("separates evaluations from tutoring, newest first, for the session a teacher asks about", async () => {
    const test = call(ORIGIN, [usage, completed]);
    await test.result;
    const insert = (id: string, purpose: string, at: string) => {
      test.database.execute(
        `INSERT INTO marea_usage_attempts
          (id, run_id, purpose, request_id, attempt, state, input_tokens, output_tokens, cost_units, created_at)
          VALUES (?1, 'run:a', ?2, ?1, 1, 'unknown', 9, 9, 9, ?3)`,
        [id, purpose, at],
      );
    };
    test.database.execute(
      `INSERT INTO marea_usage_accounts (run_id, purpose, policy_json, created_at)
        SELECT run_id, 'evaluation', policy_json, created_at FROM marea_usage_accounts`,
      [],
    );
    insert("attempt:evaluation", "evaluation", "2026-09-07T12:00:01.000Z");
    insert("attempt:0", "tutoring", "2026-09-07T12:00:00.000Z");
    const service = new SessionExportService(test.repository);
    const ask = (body: object) =>
      service.modelCalls(teacher, new TextEncoder().encode(JSON.stringify(body)));
    expect(ask({ runId: "run:a" }).map(({ id, purpose }) => [id, purpose])).toEqual([
      ["attempt:evaluation", "evaluation"],
      ["attempt:1", "tutoring"],
      ["attempt:0", "tutoring"],
    ]);
    // Reserved room is not real usage: a call without a known outcome has unknown tokens.
    expect(ask({ runId: "run:a" })[0]).toMatchObject({ inputTokens: null, outputTokens: null });
    expect(() => ask({})).toThrow(expect.objectContaining({ status: 400 }) as Error);
    for (let index = 0; index < MAX_MODEL_CALLS; index++)
      insert(`attempt:later:${String(index)}`, "tutoring", "2026-09-07T12:00:02.000Z");
    const bounded = ask({ runId: "run:a" });
    expect(bounded).toHaveLength(MAX_MODEL_CALLS);
    expect(bounded.map(({ id }) => id)).not.toContain("attempt:evaluation");
  });

  it("does not reveal sessions outside the teacher's classes or to students", async () => {
    const { repository, result } = call(null, [usage, completed]);
    await result;
    const status = (value: number) => expect.objectContaining({ status: value }) as Error;
    expect(() => repository.modelCalls(teacher, "run:missing")).toThrow(status(404));
    expect(() => repository.modelCalls({ ...teacher, userId: "t2" }, "run:a")).toThrow(status(404));
    expect(() => repository.modelCalls({ ...teacher, role: "student" }, "run:a")).toThrow(
      status(403),
    );
  });
});
