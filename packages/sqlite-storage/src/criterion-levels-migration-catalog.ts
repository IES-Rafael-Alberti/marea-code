import { calculateMigrationChecksum, validateKnownMigrationCatalog } from "./migration-catalog.js";
import { createModelResponseMigrationCatalog } from "./model-response-migration-catalog.js";

const TABLE = "marea_learning_progress";
const COPY = "criterion_levels_copy";

/**
 * Schema 18 lets a skill define its own number of levels: the stored level is no longer limited
 * to 4. SQLite cannot alter a CHECK, so the table is rebuilt with the same rows in the same order.
 */
export function createCriterionLevelsMigrationCatalog() {
  const base = createModelResponseMigrationCatalog();
  const previous = base.reduce((_, migration) => migration);
  // Only the progress table has this limit, so every other entry stays the same.
  const schemaAfter = previous.schemaAfter.map((entry) => ({
    ...entry,
    sql: entry.sql.replace("CHECK(level BETWEEN 0 AND 4)", "CHECK(level >= 0)"),
  }));
  const migration = {
    name: "free_criterion_levels",
    version: 18,
    schemaAfter,
    statements: [
      `CREATE TEMP TABLE ${COPY} AS SELECT * FROM ${TABLE} ORDER BY rowid`,
      `DROP TABLE ${TABLE}`,
      ...schemaAfter.filter(({ name }) => name === TABLE).map(({ sql }) => sql),
      `INSERT INTO ${TABLE} SELECT * FROM ${COPY} ORDER BY rowid`,
      `DROP TABLE ${COPY}`,
    ],
  };
  return validateKnownMigrationCatalog([
    ...base,
    { ...migration, checksum: calculateMigrationChecksum(migration) },
  ]);
}
