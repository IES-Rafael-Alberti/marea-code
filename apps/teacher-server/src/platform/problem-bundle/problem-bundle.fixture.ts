import { inflateRawSync } from "node:zlib";

import { createProviderCallMigrationCatalog } from "@marea/sqlite-storage/catalogs";

import { NodeSqliteTestDatabase } from "../../../test-support/node-sqlite-database.boundary.js";
import { received, reportJson } from "../../problem-reports/problem-reports.fixture.js";
import { id, numbered } from "../persistence/problem-report-store.fixture.js";
import { SqliteProblemReportStore } from "../persistence/sqlite-problem-report-store.js";
import type { Pause } from "./cooperative.js";
import type { BundleDay } from "./day.js";

export const DAY: BundleDay = {
  day: "2026-12-06",
  zone: "Europe/Madrid",
  from: "2026-12-05T23:00:00.000Z",
  to: "2026-12-06T23:00:00.000Z",
};
const AT = "2026-12-06T10:00:00.000Z";

/** A pause that never lets anything else run, for tests that do not count pauses. */
export const noPause: Pause = () => Promise.resolve();

/** Every secret the evidence database, the log and the teacher's message plant somewhere. */
export const PLANTED_SECRETS = [
  "leaked-token",
  "sk-or-v1-plantedkey001",
  "planted-escaped",
  "planted-quoted",
  "planted-bare",
  "planted-basic1",
  "planted-r2-token1",
  "sk-plantedfailure01",
  "planted-chat-pw",
] as const;

/** A stored turn-diagnostic event of `runId`, as the student's client sends it. */
export function diagnostic(sequence: number, occurredAt: string, requestId?: string) {
  return {
    eventType: "turn-diagnostic",
    eventId: `event:diagnostic:${String(sequence)}`,
    sequence,
    occurredAt,
    messageId: `message:${String(sequence)}`,
    category: "provider",
    retryable: false,
    exception: { name: "Error", message: "Bearer leaked-token" },
    causes: [],
    stack: "Error: boom",
    ...(requestId === undefined ? {} : { requestId }),
    client: { version: "0.1.0-preview.53", platform: "linux-x64" },
  };
}

export const FAILED_CALL = {
  providerId: "openrouter",
  model: "vendor/model",
  outcome: "failed",
  failure: { code: "provider", message: "Upstream error, key sk-plantedfailure01" },
  references: [{ provider: "openrouter", id: "gen-failed" }],
};

function insertEvent(database: NodeSqliteTestDatabase, runId: string, event: object) {
  const value = event as {
    eventId: string;
    sequence: number;
    occurredAt: string;
    eventType: string;
  };
  database.execute(
    `INSERT INTO marea_run_events (event_id, run_id, sequence, occurred_at, event_type, payload_json)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    [
      value.eventId,
      runId,
      value.sequence,
      value.occurredAt,
      value.eventType,
      JSON.stringify(event),
    ],
  );
}

function insertAttempt(
  database: NodeSqliteTestDatabase,
  values: { id: string; runId: string; requestId: string; startedAt: string; call: object | null },
) {
  database.execute(
    `INSERT INTO marea_usage_attempts (id, run_id, purpose, request_id, attempt, state,
      input_tokens, output_tokens, cost_units, created_at, settled_at, response_json, provider_call_json)
    VALUES (?1, ?2, 'tutoring', ?3, 1, 'settled', 4, 5, 9, ?4, ?4, NULL, ?5)`,
    [
      values.id,
      values.runId,
      values.requestId,
      values.startedAt,
      values.call === null ? null : JSON.stringify(values.call),
    ],
  );
}

/** The members of a zip made by `deflatedZip`, by name. */
export function unzip(bytes: Uint8Array): ReadonlyMap<string, string> {
  const zip = Buffer.from(bytes);
  const members = new Map<string, string>();
  let offset = 0;
  while (zip.readUInt32LE(offset) === 0x04034b50) {
    const compressed = zip.readUInt32LE(offset + 18);
    const nameLength = zip.readUInt16LE(offset + 26);
    const start = offset + 30 + nameLength + zip.readUInt16LE(offset + 28);
    members.set(
      zip.subarray(offset + 30, offset + 30 + nameLength).toString(),
      inflateRawSync(zip.subarray(start, start + compressed)).toString(),
    );
    offset = start + compressed;
  }
  return members;
}

/**
 * A schema 20 database with one day of incidents: `run:diag` has a turn diagnostic and the
 * failed provider call of the same request, `run:report` the active run of a student who sent a
 * report, `run:failed` another failed call, and `run:quiet` only things outside the day.
 */
export function evidenceDatabase(path?: string): NodeSqliteTestDatabase {
  const database = new NodeSqliteTestDatabase(path);
  for (const migration of createProviderCallMigrationCatalog())
    for (const statement of migration.statements) database.executeScript(statement);
  database.executeScript(`
    INSERT INTO marea_classes VALUES ('class:one', 'one', 'One');
    INSERT INTO marea_users VALUES
      ('s1', 's1', 'hash', 'student', 'Ana', 'class:one'),
      ('s2', 's2', 'hash', 'student', 'Ben', 'class:one');
    INSERT INTO marea_run_snapshots VALUES ('snapshot:1', '{}', '{}', '${AT}');
    INSERT INTO marea_runs (id, student_id, class_id, snapshot_id, client_session_id,
      project_display_name, state, opened_at) VALUES
      ('run:diag', 's1', 'class:one', 'snapshot:1', 'c1', 'P', 'active', '${AT}'),
      ('run:report', 's2', 'class:one', 'snapshot:1', 'c2', 'P', 'active', '${AT}'),
      ('run:failed', 's1', 'class:one', 'snapshot:1', 'c3', 'P', 'active', '${AT}'),
      ('run:quiet', 's2', 'class:one', 'snapshot:1', 'c4', 'P', 'closed', '${AT}');
    INSERT INTO marea_active_runs VALUES
      ('run:report', 's2', 'class:one', 'P', '${AT}', '${AT}', 0, 0);
    INSERT INTO marea_usage_accounts VALUES
      ('run:diag', 'tutoring', '{"costUnit":"credits"}', '${AT}'),
      ('run:failed', 'tutoring', '{"costUnit":"credits"}', '${AT}'),
      ('run:quiet', 'tutoring', '{"costUnit":"credits"}', '${AT}');
  `);
  insertEvent(database, "run:diag", {
    eventType: "student-message",
    eventId: "event:message:1",
    sequence: 1,
    occurredAt: AT,
    content: "hola, my password: planted-chat-pw",
  });
  insertEvent(database, "run:diag", diagnostic(2, "2026-12-06T10:01:00.000Z", "request:diag"));
  insertEvent(database, "run:quiet", diagnostic(1, "2026-12-06T23:00:00.000Z"));
  insertAttempt(database, {
    id: "a1",
    runId: "run:diag",
    requestId: "request:diag",
    startedAt: "2026-12-06T10:00:30.000Z",
    call: FAILED_CALL,
  });
  insertAttempt(database, {
    id: "a2",
    runId: "run:failed",
    requestId: "request:failed",
    startedAt: "2026-12-06T12:00:00.000Z",
    call: FAILED_CALL,
  });
  insertAttempt(database, {
    id: "a3",
    runId: "run:quiet",
    requestId: "request:ok",
    startedAt: "2026-12-06T12:30:00.000Z",
    call: { ...FAILED_CALL, outcome: "completed", failure: null },
  });
  insertAttempt(database, {
    id: "a4",
    runId: "run:quiet",
    requestId: "request:late",
    startedAt: "2026-12-07T00:00:00.000Z",
    call: FAILED_CALL,
  });
  const store = new SqliteProblemReportStore(database, { now: () => "2026-12-06T11:00:00.000Z" });
  store.receive(
    received(
      { student: { userId: "s2", classId: "class:one" } },
      reportJson({
        reportId: id(1),
        env: 'OPENROUTER_API_KEY="sk-or-v1-plantedkey001" API_KEY="planted-escaped" PASSWORD=planted-bare',
        notes: "token: planted-quoted",
        headers: { authorization: "Basic planted-basic1" },
      }),
    ),
  );
  store.receive(numbered(2, {}, "Bearer planted-r2-token1"));
  return database;
}
