import { describe, expect, it } from "vitest";

import { FailedUploads } from "./failed-uploads.js";

describe("FailedUploads", () => {
  it("counts each address's failures inside the window and forgets older ones", () => {
    let now = 1_000_000;
    const failures = new FailedUploads(3_600_000, () => now);
    expect(failures.count("198.51.100.4")).toBe(0);
    failures.record("198.51.100.4");
    now += 1_000;
    failures.record("198.51.100.4");
    failures.record(null);
    expect(failures.count("198.51.100.4")).toBe(2);
    expect(failures.count(null)).toBe(1);
    expect(failures.count("198.51.100.5")).toBe(0);
    expect(failures.addresses).toBe(2);
    // The first failure leaves the window exactly one hour after it happened.
    now = 1_000_000 + 3_599_999;
    expect(failures.count("198.51.100.4")).toBe(2);
    now += 1;
    expect(failures.count("198.51.100.4")).toBe(1);
    now += 1_000;
    expect(failures.count("198.51.100.4")).toBe(0);
    expect(failures.addresses).toBe(0);
  });
});
