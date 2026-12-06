import { createProviderCallMigrationCatalog } from "@marea/sqlite-storage/catalogs";
import type { SqliteParameter } from "@marea/sqlite-storage";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setup } from "../../../test-support/history-fixture.js";
import {
  MAX_PROVIDER_ATTEMPTS,
  SqliteProviderAttemptRepository,
} from "./sqlite-provider-attempts.js";

let database: ReturnType<typeof setup>["database"];
beforeEach(() => {
  database = setup().database;
  for (const migration of createProviderCallMigrationCatalog().slice(8))
    for (const sql of migration.statements) database.executeScript(sql);
  for (const table of ["marea_usage_accounts", "marea_educational_usage_accounts"])
    for (const runId of ["run:a", "run:b"])
      database.execute(
        `INSERT INTO ${table} VALUES (?1, 'tutoring', '{}', '2026-12-01T00:00:00.000Z')`,
        [runId],
      );
});
afterEach(() => {
  database.close();
});

const CALL = {
  providerId: "openrouter",
  model: "vendor/model",
  outcome: "completed",
  failure: null,
  references: [{ provider: "openrouter", id: "gen-1" }],
};
const ANSWER = { servedBy: "Vendor", servedModel: "vendor/model-1", finishReason: "stop" };

function attempt(
  values: {
    readonly id: string;
    readonly startedAt: string;
    readonly runId?: string;
    readonly requestId?: string;
    readonly attempt?: number;
    readonly state?: string;
    readonly call?: string | null;
    readonly answer?: string | null;
  },
  table = "marea_usage_attempts",
) {
  database.execute(
    `INSERT INTO ${table} (id, run_id, purpose, request_id, attempt, state, input_tokens,
      output_tokens, cost_units, created_at, settled_at, response_json, provider_call_json)
      VALUES (?1, ?2, 'tutoring', ?3, ?4, ?5, 4, 5, 9, ?6, ?7, ?8, ?9)`,
    [
      values.id,
      values.runId ?? "run:a",
      values.requestId ?? "request:1",
      values.attempt ?? 1,
      values.state ?? "settled",
      values.startedAt,
      values.state === "reserved" ? null : "2026-12-06T10:00:09.000Z",
      values.answer === undefined ? JSON.stringify(ANSWER) : values.answer,
      values.call === undefined ? JSON.stringify(CALL) : values.call,
    ],
  );
}

const ids = (result: ReturnType<SqliteProviderAttemptRepository["find"]>) =>
  result.attempts.map((found) => `${found.ledger}:${found.requestId}#${String(found.attempt)}`);

describe("provider attempts", () => {
  it("returns a whole attempt with its provider call and usage", () => {
    attempt({ id: "one", startedAt: "2026-12-06T10:00:00.000Z" });
    expect(new SqliteProviderAttemptRepository(database).find({})).toEqual({
      attempts: [
        {
          ledger: "sessions",
          runId: "run:a",
          purpose: "tutoring",
          requestId: "request:1",
          attempt: 1,
          state: "settled",
          startedAt: "2026-12-06T10:00:00.000Z",
          finishedAt: "2026-12-06T10:00:09.000Z",
          inputTokens: 4,
          outputTokens: 5,
          ...ANSWER,
          call: CALL,
        },
      ],
      truncated: false,
    });
  });

  it.each(["settled", "breached"])("reports the usage of a %s attempt", (state) => {
    attempt({ id: "one", startedAt: "2026-12-06T10:00:00.000Z", state });
    expect(new SqliteProviderAttemptRepository(database).find({}).attempts[0]).toMatchObject({
      inputTokens: 4,
      outputTokens: 5,
    });
  });

  it.each(["reserved", "unknown"])("knows no usage, answer or call for a %s attempt", (state) => {
    attempt({ id: "one", startedAt: "2026-12-06T10:00:00.000Z", state, call: null, answer: null });
    expect(new SqliteProviderAttemptRepository(database).find({}).attempts[0]).toMatchObject({
      finishedAt: state === "reserved" ? null : "2026-12-06T10:00:09.000Z",
      inputTokens: null,
      outputTokens: null,
      servedBy: null,
      servedModel: null,
      finishReason: null,
      call: null,
    });
  });

  it("keeps an attempt whose notes are damaged", () => {
    attempt({ id: "one", startedAt: "2026-12-06T10:00:00.000Z", call: "{", answer: '{"x":1}' });
    expect(new SqliteProviderAttemptRepository(database).find({}).attempts[0]).toMatchObject({
      requestId: "request:1",
      servedBy: null,
      call: null,
    });
  });

  it("finds attempts of both ledgers in a [from, to) interval, in start order", () => {
    attempt({ id: "before", requestId: "before", startedAt: "2026-12-05T23:59:59.999Z" });
    attempt({ id: "first", requestId: "first", startedAt: "2026-12-06T00:00:00.000Z" });
    attempt({ id: "late", requestId: "late", startedAt: "2026-12-06T12:00:00.000Z" });
    attempt(
      { id: "report", requestId: "report", startedAt: "2026-12-06T12:00:00.000Z" },
      "marea_educational_usage_attempts",
    );
    attempt({ id: "after", requestId: "after", startedAt: "2026-12-07T00:00:00.000Z" });
    const repository = new SqliteProviderAttemptRepository(database);
    expect(
      ids(repository.find({ from: "2026-12-06T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z" })),
    ).toEqual(["sessions:first#1", "sessions:late#1", "class-reports:report#1"]);
    expect(ids(repository.find({ from: "2026-12-06T01:00:00+01:00" }))).toEqual([
      "sessions:first#1",
      "sessions:late#1",
      "class-reports:report#1",
      "sessions:after#1",
    ]);
    expect(ids(repository.find({ to: "2026-12-06T00:00:00.000Z" }))).toEqual(["sessions:before#1"]);
  });

  it("finds the attempts of a run or of one model request", () => {
    attempt({ id: "a1", startedAt: "2026-12-06T10:00:00.000Z", attempt: 2 });
    attempt({ id: "a0", startedAt: "2026-12-06T10:00:00.000Z", attempt: 1 });
    attempt({ id: "a2", startedAt: "2026-12-06T10:00:01.000Z", requestId: "request:2" });
    attempt({ id: "b1", startedAt: "2026-12-06T09:00:00.000Z", runId: "run:b" });
    const repository = new SqliteProviderAttemptRepository(database);
    expect(ids(repository.find({ runId: "run:a" }))).toEqual([
      "sessions:request:1#1",
      "sessions:request:1#2",
      "sessions:request:2#1",
    ]);
    expect(
      repository.find({ requestId: "request:1" }).attempts.map((found) => found.runId),
    ).toEqual(["run:b", "run:a", "run:a"]);
    expect(ids(repository.find({ runId: "run:b", requestId: "request:1" }))).toEqual([
      "sessions:request:1#1",
    ]);
  });

  it("filters only on what was asked, so an interval reads the start index of each ledger", () => {
    const seen: [string, readonly SqliteParameter[]][] = [];
    const repository = new SqliteProviderAttemptRepository({
      readAll: (sql, values = []) => {
        seen.push([sql, values]);
        return database.readAll(sql, values);
      },
    });
    repository.find({ from: "2026-12-06T00:00:00.000Z", to: "2026-12-07T00:00:00.000Z" }, 5);
    repository.find({ runId: "run:a", requestId: "request:1" }, 5);
    repository.find({}, 5);
    expect(seen.map(([sql, values]) => [sql.match(/WHERE [^\n]*|LIMIT \?\d/gu), values])).toEqual([
      [
        [
          "WHERE created_at >= ?1 AND created_at < ?2",
          "WHERE created_at >= ?1 AND created_at < ?2",
          "LIMIT ?3",
        ],
        ["2026-12-06T00:00:00.000Z", "2026-12-07T00:00:00.000Z", 6],
      ],
      [
        [
          "WHERE run_id = ?1 AND request_id = ?2",
          "WHERE run_id = ?1 AND request_id = ?2",
          "LIMIT ?3",
        ],
        ["run:a", "request:1", 6],
      ],
      [["LIMIT ?1"], [6]],
    ]);
    const [interval, values] = seen[0] ?? ["", []];
    const plan = database
      .readAll(`EXPLAIN QUERY PLAN ${interval}`, values)
      .map((row) => String(row.detail));
    expect(plan).toContain(
      "SEARCH marea_usage_attempts USING INDEX marea_usage_attempts_started (created_at>? AND created_at<?)",
    );
    expect(plan).toContain(
      "SEARCH marea_educational_usage_attempts USING INDEX marea_educational_usage_attempts_started (created_at>? AND created_at<?)",
    );
  });

  it("says when more attempts matched than the bound", () => {
    attempt({ id: "one", startedAt: "2026-12-06T10:00:00.000Z" });
    attempt({ id: "two", startedAt: "2026-12-06T10:00:01.000Z", requestId: "request:2" });
    const repository = new SqliteProviderAttemptRepository(database);
    expect(repository.find({}, 1)).toMatchObject({ truncated: true });
    expect(ids(repository.find({}, 1))).toEqual(["sessions:request:1#1"]);
    expect(repository.find({}, 2).truncated).toBe(false);
    expect(repository.find({}).truncated).toBe(false);
  });

  it.each([
    [{ from: "yesterday" }, undefined],
    [{ runId: "" }, undefined],
    [{ requestId: "" }, undefined],
    [{ extra: 1 }, undefined],
    [{}, 0],
    [{}, 1.5],
    [{}, MAX_PROVIDER_ATTEMPTS + 1],
  ])("rejects the query %j with limit %s", (query, limit) => {
    expect(() =>
      new SqliteProviderAttemptRepository(database).find(query as never, limit),
    ).toThrow();
  });

  it("accepts the largest bound", () => {
    expect(new SqliteProviderAttemptRepository(database).find({}, MAX_PROVIDER_ATTEMPTS)).toEqual({
      attempts: [],
      truncated: false,
    });
  });

  it("refuses a database older than schema 20 instead of reporting no calls", () => {
    const old = setup().database;
    for (const migration of createProviderCallMigrationCatalog().slice(8, -1))
      for (const sql of migration.statements) old.executeScript(sql);
    try {
      expect(() => new SqliteProviderAttemptRepository(old).find({ runId: "run:a" })).toThrow(
        /provider_call_json/u,
      );
    } finally {
      old.close();
    }
  });
});
