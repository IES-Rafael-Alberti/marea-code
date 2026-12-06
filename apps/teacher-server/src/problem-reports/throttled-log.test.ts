import { describe, expect, it, vi } from "vitest";

import { type ProblemReportRefusal, ThrottledLog } from "./throttled-log.js";

const refused = (reason: string): ProblemReportRefusal => ({
  component: "problem-reports",
  event: "report-refused",
  reason,
  identified: false,
});

describe("ThrottledLog", () => {
  it("writes one line per reason per interval, then counts what it suppressed", () => {
    let now = 0;
    const write = vi.fn();
    const log = new ThrottledLog(write, () => now, 60_000);
    log.record(refused("stored"));
    log.record(refused("stored"));
    log.record(refused("database"));
    now = 59_999;
    log.record(refused("stored"));
    now = 60_000;
    log.record(refused("stored"));
    log.record(refused("stored"));
    now = 120_000;
    log.record(refused("stored"));
    expect(write.mock.calls).toEqual([
      [{ ...refused("stored"), suppressed: 0 }],
      [{ ...refused("database"), suppressed: 0 }],
      [{ ...refused("stored"), suppressed: 2 }],
      [{ ...refused("stored"), suppressed: 1 }],
    ]);
  });
});
