import type { ReadOnlySqliteApplicationDatabase } from "../contracts.js";
import type { DerivedQuery } from "./retention-rows.js";

/** Schema 19 keeps problem reports, which may hold a copy of a session's conversation. */
export function hasProblemReportStorage(database: ReadOnlySqliteApplicationDatabase): boolean {
  return (
    database.readOne(
      "SELECT 1 FROM sqlite_schema WHERE name = 'marea_problem_reports' AND type = 'table'",
    ) !== undefined
  );
}

/**
 * The reports that go with run `?1`: those sent during it, and those its student sent with no
 * active run after it opened and before the student's next run opened. Each report belongs to at
 * most one run, so the preview counts exactly the rows the deletion removes.
 */
export const PROBLEM_REPORTS_OF_RUN = `run_id = ?1 OR (run_id IS NULL AND (
    SELECT runs.id FROM marea_runs runs
      WHERE runs.student_id = marea_problem_reports.student_id
        AND runs.opened_at <= marea_problem_reports.received_at
      ORDER BY runs.opened_at DESC, runs.id DESC LIMIT 1) = ?1)`;

/** Reports of a run are deleted with it; the student's other reports go with the account. */
export function problemReportRunRows(
  database: ReadOnlySqliteApplicationDatabase,
): readonly DerivedQuery[] {
  return hasProblemReportStorage(database)
    ? [
        [
          "problemReports",
          `SELECT report_id, received_at, 1 AS rows, compressed_bytes AS bytes
            FROM marea_problem_reports WHERE ${PROBLEM_REPORTS_OF_RUN} ORDER BY report_id`,
        ],
      ]
    : [];
}
