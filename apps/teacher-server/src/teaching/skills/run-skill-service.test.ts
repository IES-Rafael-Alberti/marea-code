import {
  RunSkillRequestSchema,
  RunTokenSchema,
  SkillBundleSchema,
  StudentRunSnapshotSchema,
} from "@marea/protocol";
import { expect, it } from "vitest";

import { teachingConfiguration } from "../../../test-support/teaching-fixture.js";
import { RunSkillService } from "./run-skill-service.js";

it("delivers only four-level lists, which every client accepts, and always the whole SKILL.md", () => {
  const { content, publicTemplate } = teachingConfiguration();
  const [skill] = content.didacticSkills;
  if (skill === undefined) throw new Error("skill");
  const levels = (count: number) => Array.from({ length: count }, (_, i) => `L${String(i + 1)}`);
  const criteria = [1, 4, 6].map((count) => ({
    code: `C${String(count)}`,
    statement: "Explain",
    levels: levels(count),
  }));
  const bundle = SkillBundleSchema.parse({
    ...skill,
    criteria: [...criteria, { code: "C0", statement: "Reflect", levels: null }],
  });
  const snapshot = StudentRunSnapshotSchema.parse({ ...publicTemplate, id: "snapshot:levels" });
  const service = new RunSkillService(
    {
      loadRunTeaching: () => ({ snapshot, teaching: { ...content, didacticSkills: [bundle] } }),
    },
    { authorizeLease: () => ({ runId: "run:levels" }) as never },
  );
  const { skill: delivered } = service.read(
    RunTokenSchema.parse("t".repeat(43)),
    RunSkillRequestSchema.parse({
      protocolVersion: "0.1",
      requestId: "request:skill",
      runId: "run:levels",
      snapshotId: snapshot.id,
      skillId: bundle.id,
    }),
  );
  expect(delivered.criteria).toEqual([
    { code: "C1", statement: "Explain", levels: null },
    { code: "C4", statement: "Explain", levels: levels(4) },
    { code: "C6", statement: "Explain", levels: null },
    { code: "C0", statement: "Reflect", levels: null },
  ]);
  expect(delivered.files).toEqual(bundle.files);
});
