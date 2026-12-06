import { describe, expect, it } from "vitest";

import { AdmissionLedger } from "./admission-ledger.js";

function ledger(attempts: number, windowMs: number, capacity = 10) {
  const clock = { now: 1_000_000 };
  return {
    clock,
    ledger: new AdmissionLedger<string | null>({ attempts, windowMs }, () => clock.now, capacity),
  };
}

describe("AdmissionLedger", () => {
  it("admits a sender's attempts up to the limit per rolling window", () => {
    const { clock, ledger: admissions } = ledger(2, 3_600_000);
    expect(admissions.admit("a")).toBe(true);
    clock.now += 1_000;
    expect(admissions.admit("a")).toBe(true);
    expect(admissions.admit("a")).toBe(false);
    // Senders, unknown addresses included, are counted apart.
    expect(admissions.admit(null)).toBe(true);
    expect(admissions.admit("b")).toBe(true);
    // The first attempt leaves the window exactly one window after it was made.
    clock.now = 1_000_000 + 3_599_999;
    expect(admissions.admit("a")).toBe(false);
    clock.now += 1;
    expect(admissions.admit("a")).toBe(true);
    expect(admissions.admit("a")).toBe(false);
  });

  it("forgets idle senders, oldest activity first, and refuses new ones when full", () => {
    const { clock, ledger: admissions } = ledger(5, 100, 2);
    admissions.admit("a");
    clock.now += 10;
    admissions.admit("b");
    expect(admissions.admit("c")).toBe(false);
    expect(admissions.size).toBe(2);
    // A new attempt moves "a" behind "b", so "b" is the first to be forgotten.
    clock.now += 10;
    admissions.admit("a");
    clock.now = 1_000_000 + 110;
    expect(admissions.admit("c")).toBe(true);
    expect(admissions.size).toBe(2);
    clock.now = 1_000_000 + 220;
    expect(admissions.admit("d")).toBe(true);
    expect(admissions.size).toBe(1);
  });
});
