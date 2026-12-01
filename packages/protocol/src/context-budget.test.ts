import { expect, it } from "vitest";

import { OpenRunResponseSchema } from "./runs.js";

const digest = `sha256:${"a".repeat(64)}`;
const validOpenResponse = {
  protocolVersion: "0.1",
  requestId: "request-1",
  highestDurableSequence: 1,
  lease: {
    runId: "run-1",
    token: "base64url_token_value_with_safe_length_1234",
    issuedAt: "2026-09-03T10:00:00.000Z",
    expiresAt: "2026-09-03T10:10:00.000Z",
  },
  snapshot: {
    id: "snapshot-1",
    agentMode: "tutoring",
    modelAlias: "marea",
    prompt: { version: "prompt-1", digest, content: "Guide the student with questions." },
    didacticSkills: [],
    teacherToolPolicy: { version: "policy-1", restrictions: [] },
  },
} as const;

it("bounds the negotiated compaction percentage without changing legacy snapshots", async () => {
  const { CONTEXT_BUDGET_HEADER, CompactionPercentSchema, DEFAULT_COMPACTION_PERCENT } =
    await import("./runs.js");
  expect(CONTEXT_BUDGET_HEADER).toBe("x-marea-context-budget");
  expect(DEFAULT_COMPACTION_PERCENT).toBe(60);
  for (const compactionPercent of [20, 60, 90]) {
    expect(
      OpenRunResponseSchema.parse({
        ...validOpenResponse,
        snapshot: { ...validOpenResponse.snapshot, compactionPercent },
      }).snapshot.compactionPercent,
    ).toBe(compactionPercent);
  }
  for (const value of [19, 91, 60.5, "60", null])
    expect(CompactionPercentSchema.safeParse(value).success).toBe(false);
  expect(OpenRunResponseSchema.parse(validOpenResponse).snapshot).not.toHaveProperty(
    "compactionPercent",
  );
});
