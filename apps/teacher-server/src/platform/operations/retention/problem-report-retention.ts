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

/** Reports sent during a run are deleted with it; the student's other reports go with the account. */
export function problemReportRunRows(
  database: ReadOnlySqliteApplicationDatabase,
): readonly DerivedQuery[] {
  return hasProblemReportStorage(database)
    ? [
        [
          "problemReports",
          "SELECT report_id, received_at, 1 AS rows, compressed_bytes AS bytes FROM marea_problem_reports WHERE run_id = ?1 ORDER BY report_id",
        ],
      ]
    : [];
}
