import { afterEach, describe, expect, it } from "vitest";

import { governanceDatabase } from "../test-support/governance-database.fixture.js";
import { createCriterionLevelsMigrationCatalog } from "./criterion-levels-migration-catalog.js";
import { migrateDatabase, verifyDatabase } from "./database-schema.js";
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

describe("criterion levels schema 18", () => {
  it("changes only the level limit and leaves published migrations unchanged", () => {
    const catalog = createCriterionLevelsMigrationCatalog();
    const previous = createModelResponseMigrationCatalog();
    expect(catalog).toHaveLength(18);
    expect(catalog.slice(0, 17)).toEqual(previous);
    expect(catalog[17]).toMatchObject({ version: 18, name: "free_criterion_levels" });
    const before = previous[16]?.schemaAfter ?? [];
    const after = catalog[17]?.schemaAfter ?? [];
    expect(after).toHaveLength(before.length);
    const changed = after.filter((object, index) => object.sql !== before[index]?.sql);
    expect(changed.map((object) => object.name)).toEqual(["marea_learning_progress"]);
    expect(changed[0]?.sql).toContain("level INTEGER NOT NULL CHECK(level >= 0),");
    expect(parseMigrationCatalog(catalog)).toEqual(catalog);
  });

  it("keeps every row in order and then accepts higher levels", () => {
    const f = database();
    migrateDatabase(f.port, createModelResponseMigrationCatalog());
    f.database.exec(`
      INSERT INTO marea_classes VALUES ('class-1', 'seed-1', 'One');
      INSERT INTO marea_users VALUES ('student-1', 'student-1', 'hash', 'student', 'Student', 'class-1');
      INSERT INTO marea_run_snapshots VALUES ('snapshot-1', '{}', '{}', '${NOW}');
      INSERT INTO marea_runs (id, student_id, class_id, snapshot_id, client_session_id, project_display_name, state, opened_at)
        VALUES ('run-1', 'student-1', 'class-1', 'snapshot-1', 'c1', 'P', 'closed', '${NOW}');
      INSERT INTO marea_learning_progress (class_id, student_id, criterion_key, definition_json, level, epoch, revision, memory, memory_run_id) VALUES
        ('class-1', 'student-1', 'z-first', '{"code":"C1"}', 4, 2, 'r1', 'A reviewed note', 'run-1'),
        ('class-1', 'student-1', 'a-second', '{"code":"C2"}', 0, 0, 'r2', '', NULL);
    `);
    const rows = () =>
      f.port.readAll("SELECT rowid AS position, * FROM marea_learning_progress ORDER BY rowid");
    const before = rows();
    expect(before).toHaveLength(2);
    const catalog = createCriterionLevelsMigrationCatalog();
    expect(migrateDatabase(f.port, catalog).version).toBe(18);
    expect(verifyDatabase(f.port, catalog).version).toBe(18);
    expect(rows()).toEqual(before);
    f.port.execute(
      "UPDATE marea_learning_progress SET level = 256 WHERE criterion_key = 'z-first'",
    );
    expect(() => {
      f.port.execute("UPDATE marea_learning_progress SET level = -1");
    }).toThrow();
    // References still work: deleting the run clears it and deleting the student removes the rows.
    f.port.execute("DELETE FROM marea_runs WHERE id = 'run-1'");
    expect(rows()[0]).toMatchObject({ memory: "A reviewed note", memory_run_id: null });
    f.port.execute("DELETE FROM marea_users WHERE id = 'student-1'");
    expect(rows()).toEqual([]);
  });

  it("starts fresh databases on schema 18", () => {
    const f = database();
    const catalog = createCriterionLevelsMigrationCatalog();
    expect(migrateDatabase(f.port, catalog).version).toBe(18);
    expect(verifyDatabase(f.port, catalog).version).toBe(18);
  });
});
