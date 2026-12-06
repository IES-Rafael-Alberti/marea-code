import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { governanceDatabase } from "../test-support/governance-database.fixture.js";
import { createCriterionLevelsMigrationCatalog } from "./criterion-levels-migration-catalog.js";
import { migrateDatabase, verifyDatabase } from "./database-schema.js";
import { parseMigrationCatalog } from "./migration-catalog.boundary.js";
import { createProblemReportsMigrationCatalog } from "./problem-reports-migration-catalog.js";

let f: ReturnType<typeof governanceDatabase>;
beforeEach(() => {
  f = governanceDatabase(8);
});
afterEach(() => {
  f.close();
});

const NOW = "2026-12-06T10:00:00.000Z";
const DIGEST = "a".repeat(64);

function insert(id: string, studentId: string | null, bytes = 3) {
  f.port.execute(
    `INSERT INTO marea_problem_reports (report_id, received_at, created_at, student_id,
      compressed_bytes, raw_bytes, content_sha256, report) VALUES (?1, ?2, ?2, ?3, ?4, 9, ?5, ?6)`,
    [id, NOW, studentId, bytes, DIGEST, new Uint8Array([1, 2, 3])],
  );
}

describe("problem reports schema 19", () => {
  it("adds only the report table and its index after the published migrations", () => {
    const catalog = createProblemReportsMigrationCatalog();
    const previous = createCriterionLevelsMigrationCatalog();
    expect(catalog).toHaveLength(19);
    expect(catalog.slice(0, 18)).toEqual(previous);
    // Schema 18's published checksum stays byte-for-byte the same.
    expect(catalog[17]?.checksum).toBe(
      "c7489f18e52f13deb39f98d01ab116b97fb502a08c63fd7f9d05f486f00fc55b",
    );
    expect(catalog[18]).toMatchObject({ version: 19, name: "problem_reports" });
    const added = (catalog[18]?.schemaAfter ?? []).filter(
      (object) => !(previous[17]?.schemaAfter ?? []).some((old) => old.name === object.name),
    );
    expect(added.map(({ name, type }) => `${type}:${name}`)).toEqual([
      "index:marea_problem_reports_received",
      "table:marea_problem_reports",
    ]);
    expect(catalog[18]?.statements).toHaveLength(2);
    expect(parseMigrationCatalog(catalog)).toEqual(catalog);
  });

  it("upgrades schema 18, checks sizes and deletes a student's reports with the account", () => {
    migrateDatabase(f.port, createCriterionLevelsMigrationCatalog());
    const catalog = createProblemReportsMigrationCatalog();
    expect(migrateDatabase(f.port, catalog).version).toBe(19);
    expect(verifyDatabase(f.port, catalog).version).toBe(19);
    f.database.exec(`
      INSERT INTO marea_classes VALUES ('class-1', 'seed-1', 'One');
      INSERT INTO marea_users VALUES ('student-1', 'student-1', 'hash', 'student', 'Student', 'class-1');
    `);
    insert("report:a", "student-1");
    insert("report:b", null);
    expect(() => {
      insert("report:c", null, 4);
    }).toThrow();
    expect(() => {
      insert("report:d", "missing");
    }).toThrow();
    f.port.execute("DELETE FROM marea_users WHERE id = 'student-1'");
    expect(f.port.readAll("SELECT report_id FROM marea_problem_reports")).toEqual([
      { report_id: "report:b" },
    ]);
  });

  it("starts fresh databases on schema 19", () => {
    const catalog = createProblemReportsMigrationCatalog();
    expect(migrateDatabase(f.port, catalog).version).toBe(19);
    expect(verifyDatabase(f.port, catalog).version).toBe(19);
  });
});
