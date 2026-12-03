import { afterEach, describe, expect, it } from "vitest";

import { governanceDatabase } from "../test-support/governance-database.fixture.js";
import { migrateDatabase, verifyDatabase } from "./database-schema.js";
import { createLearningNotesMigrationCatalog } from "./learning-notes-migration-catalog.js";
import { parseMigrationCatalog } from "./migration-catalog.boundary.js";
import { createModelResponseMigrationCatalog } from "./model-response-migration-catalog.js";

const opened: ReturnType<typeof governanceDatabase>[] = [];
afterEach(() => {
  for (const f of opened.splice(0)) f.close();
});
function database() {
  const f = governanceDatabase(8);
  opened.push(f);
  return f;
}

const NOW = "2026-12-03T10:00:00.000Z";

describe("model response schema 17", () => {
  it("adds one column to both attempt tables and leaves published migrations and other objects unchanged", () => {
    const catalog = createModelResponseMigrationCatalog();
    const previous = createLearningNotesMigrationCatalog();
    expect(catalog).toHaveLength(17);
    expect(catalog.slice(0, 16)).toEqual(previous);
    expect(catalog[16]).toMatchObject({
      version: 17,
      name: "model_response_origin",
      statements: [
        "ALTER TABLE marea_usage_attempts ADD COLUMN response_json TEXT",
        "ALTER TABLE marea_educational_usage_attempts ADD COLUMN response_json TEXT",
      ],
    });
    const before = previous[15]?.schemaAfter ?? [];
    const changed = (catalog[16]?.schemaAfter ?? []).filter(
      (object, index) => object.sql !== before[index]?.sql,
    );
    expect(catalog[16]?.schemaAfter).toHaveLength(before.length);
    expect(changed.map((object) => object.name)).toEqual([
      "marea_educational_usage_attempts",
      "marea_usage_attempts",
    ]);
    expect(parseMigrationCatalog(catalog)).toEqual(catalog);
  });

  it("keeps the calls of an existing database, with an unknown origin", () => {
    const f = database();
    migrateDatabase(f.port, createLearningNotesMigrationCatalog());
    f.database.exec(`
      INSERT INTO marea_classes VALUES ('class-1', 'seed-1', 'One');
      INSERT INTO marea_users VALUES ('student-1', 'student-1', 'hash', 'student', 'Student', 'class-1');
      INSERT INTO marea_run_snapshots VALUES ('snapshot-1', '{}', '{}', '${NOW}');
      INSERT INTO marea_runs (id, student_id, class_id, snapshot_id, client_session_id, project_display_name, state, opened_at)
        VALUES ('run-1', 'student-1', 'class-1', 'snapshot-1', 'c1', 'P', 'closed', '${NOW}');
      INSERT INTO marea_usage_accounts VALUES ('run-1', 'tutoring', '{}', '${NOW}');
      INSERT INTO marea_usage_attempts VALUES
        ('attempt-1', 'run-1', 'tutoring', 'request-1', 1, 'settled', 5, 7, 12, '${NOW}', '${NOW}');
    `);
    const catalog = createModelResponseMigrationCatalog();
    expect(migrateDatabase(f.port, catalog).version).toBe(17);
    expect(verifyDatabase(f.port, catalog).version).toBe(17);
    expect(f.port.readAll("SELECT id, state, response_json FROM marea_usage_attempts")).toEqual([
      { id: "attempt-1", state: "settled", response_json: null },
    ]);
  });

  it("starts fresh databases on schema 17", () => {
    const f = database();
    const catalog = createModelResponseMigrationCatalog();
    expect(migrateDatabase(f.port, catalog).version).toBe(17);
    expect(verifyDatabase(f.port, catalog).version).toBe(17);
  });
});
