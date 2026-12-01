import { DEFAULT_CONTEXT_WINDOW_TOKENS, estimateTokens } from "@marea/plugin-api";
import type { TeachingMaterials } from "@marea/protocol";

import type { StoredTeachingConfiguration } from "./configuration-schema.js";

/** The context window of the model a class's new sessions use; undefined when unknown. */
export type ClassContextWindow = (
  teacherId: string,
  classId: string,
  signal: AbortSignal,
) => Promise<number | undefined>;

/**
 * What a saved class sends the model on every turn: its composed instructions and the full
 * SKILL.md of each assigned didactic skill, as the student client loads them, estimated with the
 * same token estimate as compaction and the provider admission. An unknown window is assumed.
 */
export async function estimateMaterials(
  stored: StoredTeachingConfiguration,
  window: () => Promise<number | undefined>,
): Promise<TeachingMaterials> {
  const skills = stored.content.didacticSkills.map((skill) =>
    estimateTokens(
      JSON.stringify({
        skillId: skill.id,
        digest: skill.digest,
        content: skill.files
          .filter((file) => file.path === "SKILL.md")
          .map((file) => file.content)
          .join(""),
      }),
    ),
  );
  const known = await window().catch(() => undefined);
  return {
    tokens: skills.reduce(
      (total, tokens) => total + tokens,
      estimateTokens(stored.publicTemplate.prompt.content),
    ),
    contextWindowTokens: known ?? DEFAULT_CONTEXT_WINDOW_TOKENS,
  };
}
