import { expect, it } from "vitest";

import { validOpenResponse } from "./runs.fixture.js";
import { OpenRunResponseSchema } from "./runs.js";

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
