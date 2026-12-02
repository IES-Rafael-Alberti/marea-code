import { estimateTokens } from "@marea/plugin-api";
import { expect, it, vi } from "vitest";

import { teachingConfiguration, teachingSkill } from "../../../test-support/teaching-fixture.js";
import { estimateMaterials } from "./materials-estimate.js";

it("adds the composed prompt and each assigned SKILL.md as the student client sends them", async () => {
  const stored = teachingConfiguration("tutoring");
  const skill = teachingSkill("didactic");
  const markdown = skill.files.find((file) => file.path === "SKILL.md")?.content;
  const window = vi.fn(() => Promise.resolve(128_000));
  expect(await estimateMaterials(stored, window)).toEqual({
    tokens:
      estimateTokens(stored.publicTemplate.prompt.content) +
      estimateTokens(
        JSON.stringify({ skillId: skill.id, digest: skill.digest, content: markdown }),
      ),
    contextWindowTokens: 128_000,
  });
  expect(window).toHaveBeenCalledOnce();
});

it("counts only the prompt in free mode and assumes the default window when unknown", async () => {
  const stored = teachingConfiguration("free");
  const tokens = estimateTokens(stored.publicTemplate.prompt.content);
  for (const window of [
    () => Promise.resolve(undefined),
    () => Promise.reject(new Error("catalog offline")),
  ])
    expect(await estimateMaterials(stored, window)).toEqual({
      tokens,
      contextWindowTokens: 256_000,
    });
});

it("counts a skill without SKILL.md by its identity alone", async () => {
  const stored = teachingConfiguration("tutoring");
  const [skill] = stored.content.didacticSkills;
  if (skill === undefined) throw new Error("The fixture assigns a didactic skill.");
  const bare = { ...skill, files: skill.files.filter((file) => file.path !== "SKILL.md") };
  const estimate = await estimateMaterials(
    { ...stored, content: { ...stored.content, didacticSkills: [bare] } },
    () => Promise.resolve(undefined),
  );
  expect(estimate.tokens).toBe(
    estimateTokens(stored.publicTemplate.prompt.content) +
      estimateTokens(JSON.stringify({ skillId: skill.id, digest: skill.digest, content: "" })),
  );
});
