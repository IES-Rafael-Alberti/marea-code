import { createLearningNotesMigrationCatalog } from "./learning-notes-migration-catalog.js";
import { calculateMigrationChecksum, validateKnownMigrationCatalog } from "./migration-catalog.js";
import { withColumn } from "./student-identity-schema.js";

const RESPONSE_COLUMN = "response_json TEXT";

/**
 * Schema 17 records who answered each model call: the provider a router chose, the exact model
 * version and why the answer ended. Earlier calls keep it null; nothing is rewritten.
 */
export function createModelResponseMigrationCatalog() {
  const base = createLearningNotesMigrationCatalog();
  const previous = base.reduce((_, migration) => migration);
  const migration = {
    name: "model_response_origin",
    version: 17,
    // Only the two attempt tables declare settled_at: sessions and evaluations, and class reports.
    schemaAfter: previous.schemaAfter.map((entry) =>
      withColumn(entry, "settled_at TEXT", RESPONSE_COLUMN),
    ),
    statements: [
      `ALTER TABLE marea_usage_attempts ADD COLUMN ${RESPONSE_COLUMN}`,
      `ALTER TABLE marea_educational_usage_attempts ADD COLUMN ${RESPONSE_COLUMN}`,
    ],
  };
  return validateKnownMigrationCatalog([
    ...base,
    { ...migration, checksum: calculateMigrationChecksum(migration) },
  ]);
}
