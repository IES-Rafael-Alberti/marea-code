import { compareMigrationText } from "./audit-migration-catalog.js";
import { createProblemReportsMigrationCatalog } from "./problem-reports-migration-catalog.js";
import { calculateMigrationChecksum, validateKnownMigrationCatalog } from "./migration-catalog.js";
import { withColumn } from "./student-identity-schema.js";

const CALL_COLUMN = "provider_call_json TEXT";
const TABLES = ["marea_usage_attempts", "marea_educational_usage_attempts"] as const;

function startedIndex(table: (typeof TABLES)[number]) {
  const name = `${table}_started`;
  return {
    name,
    sql: `CREATE INDEX ${name} ON ${table} (created_at)`,
    tableName: table,
    type: "index" as const,
  };
}

/**
 * Schema 20 keeps, for every provider attempt, the provider plugin and model it went to, how it
 * ended and the provider's own identifiers of the call (OpenRouter's `gen-…`), so a problem
 * report can be matched to the provider's logs. Attempts are found by when they started.
 * Earlier attempts keep it null; nothing is rewritten. The row is the existing usage attempt, so
 * it is deleted with its session exactly like the attempt's usage.
 */
export function createProviderCallMigrationCatalog() {
  const base = createProblemReportsMigrationCatalog();
  const previous = base.reduce((_, migration) => migration);
  const indexes = TABLES.map(startedIndex);
  const migration = {
    name: "provider_call_references",
    version: base.length + 1,
    // Only the two attempt tables declare response_json: sessions and class reports.
    schemaAfter: [
      ...previous.schemaAfter.map((entry) => withColumn(entry, "response_json TEXT", CALL_COLUMN)),
      ...indexes,
    ].sort((a, b) => compareMigrationText(a.type, b.type) || compareMigrationText(a.name, b.name)),
    statements: [
      ...TABLES.map((table) => `ALTER TABLE ${table} ADD COLUMN ${CALL_COLUMN}`),
      ...indexes.map(({ sql }) => sql),
    ],
  };
  return validateKnownMigrationCatalog([
    ...base,
    { ...migration, checksum: calculateMigrationChecksum(migration) },
  ]);
}
