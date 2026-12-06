import { afterEach, describe, expect, it } from "vitest";

import { NodeSqliteTestDatabase } from "../../../test-support/node-sqlite-database.boundary.js";
import { id } from "../persistence/problem-report-store.fixture.js";
import { correlation, failedAttempts } from "./correlation.js";
import { collectDatabaseEvidence } from "./database.boundary.js";
import { DAY, evidenceDatabase, FAILED_CALL, noPause } from "./problem-bundle.fixture.js";

const open: NodeSqliteTestDatabase[] = [];
afterEach(() => {
  for (const database of open.splice(0)) database.close();
});

describe("the correlation of a day's incidents", () => {
  it("links every incident to its run, request and provider references", async () => {
    const database = evidenceDatabase();
    open.push(database);
    const value = correlation(DAY, await collectDatabaseEvidence(database, DAY, noPause));
    const link = {
      ledger: "sessions",
      runId: "run:diag",
      requestId: "request:diag",
      attempt: 1,
      startedAt: "2026-12-06T10:00:30.000Z",
      state: "settled",
      outcome: "failed",
      failure: FAILED_CALL.failure,
      providerReferences: ["openrouter:gen-failed"],
    };
    expect(value).toEqual({
      day: "2026-12-06",
      zone: "Europe/Madrid",
      from: DAY.from,
      to: DAY.to,
      incidents: [
        {
          kind: "turn-diagnostic",
          runId: "run:diag",
          occurredAt: "2026-12-06T10:01:00.000Z",
          messageId: "message:2",
          requestId: "request:diag",
          attempts: [link],
        },
        expect.objectContaining({
          kind: "student-report",
          reportId: id(1),
          runId: "run:report",
          turnDiagnostics: [],
          failedAttempts: [],
        }),
        expect.objectContaining({ kind: "student-report", reportId: id(2), runId: null }),
        { kind: "provider-failure", ...link },
        expect.objectContaining({ kind: "provider-failure", runId: "run:failed" }),
      ],
    });
  });

  it("matches a report to its run's diagnostics and failed session calls only", () => {
    const attempt = (ledger: string, requestId: string, call: object | null) => ({
      ledger,
      runId: "run:a",
      requestId,
      attempt: 1,
      startedAt: "2026-12-06T10:00:00.000Z",
      state: "settled",
      call,
    });
    const database = {
      reports: [
        { reportId: "r1", runId: "run:a" },
        { reportId: "r2", runId: null },
      ],
      turnDiagnostics: [
        { runId: "run:a", occurredAt: "t1", requestId: "q1" },
        { runId: "run:b", occurredAt: "t2", requestId: "q1" },
      ],
      attempts: [
        attempt("sessions", "q1", null),
        attempt("class-reports", "q1", FAILED_CALL),
        attempt("sessions", "q2", FAILED_CALL),
        attempt("sessions", "q1", { ...FAILED_CALL, outcome: "completed" }),
      ],
    } as never;
    const incidents = correlation(DAY, database).incidents;
    expect(incidents[0]).toMatchObject({
      attempts: [
        { outcome: null, failure: null, providerReferences: [] },
        { outcome: "completed" },
      ],
    });
    expect(incidents[1]).toEqual({
      kind: "turn-diagnostic",
      runId: "run:b",
      occurredAt: "t2",
      messageId: undefined,
      requestId: "q1",
      attempts: [],
    });
    expect(incidents[2]).toMatchObject({
      reportId: "r1",
      turnDiagnostics: [{ occurredAt: "t1", requestId: "q1" }],
      failedAttempts: [{ requestId: "q2" }],
    });
    expect(incidents[3]).toMatchObject({ reportId: "r2", turnDiagnostics: [], failedAttempts: [] });
    // Every failed call, a class report's too, is one incident: as many as the README counts.
    expect(incidents.slice(4)).toEqual([
      expect.objectContaining({ kind: "provider-failure", ledger: "class-reports" }),
      expect.objectContaining({ kind: "provider-failure", requestId: "q2" }),
    ]);
    expect(failedAttempts(database)).toHaveLength(2);
  });

  it("has nothing to link without the database's parts", () => {
    const empty = { reports: null, turnDiagnostics: null, attempts: null } as never;
    expect(correlation(DAY, empty).incidents).toEqual([]);
    const unlinked = { turnDiagnostics: [{ runId: "run:a", requestId: "q1" }], attempts: null };
    expect(correlation(DAY, unlinked as never).incidents).toEqual([
      expect.objectContaining({ kind: "turn-diagnostic", attempts: [] }),
    ]);
    expect(failedAttempts(null)).toEqual([]);
    expect(failedAttempts(empty)).toEqual([]);
  });
});
