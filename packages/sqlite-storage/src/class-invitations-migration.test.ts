import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { governanceDatabase } from "../test-support/governance-database.fixture.js";
import { createClassInvitationsMigrationCatalog } from "./class-invitations-migration-catalog.js";
import { migrateDatabase, verifyDatabase } from "./database-schema.js";
import { parseMigrationCatalog } from "./migration-catalog.boundary.js";
import { createProviderCallMigrationCatalog } from "./provider-call-migration-catalog.js";

let db: ReturnType<typeof governanceDatabase>;
beforeEach(() => {
  db = governanceDatabase(8);
});
afterEach(() => {
  db.close();
});

const NOW = "2026-12-16T10:00:00.000Z";
const previous = createProviderCallMigrationCatalog();

function insert(code: string, values: { capacity?: number; used?: number; active?: number }) {
  db.port.execute(
    `INSERT INTO marea_class_invitation_codes
      (code, class_id, capacity, used, active, created_by, created_at, updated_by, updated_at)
      VALUES (?1, 'class-1', ?2, ?3, ?4, 'teacher-1', ?5, 'teacher-1', ?5)`,
    [code, values.capacity ?? 30, values.used ?? 0, values.active ?? 1, NOW],
  );
}

describe("class invitation codes schema 21", () => {
  it("adds only the code table and its active index after the published migrations", () => {
    const catalog = createClassInvitationsMigrationCatalog();
    expect(catalog).toHaveLength(21);
    expect(catalog.slice(0, 20)).toEqual(previous);
    expect(catalog[20]).toMatchObject({ version: 21, name: "class_invitation_codes" });
    const added = (catalog[20]?.schemaAfter ?? []).filter(
      (object) => !(previous[19]?.schemaAfter ?? []).some((old) => old.name === object.name),
    );
    expect(added.map(({ name, type }) => `${type}:${name}`)).toEqual([
      "index:marea_class_invitation_codes_active",
      "table:marea_class_invitation_codes",
    ]);
    expect(catalog[20]?.statements).toHaveLength(2);
    expect(parseMigrationCatalog(catalog)).toEqual(catalog);
  });

  it("upgrades schema 20 and keeps one active, bounded code per governed class", () => {
    migrateDatabase(db.port, previous);
    const catalog = createClassInvitationsMigrationCatalog();
    expect(migrateDatabase(db.port, catalog).version).toBe(21);
    expect(verifyDatabase(db.port, catalog).version).toBe(21);
    db.database.exec(`
      INSERT INTO marea_classes VALUES ('class-1', 'seed-1', 'One');
      INSERT INTO marea_classes VALUES ('class-2', 'seed-2', 'Two');
      INSERT INTO marea_users VALUES ('teacher-1', 'teacher-1', 'hash', 'teacher', 'Teacher', NULL);
      INSERT INTO marea_centers VALUES ('center-1', 'Center', 'v', '${NOW}', '${NOW}');
      INSERT INTO marea_governance_classes VALUES ('class-1', 'center-1', 'v', '${NOW}', '${NOW}');
    `);
    insert("AAAA-BBBB-CCCC", { capacity: 2, used: 2 });
    insert("DDDD-EEEE-FFFF", { active: 0 });
    insert("GGGG-HHHH-JJJJ", { active: 0, capacity: 1000 });
    for (const invalid of [
      () => {
        insert("KKKK-MMMM-NNNN", {});
      },
      () => {
        insert("AAAA-BBBB-CCCC", { active: 0 });
      },
      () => {
        insert("PPPP-QQQQ-RRRR", { active: 0, capacity: 2, used: 3 });
      },
      () => {
        insert("PPPP-QQQQ-RRRR", { active: 0, used: -1 });
      },
      () => {
        insert("PPPP-QQQQ-RRRR", { active: 0, capacity: 0 });
      },
      () => {
        insert("PPPP-QQQQ-RRRR", { active: 0, capacity: 1001 });
      },
      () => {
        insert("PPPP-QQQQ-RRRR", { active: 2 });
      },
    ])
      expect(invalid).toThrow();
    expect(() => {
      db.port.execute(
        "UPDATE marea_class_invitation_codes SET used = used + 1 WHERE code = 'AAAA-BBBB-CCCC'",
      );
    }).toThrow();
    expect(() => {
      db.port.execute(
        `INSERT INTO marea_class_invitation_codes VALUES
          ('SSSS-TTTT-UUUU', 'class-2', 1, 0, 1, 'teacher-1', '${NOW}', 'teacher-1', '${NOW}')`,
      );
    }).toThrow();
    expect(
      db.port.readAll(
        "SELECT code, used FROM marea_class_invitation_codes WHERE class_id = 'class-1' AND active = 1",
      ),
    ).toEqual([{ code: "AAAA-BBBB-CCCC", used: 2n }]);
  });

  it("starts fresh databases on schema 21", () => {
    const catalog = createClassInvitationsMigrationCatalog();
    expect(migrateDatabase(db.port, catalog).version).toBe(21);
    expect(verifyDatabase(db.port, catalog).version).toBe(21);
  });
});
