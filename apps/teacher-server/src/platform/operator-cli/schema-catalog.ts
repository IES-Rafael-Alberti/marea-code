import {
  createAuditMigrationCatalog,
  createCriterionLevelsMigrationCatalog,
  createEducationalMigrationCatalog,
  createLearningNotesMigrationCatalog,
  createMigrationCatalog,
  createModelResponseMigrationCatalog,
  createObservabilityMigrationCatalog,
  createProblemReportsMigrationCatalog,
  createProviderCallMigrationCatalog,
  createClassInvitationsMigrationCatalog,
  createProfileMigrationCatalog,
  createRunClosureMigrationCatalog,
  createSkillAssignmentMigrationCatalog,
  createStudentIdentityMigrationCatalog,
  type SqliteSchemaCatalog,
} from "@marea/sqlite-storage";

import { OperatorCliError } from "./errors.js";

/** The catalog that a stored schema version belongs to; undefined without a database or for an unknown version. */
export function schemaCatalogFor(version: number | null): SqliteSchemaCatalog | undefined {
  return new Map<number | null, SqliteSchemaCatalog>([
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
    [createProblemReportsMigrationCatalog().length, "problem-reports"],
    [createProviderCallMigrationCatalog().length, "provider-calls"],
    [createClassInvitationsMigrationCatalog().length, "class-invitations"],
  ]).get(version);
}

/** The same catalog for an operation that cannot continue with an unknown version. */
export function requireSchemaCatalog(version: number): SqliteSchemaCatalog {
  const catalog = schemaCatalogFor(version);
  if (catalog === undefined) throw new OperatorCliError("prerequisite-unavailable");
  return catalog;
}
