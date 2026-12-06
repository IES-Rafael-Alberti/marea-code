import { createMigrationCatalog } from "@marea/sqlite-storage/catalogs";
import { describe, expect, it } from "vitest";

import { reportDatabase } from "../../../problem-reports/problem-reports.fixture.js";
import { NodeSqliteTestDatabase } from "../../../../test-support/node-sqlite-database.boundary.js";
import { problemReportRunRows } from "./problem-report-retention.js";
import { deleteRetentionContent } from "./retention-content.js";
import { inspectRun } from "./retention-runs.js";

const NOW = "2026-12-06T10:00:00.000Z";

describe("problem report retention", () => {
  it("previews and deletes the reports sent during a run together with it", () => {
    const database = reportDatabase();
    for (const [id, runId, bytes] of [
      ["report:a", "run:old", 3],
      ["report:b", "run:old", 2],
      ["report:c", "run:new", 1],
      ["report:d", null, 1],
    ] as const)
      database.execute(
        `INSERT INTO marea_problem_reports (report_id, received_at, created_at, run_id,
          compressed_bytes, raw_bytes, content_sha256, report) VALUES (?1, ?2, ?2, ?3, ?4, 1, ?5, ?6)`,
        [id, NOW, runId, bytes, "0".repeat(64), new Uint8Array(bytes)],
      );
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

  it("has nothing to retain before schema 19", () => {
    const database = new NodeSqliteTestDatabase();
    for (const migration of createMigrationCatalog())
      for (const sql of migration.statements) database.executeScript(sql);
    expect(problemReportRunRows(database)).toEqual([]);
    database.close();
  });
});
