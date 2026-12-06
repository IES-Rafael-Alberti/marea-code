import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import { MAX_PROBLEM_REPORT_BYTES, ProblemReportReceiptSchema } from "@marea/protocol";
import type { SqliteApplicationDatabase, SqliteRow } from "@marea/sqlite-storage";

import type { Clock } from "../../identity/contracts.js";
import {
  IDENTIFIED_REPORTS_PER_DAY,
  MAX_STORED_PROBLEM_REPORT_BYTES,
  PROBLEM_REPORT_RETENTION_MS,
  UNIDENTIFIED_REPORTS_PER_HOUR,
  type ProblemReportOutcome,
  type ProblemReportReceiver,
  type ProblemReportSummary,
  type ReceivedProblemReport,
  type StoredProblemReport,
} from "../../problem-reports/contracts.js";
import { requiredRow, rowInteger, rowNullableText, rowText } from "./row-parser.boundary.js";

const HOUR_MS = 3_600_000;
const gunzipAsync = promisify(gunzip);
const SUMMARY = `SELECT reports.*, users.display_name AS student_display_name
  FROM marea_problem_reports reports LEFT JOIN marea_users users ON users.id = reports.student_id`;

function before(now: string, milliseconds: number): string {
  return new Date(Date.parse(now) - milliseconds).toISOString();
}

function summaryOf(row: SqliteRow): ProblemReportSummary {
  return {
    reportId: rowText(row, "report_id"),
    receivedAt: rowText(row, "received_at"),
    createdAt: rowText(row, "created_at"),
    identified: row.student_id !== null,
    studentId: rowNullableText(row, "student_id"),
    studentDisplayName: rowNullableText(row, "student_display_name"),
    classId: rowNullableText(row, "class_id"),
    runId: rowNullableText(row, "run_id"),
    remoteAddress: rowNullableText(row, "remote_address"),
    message: rowNullableText(row, "message"),
    clientVersion: rowNullableText(row, "client_version"),
    clientPlatform: rowNullableText(row, "client_platform"),
    compressedBytes: rowInteger(row, "compressed_bytes"),
    rawBytes: rowInteger(row, "raw_bytes"),
  };
}

function receiptOf(row: SqliteRow) {
  return ProblemReportReceiptSchema.parse({
    reportId: rowText(row, "report_id"),
    receivedAt: rowText(row, "received_at"),
    identified: row.student_id !== null,
  });
}

/**
 * Problem reports in the application database. Limits, retention and idempotency are decided in
 * the same transaction as the write, so concurrent uploads cannot exceed them.
 */
export class SqliteProblemReportStore implements ProblemReportReceiver {
  public constructor(
    private readonly database: SqliteApplicationDatabase,
    private readonly clock: Clock,
  ) {}

  public receive(report: ReceivedProblemReport): ProblemReportOutcome {
    const now = this.clock.now();
    return this.database.transaction(() => {
      this.deleteExpired(now);
      const existing = this.database.readOne(
        "SELECT report_id, received_at, student_id, content_sha256 FROM marea_problem_reports WHERE report_id = ?1",
        [report.envelope.reportId],
      );
      if (existing !== undefined)
        return existing.content_sha256 === report.sha256
          ? { state: "repeated", receipt: receiptOf(existing) }
          : { state: "conflict" };
      if (this.recentCount(report, now) >= this.allowed(report)) return { state: "rate-limited" };
      const stored = rowInteger(
        requiredRow(
          this.database.readOne(
            "SELECT COALESCE(SUM(compressed_bytes), 0) AS bytes FROM marea_problem_reports",
          ),
        ),
        "bytes",
      );
      if (stored + report.compressed.byteLength > MAX_STORED_PROBLEM_REPORT_BYTES)
        return { state: "full" };
      return { state: "stored", receipt: receiptOf(this.insert(report, now)) };
    });
  }

  /** Deletes reports past retention; returns how many were deleted. */
  public purgeExpired(): number {
    return this.database.transaction(() => this.deleteExpired(this.clock.now()));
  }

  /** Reports received in `[from, to)`, oldest first. */
  public listReceived(from: string, to: string): readonly ProblemReportSummary[] {
    return this.database
      .readAll(
        `${SUMMARY} WHERE reports.received_at >= ?1 AND reports.received_at < ?2
          ORDER BY reports.received_at, reports.report_id`,
        [new Date(from).toISOString(), new Date(to).toISOString()],
      )
      .map(summaryOf);
  }

  public async read(reportId: string): Promise<StoredProblemReport | undefined> {
    const row = this.database.readOne(`${SUMMARY} WHERE reports.report_id = ?1`, [reportId]);
    if (row === undefined) return undefined;
    const json = await gunzipAsync(row.report as Uint8Array, {
      maxOutputLength: MAX_PROBLEM_REPORT_BYTES,
    });
    return { ...summaryOf(row), json: json.toString() };
  }

  private deleteExpired(now: string): number {
    return this.database.readAll(
      "DELETE FROM marea_problem_reports WHERE received_at < ?1 RETURNING 1",
      [before(now, PROBLEM_REPORT_RETENTION_MS)],
    ).length;
  }

  private allowed(report: ReceivedProblemReport): number {
    return report.student === null ? UNIDENTIFIED_REPORTS_PER_HOUR : IDENTIFIED_REPORTS_PER_DAY;
  }

  private recentCount(report: ReceivedProblemReport, now: string): number {
    const row =
      report.student === null
        ? this.database.readOne(
            `SELECT COUNT(*) AS count FROM marea_problem_reports
              WHERE student_id IS NULL AND remote_address IS ?1 AND received_at > ?2`,
            [report.remoteAddress, before(now, HOUR_MS)],
          )
        : this.database.readOne(
            "SELECT COUNT(*) AS count FROM marea_problem_reports WHERE student_id = ?1 AND received_at > ?2",
            [report.student.userId, before(now, 24 * HOUR_MS)],
          );
    return rowInteger(requiredRow(row), "count");
  }

  private insert(report: ReceivedProblemReport, now: string): SqliteRow {
    const student = report.student;
    return requiredRow(
      this.database.readOne(
        `INSERT INTO marea_problem_reports (report_id, received_at, created_at, student_id, class_id,
        run_id, remote_address, message, client_version, client_platform, compressed_bytes,
        raw_bytes, content_sha256, report)
       VALUES (?1, ?2, ?3, ?4, ?5,
        (SELECT run_id FROM marea_active_runs WHERE student_id = ?4
          ORDER BY last_activity_at DESC, run_id DESC LIMIT 1),
        ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
       RETURNING report_id, received_at, student_id`,
        [
          report.envelope.reportId,
          now,
          report.envelope.createdAt,
          student?.userId ?? null,
          student?.classId ?? null,
          report.remoteAddress,
          report.envelope.message,
          report.clientVersion,
          report.clientPlatform,
          report.compressed.byteLength,
          report.rawBytes,
          report.sha256,
          report.compressed,
        ],
      ),
    );
  }
}
