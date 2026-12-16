import { extendMigrationCatalog } from "./extend-migration-catalog.js";
import type { SchemaObjectDefinition } from "./migration-catalog.js";
import { createProviderCallMigrationCatalog } from "./provider-call-migration-catalog.js";

/**
 * One invitation code per class that several students may use to create their own accounts.
 * The code is kept readable so the teacher can always see it; `used` only grows, inside the
 * enrolment transaction, and never passes `capacity`. A class has at most one active code;
 * replaced or disabled codes stay inactive so they are never handed out again. Only teachers
 * write codes and teacher accounts are never deleted, so the authorship references never block
 * a deletion.
 */
const objects: readonly SchemaObjectDefinition[] = [
  {
    name: "marea_class_invitation_codes",
    sql: `CREATE TABLE marea_class_invitation_codes (
      code TEXT PRIMARY KEY,
      class_id TEXT NOT NULL REFERENCES marea_governance_classes(class_id),
      capacity INTEGER NOT NULL CHECK (capacity BETWEEN 1 AND 1000),
      used INTEGER NOT NULL CHECK (used BETWEEN 0 AND capacity),
      active INTEGER NOT NULL CHECK (active IN (0, 1)),
      created_by TEXT NOT NULL REFERENCES marea_users(id),
      created_at TEXT NOT NULL,
      updated_by TEXT NOT NULL REFERENCES marea_users(id),
      updated_at TEXT NOT NULL
    ) STRICT`,
    tableName: "marea_class_invitation_codes",
    type: "table",
  },
  {
    name: "marea_class_invitation_codes_active",
    sql: "CREATE UNIQUE INDEX marea_class_invitation_codes_active ON marea_class_invitation_codes(class_id) WHERE active = 1",
    tableName: "marea_class_invitation_codes",
    type: "index",
  },
];

/** Schema 21 stores each class's shared invitation code. */
export function createClassInvitationsMigrationCatalog() {
  return extendMigrationCatalog(
    createProviderCallMigrationCatalog(),
    21,
    "class_invitation_codes",
    objects,
  );
}
