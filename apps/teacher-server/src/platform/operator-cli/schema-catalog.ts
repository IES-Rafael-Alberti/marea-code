import {
  createAuditMigrationCatalog,
  createCriterionLevelsMigrationCatalog,
  createEducationalMigrationCatalog,
  createLearningNotesMigrationCatalog,
  createMigrationCatalog,
  createModelResponseMigrationCatalog,
  createObservabilityMigrationCatalog,
  createProfileMigrationCatalog,
  createRunClosureMigrationCatalog,
  createSkillAssignmentMigrationCatalog,
  createStudentIdentityMigrationCatalog,
  type SqliteSchemaCatalog,
} from "@marea/sqlite-storage";

/** The catalog that a stored schema version belongs to; undefined when no catalog ends there. */
export function schemaCatalogFor(version: number): SqliteSchemaCatalog | undefined {
  return new Map<number, SqliteSchemaCatalog>([
    [createMigrationCatalog().length, "application"],
    [createAuditMigrationCatalog().length, "retention-audit"],
    [createProfileMigrationCatalog().length, "dashboard-profiles"],
    [createEducationalMigrationCatalog().length, "educational-insights"],
    [createStudentIdentityMigrationCatalog().length, "student-identities"],
    [createObservabilityMigrationCatalog().length, "observability"],
    [createSkillAssignmentMigrationCatalog().length, "skill-assignments"],
    [createRunClosureMigrationCatalog().length, "run-closure"],
    [createLearningNotesMigrationCatalog().length, "learning-notes"],
    [createModelResponseMigrationCatalog().length, "model-responses"],
    [createCriterionLevelsMigrationCatalog().length, "criterion-levels"],
  ]).get(version);
}
