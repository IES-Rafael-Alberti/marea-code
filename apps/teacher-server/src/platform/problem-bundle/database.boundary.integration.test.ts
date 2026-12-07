import type { SqliteApplicationDatabase } from "@marea/sqlite-storage";
import { createProblemReportsMigrationCatalog } from "@marea/sqlite-storage/catalogs";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NodeSqliteTestDatabase } from "../../../test-support/node-sqlite-database.boundary.js";
import { id } from "../persistence/problem-report-store.fixture.js";
import {
  collectDatabaseEvidence,
  DATABASE_EVIDENCE_LIMITS,
  incidentRuns,
  SESSION_GONE,
  type DatabaseEvidenceLimits,
} from "./database.boundary.js";
import {
  DAY,
  diagnostic,
  evidenceDatabase,
  FAILED_CALL,
  noPause,
} from "./problem-bundle.fixture.js";

const open: NodeSqliteTestDatabase[] = [];
afterEach(() => {
  for (const database of open.splice(0)) database.close();
});
function database() {
  const value = evidenceDatabase();
  open.push(value);
  return value;
}

/** The day's evidence of `source`, without pauses. */
const evidenceOf = (source: SqliteApplicationDatabase, limits?: DatabaseEvidenceLimits) =>
  collectDatabaseEvidence(source, DAY, noPause, limits);

/** `live`, except that the statements containing `marker` find nothing. */
function without(live: SqliteApplicationDatabase, marker: string): SqliteApplicationDatabase {
  return {
    execute: live.execute.bind(live),
    transaction: live.transaction.bind(live),
    readAll: (sql, parameters) => (sql.includes(marker) ? [] : live.readAll(sql, parameters)),
    readOne: (sql, parameters) =>
      sql.includes(marker) ? undefined : live.readOne(sql, parameters),
  };
}

function addEvent(
  target: NodeSqliteTestDatabase,
  sequence: number,
  occurredAt: string,
  requestId?: string,
) {
  target.execute(
    `INSERT INTO marea_run_events VALUES (?1, 'run:diag', ?2, ?3, 'turn-diagnostic', ?4)`,
    [
      `event:diagnostic:${String(sequence)}`,
      sequence,
      occurredAt,
      JSON.stringify(diagnostic(sequence, occurredAt, requestId)),
    ],
  );
}

function addAttempt(
  target: NodeSqliteTestDatabase,
  attemptId: string,
  attempt: number,
  startedAt: string,
  requestId = "request:midnight",
) {
  target.execute(
    `INSERT INTO marea_usage_attempts (id, run_id, purpose, request_id, attempt, state,
      input_tokens, output_tokens, cost_units, created_at, settled_at, response_json, provider_call_json)
    VALUES (?1, 'run:diag', 'tutoring', ?5, ?2, 'settled', 1, 1, 1, ?3, ?3, NULL, ?4)`,
    [attemptId, attempt, startedAt, JSON.stringify(FAILED_CALL), requestId],
  );
}

describe("a day's database evidence", () => {
  it("reads reports, diagnostics, attempts and the sizes of sessions with incidents", async () => {
    const evidence = await evidenceOf(database());
    expect(DATABASE_EVIDENCE_LIMITS).toEqual({
      turnDiagnostics: 5_000,
      turnDiagnosticBytes: 16 * 1_048_576,
      attempts: 10_000,
      correlatedRequests: 1_000,
      attemptsPerRequest: 20,
      sessions: 50,
    });
    expect(evidence.problems).toEqual([]);
    expect(
      evidence.reports?.map((report) => [report.reportId, report.runId, report.studentDisplayName]),
    ).toEqual([
      [id(1), "run:report", "Ben"],
      [id(2), null, null],
    ]);
    expect(JSON.parse((await evidence.reports?.[0]?.load()) ?? "{}")).toMatchObject({
      reportId: id(1),
    });
    expect(evidence.turnDiagnostics).toEqual([
      {
        runId: "run:diag",
        occurredAt: "2026-12-06T10:01:00.000Z",
        messageId: "message:2",
        requestId: "request:diag",
        event: diagnostic(2, "2026-12-06T10:01:00.000Z", "request:diag"),
      },
    ]);
    expect(evidence.omittedTurnDiagnostics).toBe(0);
    // The diagnosed request's call is found both by day and by request, and kept once.
    expect(evidence.attempts?.map((attempt) => [attempt.runId, attempt.call?.outcome])).toEqual([
      ["run:diag", "failed"],
      ["run:failed", "failed"],
      ["run:quiet", "completed"],
    ]);
    expect(evidence.attemptsTruncated).toBe(false);
    expect(evidence.sessions.map(({ runId, size }) => [runId, size])).toEqual([
      ["run:diag", { bytes: expect.any(Number) as number, events: 2, attempts: 1 }],
      ["run:report", { bytes: 0, events: 0, attempts: 0 }],
      ["run:failed", { bytes: 0, events: 0, attempts: 1 }],
    ]);
    expect(evidence.sessions[0]?.size.bytes).toBeGreaterThan(100);
    expect(evidence.sessions[0]?.load()).toMatchObject({
      studentName: "Ana",
      className: "One",
      events: [{ eventType: "student-message" }, { eventType: "turn-diagnostic" }],
      usage: [{ requestId: "request:diag", costUnit: "credits" }],
    });
    expect(evidence.omittedSessions).toBe(0);
    expect(evidence.unreadableTurnDiagnostics).toBe(0);
    expect(evidence.uncorrelatedRequests).toBe(0);
    expect(evidence.truncatedRequests).toBe(0);
    expect(evidence.limits).toBe(DATABASE_EVIDENCE_LIMITS);
  });

  it("pauses before each diagnostic, correlated request and session", async () => {
    const live = database();
    addEvent(live, 3, "2026-12-06T10:02:00.000Z", "request:other");
    const pause = vi.fn(() => Promise.resolve());
    const evidence = await collectDatabaseEvidence(live, DAY, pause);
    // Two diagnostics, two diagnosed requests and three sessions.
    expect(evidence.turnDiagnostics).toHaveLength(2);
    expect(evidence.sessions).toHaveLength(3);
    expect(pause).toHaveBeenCalledTimes(7);
  });

  it("keeps to its count limits and says what it left out", async () => {
    const busy = database();
    addEvent(busy, 3, "2026-12-06T10:02:00.000Z");
    const evidence = await evidenceOf(busy, {
      ...DATABASE_EVIDENCE_LIMITS,
      turnDiagnostics: 1,
      attempts: 1,
      sessions: 1,
    });
    expect(evidence.turnDiagnostics?.map((record) => record.requestId)).toEqual(["request:diag"]);
    expect(evidence.omittedTurnDiagnostics).toBe(1);
    expect(evidence.attempts?.map((attempt) => attempt.runId)).toEqual(["run:diag"]);
    expect(evidence.attemptsTruncated).toBe(true);
    expect(evidence.sessions.map((session) => session.runId)).toEqual(["run:diag"]);
    // Only the first call was read, so run:failed is no incident here.
    expect(evidence.omittedSessions).toBe(1);
  });

  it("stops reading turn diagnostics at the byte limit, before loading them", async () => {
    const live = database();
    const one = Buffer.byteLength(
      JSON.stringify(diagnostic(2, "2026-12-06T10:01:00.000Z", "request:diag")),
    );
    addEvent(live, 3, "2026-12-06T10:02:00.000Z");
    const loaded: string[] = [];
    const watched: SqliteApplicationDatabase = {
      execute: live.execute.bind(live),
      transaction: live.transaction.bind(live),
      readAll: live.readAll.bind(live),
      readOne: (sql, parameters) => {
        if (sql.includes("WHERE event_id")) loaded.push(String(parameters?.[0]));
        return live.readOne(sql, parameters);
      },
    };
    const exact = await evidenceOf(watched, {
      ...DATABASE_EVIDENCE_LIMITS,
      turnDiagnosticBytes: one,
    });
    expect(exact.turnDiagnostics).toHaveLength(1);
    expect(exact.omittedTurnDiagnostics).toBe(1);
    expect(loaded).toEqual(["event:diagnostic:2"]);
    const none = await evidenceOf(live, {
      ...DATABASE_EVIDENCE_LIMITS,
      turnDiagnosticBytes: one - 1,
    });
    expect(none.turnDiagnostics).toEqual([]);
    expect(none.omittedTurnDiagnostics).toBe(2);
  });

  it("skips a turn diagnostic deleted after it was counted", async () => {
    const evidence = await evidenceOf(without(database(), "WHERE event_id"));
    expect(evidence.turnDiagnostics).toEqual([]);
    expect(evidence.omittedTurnDiagnostics).toBe(1);
    expect(evidence.problems).toEqual([]);
  });

  it("finds the calls of a diagnosed request that started before midnight", async () => {
    const live = database();
    // The turn failed one second into the day; its calls began the evening before.
    addEvent(live, 3, "2026-12-05T23:00:01.000Z", "request:midnight");
    // A diagnostic without a request brings no call of another day.
    addEvent(live, 4, "2026-12-06T10:05:00.000Z");
    addAttempt(live, "o1", 1, "2026-12-05T12:00:00.000Z", "request:other");
    addAttempt(live, "m1", 1, "2026-12-05T22:59:30.000Z");
    addAttempt(live, "m2", 2, "2026-12-05T22:59:50.000Z");
    const midnight = async (limits: Partial<DatabaseEvidenceLimits> = {}) => {
      const found = await evidenceOf(live, { ...DATABASE_EVIDENCE_LIMITS, ...limits });
      return {
        calls: found.attempts
          ?.filter((attempt) => attempt.requestId === "request:midnight")
          .map((attempt) => attempt.attempt),
        uncorrelated: found.uncorrelatedRequests,
        truncated: found.truncatedRequests,
      };
    };
    expect(await midnight()).toEqual({ calls: [1, 2], uncorrelated: 0, truncated: 0 });
    // The midnight request is diagnosed first; request:diag's single call is the day's anyway.
    expect(await midnight({ attemptsPerRequest: 1 })).toEqual({
      calls: [1],
      uncorrelated: 0,
      truncated: 1,
    });
    expect(await midnight({ attemptsPerRequest: 2 })).toMatchObject({ truncated: 0 });
    expect(await midnight({ correlatedRequests: 1 })).toEqual({
      calls: [1, 2],
      uncorrelated: 1,
      truncated: 0,
    });
    expect(await midnight({ correlatedRequests: 2 })).toMatchObject({ uncorrelated: 0 });
    expect(await midnight({ correlatedRequests: 0 })).toEqual({
      calls: [],
      uncorrelated: 2,
      truncated: 0,
    });
    const evidence = await evidenceOf(live);
    expect(evidence.attempts?.map((attempt) => attempt.requestId)).toEqual([
      "request:diag",
      "request:failed",
      "request:ok",
      "request:midnight",
      "request:midnight",
    ]);
    expect(evidence.attemptsTruncated).toBe(false);
  });

  it("names incident sessions once, only from session ledgers and failed calls", () => {
    const attempt = (runId: string, ledger: "sessions" | "class-reports", outcome: string | null) =>
      ({ runId, ledger, call: outcome === null ? null : { ...FAILED_CALL, outcome } }) as never;
    expect(
      incidentRuns({
        turnDiagnostics: [{ runId: "run:a" }, { runId: "run:a" }] as never,
        reports: [{ runId: null }, { runId: "run:b" }] as never,
        attempts: [
          attempt("run:c", "sessions", "failed"),
          attempt("run:d", "class-reports", "failed"),
          attempt("run:e", "sessions", "completed"),
          attempt("run:f", "sessions", null),
          attempt("run:a", "sessions", "failed"),
        ],
      }),
    ).toEqual(["run:a", "run:b", "run:c"]);
    expect(incidentRuns({ turnDiagnostics: null, reports: null, attempts: null })).toEqual([]);
  });

  it("reads contents only when asked, and they may fail or be gone by then", async () => {
    const damaged = database();
    damaged.execute(
      "UPDATE marea_problem_reports SET report = zeroblob(compressed_bytes) WHERE report_id = ?1",
      [id(2)],
    );
    damaged.execute(
      "UPDATE marea_run_events SET payload_json = '{' WHERE run_id = 'run:diag' AND sequence = 1",
    );
    const evidence = await evidenceOf(damaged);
    expect(evidence.problems).toEqual([]);
    await expect(evidence.reports?.[1]?.load()).rejects.toThrow();
    expect(() => evidence.sessions[0]?.load()).toThrow(SyntaxError);
    const gone = await evidenceOf(
      without(without(database(), "WHERE reports.report_id"), "FROM marea_runs runs LEFT JOIN"),
    );
    expect(await gone.reports?.[0]?.load()).toBeUndefined();
    expect(gone.sessions[0]?.load()).toBe(SESSION_GONE.deleted);
    expect(SESSION_GONE).toEqual({
      deleted: "it was deleted while the bundle was being made.",
      orphaned: "its student or class no longer exists.",
    });
    // A session whose student or class row is gone is not one deleted meanwhile.
    for (const table of ["marea_users", "marea_classes"]) {
      const orphan = database();
      orphan.executeScript(`PRAGMA foreign_keys = OFF; DELETE FROM ${table};`);
      expect((await evidenceOf(orphan)).sessions[0]?.load()).toBe(SESSION_GONE.orphaned);
    }
  });

  it("says which part of a damaged database it could not read", async () => {
    const damaged = database();
    damaged.execute("UPDATE marea_run_events SET payload_json = '[]' WHERE sequence = 2");
    expect((await evidenceOf(damaged)).turnDiagnostics?.[0]).toMatchObject({
      messageId: null,
      requestId: null,
      event: [],
    });
    // An event that is not JSON is counted and skipped; the others are still read.
    damaged.execute("UPDATE marea_run_events SET payload_json = '{' WHERE sequence = 2");
    addEvent(damaged, 3, "2026-12-06T10:02:00.000Z");
    const unreadable = await evidenceOf(damaged);
    expect(unreadable.turnDiagnostics?.map((record) => record.messageId)).toEqual(["message:3"]);
    expect(unreadable.unreadableTurnDiagnostics).toBe(1);
    expect(unreadable.omittedTurnDiagnostics).toBe(0);
    expect(unreadable.attempts).toHaveLength(3);
    expect(unreadable.problems).toEqual([]);
    expect((await evidenceOf(without(database(), "COUNT(*) AS total"))).problems).toEqual([
      expect.stringMatching(/^Turn diagnostics: /u),
    ]);
    expect((await evidenceOf(without(database(), "COUNT(*) AS events"))).problems).toEqual([
      "Session run:diag: Error: its size could not be counted.",
      "Session run:report: Error: its size could not be counted.",
      "Session run:failed: Error: its size could not be counted.",
    ]);
    expect((await evidenceOf(without(database(), "COUNT(*) AS attempts"))).sessions).toEqual([]);
    damaged.executeScript("DROP TABLE marea_problem_reports");
    const older = await evidenceOf(damaged);
    expect(older.reports).toBeNull();
    expect(older.problems[0]).toBe(
      "Student problem reports: this database is too old: it has no report table (schema below 19).",
    );
  });

  it("reports what an older or broken database lacks", async () => {
    const older = new NodeSqliteTestDatabase();
    open.push(older);
    for (const migration of createProblemReportsMigrationCatalog())
      for (const statement of migration.statements) older.executeScript(statement);
    const evidence = await evidenceOf(older);
    expect(evidence.reports).toEqual([]);
    expect(evidence.attempts).toBeNull();
    expect(evidence.attemptsTruncated).toBe(false);
    expect(evidence.problems).toEqual([
      "Provider attempts: this database is too old: it keeps no provider calls (schema below 20).",
    ]);
    const empty = new NodeSqliteTestDatabase();
    open.push(empty);
    const nothing = await evidenceOf(empty);
    expect(nothing.problems).toEqual([
      "Student problem reports: this database is too old: it has no report table (schema below 19).",
      expect.stringMatching(/^Turn diagnostics: Error: /u),
      "Provider attempts: this database is too old: it keeps no provider calls (schema below 20).",
    ]);
    expect(nothing.sessions).toEqual([]);
    expect(nothing.omittedTurnDiagnostics).toBe(0);
    const broken = {
      readOne: () => {
        throw new Error("locked");
      },
    } as never;
    expect((await evidenceOf(broken)).problems[0]).toBe("Student problem reports: Error: locked");
  });
});
