import { describe, expect, it, vi } from "vitest";

import { type ProblemReportEvent, ThrottledLog } from "./throttled-log.js";

const refused = (reason: string): ProblemReportEvent => ({
  component: "problem-reports",
  event: "report-refused",
  reason,
  identified: false,
});

describe("ThrottledLog", () => {
  it("writes one line per event and reason per interval, then counts what it suppressed", () => {
    let now = 0;
    const write = vi.fn();
    const log = new ThrottledLog(write, () => now, 60_000);
    log.record(refused("stored"));
    log.record(refused("stored"));
    log.record(refused("database"));
    log.record({ component: "problem-reports", event: "report-evicted", reason: "stored" });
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
      [{ component: "problem-reports", event: "report-evicted", reason: "stored", suppressed: 0 }],
      [{ ...refused("stored"), suppressed: 2 }],
      [{ ...refused("stored"), suppressed: 1 }],
    ]);
  });
});
