import { expect, it, vi } from "vitest";

vi.mock("bun:sqlite", () => ({ Database: vi.fn() }));

import { createAuditMigrationCatalog } from "./audit-migration-catalog.js";
import { createCriterionLevelsMigrationCatalog } from "./criterion-levels-migration-catalog.js";
import { createProfileMigrationCatalog } from "./profile-migration-catalog.js";
import { createProblemReportsMigrationCatalog } from "./problem-reports-migration-catalog.js";
import { createProviderCallMigrationCatalog } from "./provider-call-migration-catalog.js";
import { createClassInvitationsMigrationCatalog } from "./class-invitations-migration-catalog.js";
import { createLearningNotesMigrationCatalog } from "./learning-notes-migration-catalog.js";
import { createModelResponseMigrationCatalog } from "./model-response-migration-catalog.js";
import { createRunClosureMigrationCatalog } from "./run-closure-migration-catalog.js";
import { createSkillAssignmentMigrationCatalog } from "./skill-assignment-migration-catalog.js";
import { currentSqliteSchema } from "./storage.js";

it("selects the longest release catalog as the current startup target", () => {
  const current = currentSqliteSchema();
  expect(current).toEqual({
    catalog: "class-invitations",
    version: createClassInvitationsMigrationCatalog().length,
  });
  for (const shorter of [
    createAuditMigrationCatalog(),
    createProfileMigrationCatalog(),
    createSkillAssignmentMigrationCatalog(),
    createRunClosureMigrationCatalog(),
    createLearningNotesMigrationCatalog(),
    createModelResponseMigrationCatalog(),
    createCriterionLevelsMigrationCatalog(),
    createProblemReportsMigrationCatalog(),
    createProviderCallMigrationCatalog(),
  ])
    expect(shorter.length).toBeLessThan(current.version);
});
