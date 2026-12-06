import type { SqliteApplicationDatabase, SqliteRow } from "@marea/sqlite-storage";
import * as z from "zod";

import { systemClock } from "../../identity/system-security.boundary.js";
import type { ProblemReportSummary } from "../../problem-reports/contracts.js";
import type { ExportSession } from "../../session-export/contracts.js";
import { SqliteProblemReportStore } from "../persistence/sqlite-problem-report-store.js";
import {
  SqliteProviderAttemptRepository,
  type ProviderAttempt,
} from "../persistence/sqlite-provider-attempts.js";
import {
  exportSessionSize,
  readExportSession,
  type ExportSessionSize,
} from "../persistence/sqlite-session-export.js";
import { rowInteger, rowNullableText, rowText } from "../persistence/row-parser.boundary.js";
import type { Pause } from "./cooperative.js";
import type { BundleDay } from "./day.js";
import { failureText } from "./failure.js";

/** A stored turn-diagnostic event and the identifiers it links. */
interface TurnDiagnosticRecord {
  readonly runId: string;
  readonly occurredAt: string;
  readonly messageId: string | null;
  readonly requestId: string | null;
  /** The event exactly as stored. */
  readonly event: unknown;
}

/** A report received that day; its contents are read only once the bundle has room for them. */
export interface StudentReportEntry extends ProblemReportSummary {
  /** The report as sent, or undefined when it was deleted since it was listed. */
  load(): Promise<string | undefined>;
}

/** Why a session listed with an incident can no longer be read. */
export const SESSION_GONE = {
  deleted: "it was deleted while the bundle was being made.",
  orphaned: "its student or class no longer exists.",
} as const;

/** A session with an incident; it is read only once the bundle has room for it. */
export interface SessionEntry {
  readonly runId: string;
  /** What reading it would cost, counted before reading anything. */
  readonly size: ExportSessionSize;
  /** The session, or why it can no longer be read (one of `SESSION_GONE`). */
  load(): ExportSession | string;
}

/** What the database holds about one day; a part that could not be read is null. */
export interface DatabaseEvidence {
  readonly reports: readonly StudentReportEntry[] | null;
  readonly turnDiagnostics: readonly TurnDiagnosticRecord[] | null;
  /** The day's turn diagnostics left out by the count or byte limit. */
  readonly omittedTurnDiagnostics: number;
  /** Stored turn diagnostics whose event could not be read. */
  readonly unreadableTurnDiagnostics: number;
  /** The day's calls, then calls of the diagnosed requests that started on another day. */
  readonly attempts: readonly ProviderAttempt[] | null;
  readonly attemptsTruncated: boolean;
  /** Diagnosed requests past the limit, whose calls of other days were not looked up. */
  readonly uncorrelatedRequests: number;
  /** Diagnosed requests with more calls than were looked up for each. */
  readonly truncatedRequests: number;
  readonly sessions: readonly SessionEntry[];
  readonly omittedSessions: number;
  /** The limits it was read with. */
  readonly limits: DatabaseEvidenceLimits;
  /** One line for each part that is missing or incomplete, and why. */
  readonly problems: readonly string[];
}

export interface DatabaseEvidenceLimits {
  readonly turnDiagnostics: number;
  /** Stored bytes of all turn diagnostics together. */
  readonly turnDiagnosticBytes: number;
  readonly attempts: number;
  /** Diagnosed requests whose calls are looked up whatever day they started. */
  readonly correlatedRequests: number;
  readonly attemptsPerRequest: number;
  readonly sessions: number;
}

/** Bounds of one day's reads; a day of a school stays far below them. */
export const DATABASE_EVIDENCE_LIMITS: DatabaseEvidenceLimits = {
  turnDiagnostics: 5_000,
  turnDiagnosticBytes: 16 * 1_048_576,
  attempts: 10_000,
  correlatedRequests: 1_000,
  attemptsPerRequest: 20,
  sessions: 50,
};

const DiagnosticLinks = z
  .object({ messageId: z.string().optional(), requestId: z.string().optional() })
  .loose();

/** The table's definition, which `ALTER TABLE … ADD COLUMN` keeps up to date. */
function tableSql(database: SqliteApplicationDatabase, name: string): string | undefined {
  const row = database.readOne("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?1", [
    name,
  ]);
  return row === undefined ? undefined : rowText(row, "sql");
}

class TooOld extends Error {}

function readReports(
  database: SqliteApplicationDatabase,
  day: BundleDay,
): readonly StudentReportEntry[] {
  if (tableSql(database, "marea_problem_reports") === undefined)
    throw new TooOld("this database is too old: it has no report table (schema below 19).");
  // The clock is only used to write, which this store never does here.
  const store = new SqliteProblemReportStore(database, systemClock);
  return store.listReceived(day.from, day.to).map((summary) => ({
    ...summary,
    load: async () => (await store.read(summary.reportId))?.json,
  }));
}

const DIAGNOSTICS = `FROM marea_run_events
  WHERE event_type = 'turn-diagnostic' AND occurred_at >= ?1 AND occurred_at < ?2`;

interface DiagnosticsRead {
  readonly records: readonly TurnDiagnosticRecord[];
  readonly omitted: number;
  readonly unreadable: number;
}

/** One stored diagnostic, or null when its event is gone or is not JSON. */
function readDiagnostic(
  database: SqliteApplicationDatabase,
  row: SqliteRow,
): TurnDiagnosticRecord | null | undefined {
  const stored = database.readOne("SELECT payload_json FROM marea_run_events WHERE event_id = ?1", [
    rowText(row, "event_id"),
  ]);
  // Deleted with its session since it was counted.
  if (stored === undefined) return undefined;
  let event: unknown;
  try {
    event = JSON.parse(rowText(stored, "payload_json"));
  } catch {
    return null;
  }
  const links = DiagnosticLinks.safeParse(event).data;
  return {
    runId: rowText(row, "run_id"),
    occurredAt: rowText(row, "occurred_at"),
    messageId: links?.messageId ?? null,
    requestId: links?.requestId ?? null,
    event,
  };
}

/**
 * The day's turn diagnostics, oldest first, chosen by the time the student's client recorded them:
 * the server keeps no time of reception. Sizes are read first, so a large event is never loaded
 * past the byte limit, and an event that is not JSON is counted and skipped.
 */
async function readTurnDiagnostics(
  database: SqliteApplicationDatabase,
  day: BundleDay,
  limits: DatabaseEvidenceLimits,
  pause: Pause,
): Promise<DiagnosticsRead> {
  const total = rowInteger(
    database.readOne(`SELECT COUNT(*) AS total ${DIAGNOSTICS}`, [day.from, day.to]) ?? {},
    "total",
  );
  const rows = database.readAll(
    `SELECT event_id, run_id, occurred_at, LENGTH(CAST(payload_json AS BLOB)) AS bytes
    ${DIAGNOSTICS} ORDER BY occurred_at, run_id, sequence LIMIT ?3`,
    [day.from, day.to, limits.turnDiagnostics],
  );
  const records: TurnDiagnosticRecord[] = [];
  let unreadable = 0;
  let bytes = 0;
  for (const row of rows) {
    bytes += rowInteger(row, "bytes");
    if (bytes > limits.turnDiagnosticBytes) break;
    await pause();
    const record = readDiagnostic(database, row);
    if (record === null) unreadable++;
    else if (record !== undefined) records.push(record);
  }
  return { records, omitted: total - records.length - unreadable, unreadable };
}

const attemptKey = (attempt: ProviderAttempt) =>
  `${attempt.ledger}\n${attempt.runId}\n${attempt.requestId}\n${String(attempt.attempt)}`;

interface AttemptsRead {
  readonly attempts: readonly ProviderAttempt[];
  readonly truncated: boolean;
  readonly uncorrelated: number;
  readonly truncatedRequests: number;
}

/**
 * The day's provider calls, and the calls of each diagnosed request whatever day they started on,
 * so a turn that failed just after midnight still finds the call that began before it.
 */
async function readAttempts(
  database: SqliteApplicationDatabase,
  day: BundleDay,
  diagnostics: readonly TurnDiagnosticRecord[] | null,
  limits: DatabaseEvidenceLimits,
  pause: Pause,
): Promise<AttemptsRead> {
  const sql = tableSql(database, "marea_usage_attempts");
  if (sql?.includes("provider_call_json") !== true)
    throw new TooOld("this database is too old: it keeps no provider calls (schema below 20).");
  const repository = new SqliteProviderAttemptRepository(database);
  const found = repository.find({ from: day.from, to: day.to }, limits.attempts);
  const known = new Set(found.attempts.map(attemptKey));
  const extra: ProviderAttempt[] = [];
  const requests = [
    ...new Map(
      diagnostics?.flatMap((record) =>
        record.requestId === null
          ? []
          : [
              [
                `${record.runId}\n${record.requestId}`,
                { runId: record.runId, requestId: record.requestId },
              ] as const,
            ],
      ) ?? [],
    ).values(),
  ];
  let truncatedRequests = 0;
  for (const { runId, requestId } of requests.slice(0, limits.correlatedRequests)) {
    await pause();
    const calls = repository.find({ runId, requestId }, limits.attemptsPerRequest);
    if (calls.truncated) truncatedRequests++;
    // A request's calls are looked up once, so only the day's calls can repeat them.
    for (const attempt of calls.attempts) if (!known.has(attemptKey(attempt))) extra.push(attempt);
  }
  return {
    attempts: [...found.attempts, ...extra],
    truncated: found.truncated,
    uncorrelated: Math.max(0, requests.length - limits.correlatedRequests),
    truncatedRequests,
  };
}

/**
 * Sessions with an incident: a turn diagnostic, a student report or a failed call of a session.
 * Class reports have no session, so their failed calls have no conversation.
 */
export function incidentRuns(
  evidence: Pick<DatabaseEvidence, "turnDiagnostics" | "reports" | "attempts">,
): readonly string[] {
  const runs = [
    ...(evidence.turnDiagnostics ?? []).map((record) => record.runId),
    ...(evidence.reports ?? []).flatMap((report) => (report.runId === null ? [] : [report.runId])),
    ...(evidence.attempts?.flatMap((attempt) =>
      attempt.ledger === "sessions" && attempt.call?.outcome === "failed" ? [attempt.runId] : [],
    ) ?? []),
  ];
  return [...new Set(runs)];
}

/** The session, or why it is gone: the run itself, or the student or class it names. */
function readSession(database: SqliteApplicationDatabase, runId: string): ExportSession | string {
  const row = database.readOne(
    `SELECT runs.*, users.display_name AS student_name, classes.display_name AS class_name
    FROM marea_runs runs LEFT JOIN marea_users users ON users.id = runs.student_id
    LEFT JOIN marea_classes classes ON classes.id = runs.class_id WHERE runs.id = ?1`,
    [runId],
  );
  if (row === undefined) return SESSION_GONE.deleted;
  if (rowNullableText(row, "student_name") === null || rowNullableText(row, "class_name") === null)
    return SESSION_GONE.orphaned;
  return readExportSession(database, row);
}

async function sessionEntries(
  database: SqliteApplicationDatabase,
  runs: readonly string[],
  problems: string[],
  pause: Pause,
): Promise<readonly SessionEntry[]> {
  const entries: SessionEntry[] = [];
  for (const runId of runs) {
    await pause();
    try {
      const size = exportSessionSize(database, runId);
      if (size === undefined) throw new Error("its size could not be counted.");
      entries.push({ runId, size, load: () => readSession(database, runId) });
    } catch (error) {
      problems.push(`Session ${runId}: ${failureText(error)}`);
    }
  }
  return entries;
}

/** Runs `read`; on failure records why and returns `fallback`. */
async function part<T>(
  problems: string[],
  name: string,
  fallback: T,
  read: () => T | Promise<T>,
): Promise<T> {
  try {
    return await read();
  } catch (error) {
    problems.push(`${name}: ${error instanceof TooOld ? error.message : failureText(error)}`);
    return fallback;
  }
}

/**
 * What the database holds about `day`, read only and in bounded steps separated by `pause`:
 * summaries and sizes now, report and session contents later, once the bundle has room for them.
 * Each part is read on its own, so a damaged or older database still yields the others and says
 * what is missing.
 */
export async function collectDatabaseEvidence(
  database: SqliteApplicationDatabase,
  day: BundleDay,
  pause: Pause,
  limits: DatabaseEvidenceLimits = DATABASE_EVIDENCE_LIMITS,
): Promise<DatabaseEvidence> {
  const problems: string[] = [];
  const reports = await part(problems, "Student problem reports", null, () =>
    readReports(database, day),
  );
  const diagnostics = await part(problems, "Turn diagnostics", null, () =>
    readTurnDiagnostics(database, day, limits, pause),
  );
  const turnDiagnostics = diagnostics?.records ?? null;
  const found = await part(problems, "Provider attempts", null, () =>
    readAttempts(database, day, turnDiagnostics, limits, pause),
  );
  const attempts = found?.attempts ?? null;
  const runs = incidentRuns({ reports, turnDiagnostics, attempts });
  return {
    reports,
    turnDiagnostics,
    omittedTurnDiagnostics: diagnostics?.omitted ?? 0,
    unreadableTurnDiagnostics: diagnostics?.unreadable ?? 0,
    attempts,
    attemptsTruncated: found?.truncated ?? false,
    uncorrelatedRequests: found?.uncorrelated ?? 0,
    truncatedRequests: found?.truncatedRequests ?? 0,
    sessions: await sessionEntries(database, runs.slice(0, limits.sessions), problems, pause),
    omittedSessions: Math.max(0, runs.length - limits.sessions),
    limits,
    problems,
  };
}
