import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { governanceDatabase } from "../test-support/governance-database.fixture.js";
import { migrateDatabase, verifyDatabase } from "./database-schema.js";
import { parseMigrationCatalog } from "./migration-catalog.boundary.js";
import { createProblemReportsMigrationCatalog } from "./problem-reports-migration-catalog.js";
import { createProviderCallMigrationCatalog } from "./provider-call-migration-catalog.js";

let f: ReturnType<typeof governanceDatabase>;
beforeEach(() => {
  f = governanceDatabase(8);
});
afterEach(() => {
  f.close();
});

const NOW = "2026-12-06T10:00:00.000Z";
const previous = createProblemReportsMigrationCatalog();
const version = 20;

describe("provider call schema 20", () => {
  it("follows the problem reports schema 19", () => {
    expect(previous).toHaveLength(19);
    expect(previous.at(-1)?.name).toBe("problem_reports");
  });

  it("adds one column and one start index to both attempt tables and keeps published migrations", () => {
    const catalog = createProviderCallMigrationCatalog();
    expect(catalog).toHaveLength(version);
    expect(catalog.slice(0, previous.length)).toEqual(previous);
    expect(catalog[version - 1]).toMatchObject({
      version,
      name: "provider_call_references",
      statements: [
        "ALTER TABLE marea_usage_attempts ADD COLUMN provider_call_json TEXT",
        "ALTER TABLE marea_educational_usage_attempts ADD COLUMN provider_call_json TEXT",
        "CREATE INDEX marea_usage_attempts_started ON marea_usage_attempts (created_at)",
        "CREATE INDEX marea_educational_usage_attempts_started ON marea_educational_usage_attempts (created_at)",
      ],
    });
    const before = new Map(previous.at(-1)?.schemaAfter.map((entry) => [entry.name, entry.sql]));
    const after = catalog.at(-1)?.schemaAfter ?? [];
    expect(after).toHaveLength(before.size + 2);
    const changed = after.filter((entry) => entry.sql !== before.get(entry.name));
    expect(changed.map(({ name, type, tableName }) => [name, type, tableName])).toEqual([
      ["marea_educational_usage_attempts_started", "index", "marea_educational_usage_attempts"],
      ["marea_usage_attempts_started", "index", "marea_usage_attempts"],
      ["marea_educational_usage_attempts", "table", "marea_educational_usage_attempts"],
      ["marea_usage_attempts", "table", "marea_usage_attempts"],
    ]);
    expect(changed[3]?.sql).toContain("response_json TEXT, provider_call_json TEXT");
    expect(parseMigrationCatalog(catalog)).toEqual(catalog);
  });

  it("upgrades a schema 19 database, keeping its attempts and reports, with no recorded call", () => {
    migrateDatabase(f.port, previous);
    f.database.exec(`
      INSERT INTO marea_classes VALUES ('class-1', 'seed-1', 'One');
      INSERT INTO marea_users VALUES ('student-1', 'student-1', 'hash', 'student', 'Student', 'class-1');
      INSERT INTO marea_run_snapshots VALUES ('snapshot-1', '{}', '{}', '${NOW}');
      INSERT INTO marea_runs (id, student_id, class_id, snapshot_id, client_session_id, project_display_name, state, opened_at)
        VALUES ('run-1', 'student-1', 'class-1', 'snapshot-1', 'c1', 'P', 'closed', '${NOW}');
      INSERT INTO marea_usage_accounts VALUES ('run-1', 'tutoring', '{}', '${NOW}');
      INSERT INTO marea_usage_attempts VALUES
        ('attempt-1', 'run-1', 'tutoring', 'request-1', 1, 'settled', 5, 7, 12, '${NOW}', '${NOW}', NULL);
      INSERT INTO marea_problem_reports (report_id, received_at, created_at, student_id, compressed_bytes, raw_bytes, content_sha256, report)
        VALUES ('report:1', '${NOW}', '${NOW}', 'student-1', 1, 2, '${"a".repeat(64)}', X'00');
    `);
    const catalog = createProviderCallMigrationCatalog();
    expect(migrateDatabase(f.port, catalog).version).toBe(version);
    expect(verifyDatabase(f.port, catalog).version).toBe(version);
    expect(
      f.port.readAll("SELECT id, state, provider_call_json FROM marea_usage_attempts"),
    ).toEqual([{ id: "attempt-1", state: "settled", provider_call_json: null }]);
    expect(f.port.readAll("SELECT report_id, raw_bytes FROM marea_problem_reports")).toEqual([
      { report_id: "report:1", raw_bytes: 2n },
    ]);
  });

  it("starts fresh databases on the new schema", () => {
    const catalog = createProviderCallMigrationCatalog();
    expect(migrateDatabase(f.port, catalog).version).toBe(version);
    expect(verifyDatabase(f.port, catalog).version).toBe(version);
  });
});
