import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { ProblemReportEnvelopeSchema } from "@marea/protocol";
import { createProblemReportsMigrationCatalog } from "@marea/sqlite-storage/catalogs";

import { NodeSqliteTestDatabase } from "../../test-support/node-sqlite-database.boundary.js";
import type { ReceivedProblemReport } from "./contracts.js";

export const REPORT_ID = "report:0f8fad5b-d9cb-469f-a165-70867728950e";
export const OTHER_REPORT_ID = "report:1f8fad5b-d9cb-469f-a165-70867728950e";
export const CREATED_AT = "2026-12-06T09:59:00.000Z";

/** A report as a client builds it; `extra` adds or replaces top-level fields. */
export function reportJson(extra: object = {}): string {
  return JSON.stringify({
    format: "marea-problem-report",
    formatVersion: 1,
    reportId: REPORT_ID,
    createdAt: CREATED_AT,
    message: "No arranca",
    client: { version: "0.1.0-preview.53", platform: "linux-x64" },
    state: [{ path: "session.json", content: "{}" }],
    ...extra,
  });
}

export function gzip(text: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(gzipSync(Buffer.from(text, "utf8")));
}

/** A checked report ready to store, from the same JSON the HTTP route would decompress. */
export function received(
  overrides: Partial<ReceivedProblemReport> = {},
  json = reportJson(),
): ReceivedProblemReport {
  const raw = Buffer.from(json, "utf8");
  return {
    envelope: ProblemReportEnvelopeSchema.parse(JSON.parse(json)),
    clientVersion: "0.1.0-preview.53",
    clientPlatform: "linux-x64",
    compressed: gzip(json),
    rawBytes: raw.byteLength,
    sha256: createHash("sha256").update(raw).digest("hex"),
    student: null,
    remoteAddress: "192.0.2.10",
    ...overrides,
  };
}

/** A schema 19 database with two students, one of them with two active sessions. */
export function reportDatabase(): NodeSqliteTestDatabase {
  const database = new NodeSqliteTestDatabase();
  for (const migration of createProblemReportsMigrationCatalog())
    for (const statement of migration.statements) database.executeScript(statement);
  database.executeScript(`
    INSERT INTO marea_classes VALUES ('class:one', 'one', 'One');
    INSERT INTO marea_users VALUES
      ('s1', 's1', 'hash', 'student', 'Student One', 'class:one'),
      ('s2', 's2', 'hash', 'student', 'Student Two', 'class:one');
    INSERT INTO marea_run_snapshots VALUES ('snapshot:1', '{}', '{}', '${CREATED_AT}');
    INSERT INTO marea_runs (id, student_id, class_id, snapshot_id, client_session_id,
      project_display_name, state, opened_at) VALUES
      ('run:old', 's1', 'class:one', 'snapshot:1', 'c1', 'P', 'active', '${CREATED_AT}'),
      ('run:new', 's1', 'class:one', 'snapshot:1', 'c2', 'P', 'active', '${CREATED_AT}'),
      ('run:tie', 's1', 'class:one', 'snapshot:1', 'c3', 'P', 'active', '${CREATED_AT}');
    INSERT INTO marea_active_runs VALUES
      ('run:old', 's1', 'class:one', 'P', '${CREATED_AT}', '2026-12-06T09:00:00.000Z', 0, 0),
      ('run:tie', 's1', 'class:one', 'P', '${CREATED_AT}', '2026-12-06T09:30:00.000Z', 0, 0),
      ('run:new', 's1', 'class:one', 'P', '${CREATED_AT}', '2026-12-06T09:30:00.000Z', 0, 0);
  `);
  return database;
}
