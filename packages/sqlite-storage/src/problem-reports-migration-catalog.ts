import { createCriterionLevelsMigrationCatalog } from "./criterion-levels-migration-catalog.js";
import { extendMigrationCatalog } from "./extend-migration-catalog.js";
import type { SchemaObjectDefinition } from "./migration-catalog.js";

/**
 * Problem reports keep the compressed body as sent, so a report and its metadata are written,
 * backed up and deleted together. Deleting a student account deletes the reports attached to it;
 * class and run identifiers are context only and never block other deletions.
 */
const objects: readonly SchemaObjectDefinition[] = [
  {
    name: "marea_problem_reports",
    sql: `CREATE TABLE marea_problem_reports (
      report_id TEXT PRIMARY KEY,
      received_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      student_id TEXT REFERENCES marea_users(id) ON DELETE CASCADE,
      class_id TEXT,
      run_id TEXT,
      remote_address TEXT,
      message TEXT,
      client_version TEXT,
      client_platform TEXT,
      compressed_bytes INTEGER NOT NULL CHECK (compressed_bytes > 0),
      raw_bytes INTEGER NOT NULL CHECK (raw_bytes > 0),
      content_sha256 TEXT NOT NULL CHECK (length(content_sha256) = 64),
      report BLOB NOT NULL CHECK (length(report) = compressed_bytes)
    ) STRICT`,
    tableName: "marea_problem_reports",
    type: "table",
  },
  {
    name: "marea_problem_reports_received",
    sql: "CREATE INDEX marea_problem_reports_received ON marea_problem_reports(received_at, report_id)",
    tableName: "marea_problem_reports",
    type: "index",
  },
];

/** Schema 19 stores the problem reports students send to the teacher's server. */
export function createProblemReportsMigrationCatalog() {
  return extendMigrationCatalog(
    createCriterionLevelsMigrationCatalog(),
    19,
    "problem_reports",
    objects,
  );
}
