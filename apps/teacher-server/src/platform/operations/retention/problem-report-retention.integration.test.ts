import { createMigrationCatalog } from "@marea/sqlite-storage/catalogs";
import { describe, expect, it } from "vitest";

import { reportDatabase } from "../../../problem-reports/problem-reports.fixture.js";
import { NodeSqliteTestDatabase } from "../../../../test-support/node-sqlite-database.boundary.js";
import { problemReportRunRows } from "./problem-report-retention.js";
import { deleteRetentionContent } from "./retention-content.js";
import { inspectRun } from "./retention-runs.js";

const NOW = "2026-12-06T10:00:00.000Z";

function insert(
  database: NodeSqliteTestDatabase,
  [id, studentId, runId, receivedAt, bytes]: readonly [
    string,
    string | null,
    string | null,
    string,
    number,
  ],
): void {
  database.execute(
    `INSERT INTO marea_problem_reports (report_id, received_at, created_at, student_id, run_id,
      compressed_bytes, raw_bytes, content_sha256, report) VALUES (?1, ?2, ?2, ?3, ?4, ?5, 1, ?6, ?7)`,
    [id, receivedAt, studentId, runId, bytes, "0".repeat(64), new Uint8Array(bytes)],
  );
}

describe("problem report retention", () => {
  it("previews and deletes the reports sent during a run together with it", () => {
    const database = reportDatabase();
    for (const [id, runId, bytes] of [
      ["report:a", "run:old", 3],
      ["report:b", "run:old", 2],
      ["report:c", "run:new", 1],
      ["report:d", null, 1],
    ] as const)
      insert(database, [id, null, runId, NOW, bytes]);
    expect(problemReportRunRows(database).map(([name]) => name)).toEqual(["problemReports"]);
    // run:tie has the same rows as run:old except the reports.
    const inspection = inspectRun(database, "run:old", NOW);
    const baseline = inspectRun(database, "run:tie", NOW);
    if (inspection === undefined || baseline === undefined) throw new Error("Missing run.");
    expect(inspection.rows - baseline.rows).toBe(2);
    expect(inspection.bytes - baseline.bytes).toBe(5);
    deleteRetentionContent(
      database,
      { runIds: ["run:old"], snapshotIds: [], accountIds: [], backupNames: [] },
      inspection.rows,
    );
    expect(
      database.readAll("SELECT report_id FROM marea_problem_reports ORDER BY report_id"),
    ).toEqual([{ report_id: "report:c" }, { report_id: "report:d" }]);
    database.close();
  });

  it("also deletes what the student sent after the run closed and before the next one", () => {
    const database = reportDatabase();
    for (const [runId, openedAt] of [
      ["run:old", "2026-12-06T08:00:00.000Z"],
      ["run:new", "2026-12-06T09:00:00.000Z"],
      ["run:tie", "2026-12-06T09:00:00.000Z"],
    ] as const)
      database.execute("UPDATE marea_runs SET opened_at = ?2 WHERE id = ?1", [runId, openedAt]);
    for (const row of [
      ["report:a", "s1", null, "2026-12-06T07:59:59.999Z", 1],
      ["report:b", "s1", null, "2026-12-06T08:00:00.000Z", 2],
      ["report:c", "s1", null, "2026-12-06T08:59:59.999Z", 4],
      ["report:d", "s1", null, "2026-12-06T09:00:00.000Z", 8],
      ["report:e", "s2", null, "2026-12-06T08:30:00.000Z", 16],
      ["report:f", null, null, "2026-12-06T08:30:00.000Z", 32],
      ["report:g", "s1", "run:new", "2026-12-06T08:30:00.000Z", 64],
    ] as const)
      insert(database, row);
    const measured = (runId: string) => {
      const inspection = inspectRun(database, runId, NOW);
      if (inspection === undefined) throw new Error("Missing run.");
      return inspection;
    };
    // Equal opening times go to the larger run id, so run:new keeps only the report sent in it.
    expect(measured("run:old").bytes - measured("run:new").bytes).toBe(6 - 64);
    expect(measured("run:tie").bytes - measured("run:new").bytes).toBe(8 - 64);
    const runs = ["run:old", "run:new", "run:tie"];
    const rows = runs.reduce((sum, runId) => sum + measured(runId).rows, 0);
    deleteRetentionContent(
      database,
      { runIds: runs, snapshotIds: [], accountIds: [], backupNames: [] },
      rows,
    );
    expect(
      database.readAll("SELECT report_id FROM marea_problem_reports ORDER BY report_id"),
    ).toEqual([{ report_id: "report:a" }, { report_id: "report:e" }, { report_id: "report:f" }]);
    database.close();
  });

  it("has nothing to retain before schema 19", () => {
    const database = new NodeSqliteTestDatabase();
    for (const migration of createMigrationCatalog())
      for (const sql of migration.statements) database.executeScript(sql);
    expect(problemReportRunRows(database)).toEqual([]);
    database.close();
  });
});
