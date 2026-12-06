import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import { MAX_PROBLEM_REPORT_BYTES, ProblemReportReceiptSchema } from "@marea/protocol";
import type { SqliteApplicationDatabase, SqliteParameter, SqliteRow } from "@marea/sqlite-storage";

import type { Clock } from "../../identity/contracts.js";
import {
  PROBLEM_REPORT_ROW_BYTES,
  PROBLEM_REPORT_STORAGE_LIMITS,
  UNIDENTIFIED_UPLOAD_LIMITS,
  type ProblemReportFullReason,
  type ProblemReportOutcome,
  type ProblemReportReceiver,
  type ProblemReportStorageLimits,
  type ProblemReportStudent,
  type ProblemReportSummary,
  type ReceivedProblemReport,
  type StoredProblemReport,
} from "../../problem-reports/contracts.js";
import { requiredRow, rowInteger, rowNullableText, rowText } from "./row-parser.boundary.js";

const HOUR_MS = 3_600_000;
const gunzipAsync = promisify(gunzip);
/** Every column but the body, so listing never loads report contents. */
const SUMMARY = `SELECT reports.report_id, reports.received_at, reports.created_at,
    reports.student_id, users.display_name AS student_display_name, reports.class_id,
    reports.run_id, reports.remote_address, reports.message, reports.client_version,
    reports.client_platform, reports.compressed_bytes, reports.raw_bytes
  FROM marea_problem_reports reports LEFT JOIN marea_users users ON users.id = reports.student_id`;
/** What a stored report counts against the storage limits. */
const STORED_BYTES = `compressed_bytes + length(CAST(COALESCE(message, '') AS BLOB)) + ${String(PROBLEM_REPORT_ROW_BYTES)}`;

interface Usage {
  readonly bytes: number;
  readonly reports: number;
}

function before(now: string, milliseconds: number): string {
  return new Date(Date.parse(now) - milliseconds).toISOString();
}

function sizeOf(report: ReceivedProblemReport): number {
  return (
    report.compressed.byteLength +
    Buffer.byteLength(report.envelope.message ?? "") +
    PROBLEM_REPORT_ROW_BYTES
  );
}

function fits(usage: Usage, size: number, bytes: number, reports: number): boolean {
  return usage.bytes + size <= bytes && usage.reports < reports;
}

/** A student's report may be larger than anyone may send without a session. */
function exceedsUnidentified(report: ReceivedProblemReport): boolean {
  return (
    report.compressed.byteLength > UNIDENTIFIED_UPLOAD_LIMITS.compressedBytes ||
    report.rawBytes > UNIDENTIFIED_UPLOAD_LIMITS.rawBytes
  );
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
    private readonly limits: ProblemReportStorageLimits = PROBLEM_REPORT_STORAGE_LIMITS,
  ) {}

  public has(reportId: string): boolean {
    return (
      this.database.readOne("SELECT 1 FROM marea_problem_reports WHERE report_id = ?1", [
        reportId,
      ]) !== undefined
    );
  }

  public admits(
    student: ProblemReportStudent,
    remoteAddress: string | null,
    failedUploads: number,
  ): boolean {
    const recent = this.recentCount(student, remoteAddress, this.clock.now());
    return recent + failedUploads < this.allowed(student);
  }

  public receive(input: ReceivedProblemReport): ProblemReportOutcome {
    const now = this.clock.now();
    return this.database.transaction(() => {
      this.deleteExpired(now);
      const existing = this.database.readOne(
        "SELECT report_id, received_at, student_id, content_sha256 FROM marea_problem_reports WHERE report_id = ?1",
        [input.envelope.reportId],
      );
      if (existing !== undefined)
        return existing.content_sha256 === input.sha256
          ? { state: "repeated", receipt: receiptOf(existing) }
          : { state: "conflict" };
      // The account may have been deleted since the session was checked; its report is then
      // held to what anyone may send without a session.
      const report = { ...input, student: this.liveStudent(input.student) };
      if (report.student === null && exceedsUnidentified(report)) return { state: "too-large" };
      if (
        this.recentCount(report.student, report.remoteAddress, now) >= this.allowed(report.student)
      )
        return { state: "rate-limited" };
      const reason = this.makeRoom(report);
      if (reason !== null) return { state: "full", reason };
      return { state: "stored", receipt: receiptOf(this.insert(report, now)) };
    });
  }

  /** Deletes reports past retention; returns how many were deleted. */
  public purgeExpired(): number {
    return this.database.transaction(() => this.deleteExpired(this.clock.now()));
  }

  /** Reports received in `[from, to)`, oldest first, without their contents. */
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
    const body = requiredRow(
      this.database.readOne("SELECT report FROM marea_problem_reports WHERE report_id = ?1", [
        reportId,
      ]),
    ).report as Uint8Array;
    const json = await gunzipAsync(body, { maxOutputLength: MAX_PROBLEM_REPORT_BYTES });
    return { ...summaryOf(row), json: json.toString() };
  }

  private deleteExpired(now: string): number {
    return this.database.readAll(
      "DELETE FROM marea_problem_reports WHERE received_at < ?1 RETURNING 1",
      [before(now, this.limits.retentionMs)],
    ).length;
  }

  private liveStudent(student: ProblemReportStudent): ProblemReportStudent {
    return student !== null &&
      this.database.readOne("SELECT 1 FROM marea_users WHERE id = ?1", [student.userId]) !==
        undefined
      ? student
      : null;
  }

  private allowed(student: ProblemReportStudent): number {
    return student === null ? this.limits.unidentifiedPerHour : this.limits.identifiedPerDay;
  }

  private recentCount(
    student: ProblemReportStudent,
    remoteAddress: string | null,
    now: string,
  ): number {
    const row =
      student === null
        ? this.database.readOne(
            `SELECT COUNT(*) AS count FROM marea_problem_reports
              WHERE student_id IS NULL AND remote_address IS ?1 AND received_at > ?2`,
            [remoteAddress, before(now, HOUR_MS)],
          )
        : this.database.readOne(
            "SELECT COUNT(*) AS count FROM marea_problem_reports WHERE student_id = ?1 AND received_at > ?2",
            [student.userId, before(now, 24 * HOUR_MS)],
          );
    return rowInteger(requiredRow(row), "count");
  }

  private usage(where: string, parameters: readonly SqliteParameter[]): Usage {
    const row = requiredRow(
      this.database.readOne(
        `SELECT COALESCE(SUM(${STORED_BYTES}), 0) AS bytes, COUNT(*) AS reports
          FROM marea_problem_reports WHERE ${where}`,
        parameters,
      ),
    );
    return { bytes: rowInteger(row, "bytes"), reports: rowInteger(row, "reports") };
  }

  /** Pages in use: what a compacted backup copies. */
  private databaseBytes(): number {
    return rowInteger(
      requiredRow(
        this.database.readOne(
          `SELECT (page_count - freelist_count) * page_size AS bytes
            FROM pragma_page_count(), pragma_freelist_count(), pragma_page_size()`,
        ),
      ),
      "bytes",
    );
  }

  /** Which shared limit, if any, a report of `size` bytes would exceed now. */
  private storeLimit(size: number): "stored" | "database" | null {
    if (!fits(this.usage("1", []), size, this.limits.storedBytes, this.limits.storedReports))
      return "stored";
    return this.databaseBytes() + size > this.limits.databaseBytes ? "database" : null;
  }

  /** Deletes the oldest matching reports, one at a time, until `fitsNow` holds. */
  private evictUntil(
    where: string,
    parameters: readonly SqliteParameter[],
    fitsNow: () => boolean,
  ): boolean {
    const oldest = this.database.readAll(
      `SELECT report_id FROM marea_problem_reports WHERE ${where} ORDER BY received_at, report_id`,
      parameters,
    );
    for (const row of oldest) {
      if (fitsNow()) return true;
      this.database.execute("DELETE FROM marea_problem_reports WHERE report_id = ?1", [
        rowText(row, "report_id"),
      ]);
    }
    return fitsNow();
  }

  /**
   * Makes room for an identified report: first within the student's own share, by deleting that
   * student's oldest reports, then in the store and the database, by deleting the oldest
   * unidentified ones.
   */
  private evictFor(size: number, studentId: string): ProblemReportFullReason | null {
    const own = "student_id = ?1";
    const share = () => this.usage(own, [studentId]).bytes + size <= this.limits.studentBytes;
    if (!this.evictUntil(own, [studentId], share)) return "student-share";
    if (!this.evictUntil("student_id IS NULL", [], () => this.storeLimit(size) === null))
      return this.storeLimit(size);
    return null;
  }

  /**
   * Why the report does not fit, or null once it does. An unidentified report must fit its own
   * share and never deletes anything; an identified report's deletions are undone when it still
   * cannot fit.
   */
  private makeRoom(report: ReceivedProblemReport): ProblemReportFullReason | null {
    const size = sizeOf(report);
    if (report.student === null)
      return fits(
        this.usage("student_id IS NULL", []),
        size,
        this.limits.unidentifiedBytes,
        this.limits.unidentifiedReports,
      )
        ? this.storeLimit(size)
        : "unidentified-share";
    this.database.execute("SAVEPOINT problem_report_room");
    const reason = this.evictFor(size, report.student.userId);
    if (reason !== null) this.database.execute("ROLLBACK TO problem_report_room");
    // Stryker disable next-line StringLiteral: committing the enclosing transaction also releases it.
    this.database.execute("RELEASE problem_report_room");
    return reason;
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
