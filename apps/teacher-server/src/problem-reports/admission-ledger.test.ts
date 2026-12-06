import { describe, expect, it } from "vitest";

import { AdmissionLedger } from "./admission-ledger.js";

function ledger(attempts: number, windowMs: number, capacity = 10) {
  const clock = { now: 1_000_000 };
  const admissions = new AdmissionLedger<string | null>(
    { attempts, windowMs },
    () => clock.now,
    capacity,
  );
  /** Records an attempt when admitted, as the route does, and returns the refusal. */
  const admit = (sender: string | null) => {
    const refusal = admissions.refusal(sender);
    if (refusal === null) admissions.record(sender);
    return refusal;
  };
  return { admissions, admit, clock };
}

describe("AdmissionLedger", () => {
  it("admits a sender's attempts up to the limit per rolling window", () => {
    const { admissions, admit, clock } = ledger(2, 3_600_000);
    expect(admit("a")).toBeNull();
    // Asking records nothing.
    expect(admissions.refusal("a")).toBeNull();
    clock.now += 1_000;
    expect(admit("a")).toBeNull();
    expect(admit("a")).toBe("sender-limit");
    // Senders, unknown addresses included, are counted apart.
    expect(admit(null)).toBeNull();
    expect(admit("b")).toBeNull();
    // The first attempt leaves the window exactly one window after it was made.
    clock.now = 1_000_000 + 3_599_999;
    expect(admit("a")).toBe("sender-limit");
    clock.now += 1;
    expect(admit("a")).toBeNull();
    expect(admit("a")).toBe("sender-limit");
  });

  it("forgets idle senders, oldest activity first, and refuses new ones when full", () => {
    const { admissions, admit, clock } = ledger(5, 100, 2);
    admit("a");
    clock.now += 10;
    admit("b");
    expect(admit("c")).toBe("sender-capacity");
    expect(admissions.size).toBe(2);
    // A new attempt moves "a" behind "b", so "b" is the first to be forgotten.
    clock.now += 10;
    expect(admit("a")).toBeNull();
    clock.now = 1_000_000 + 110;
    expect(admit("c")).toBeNull();
    expect(admissions.size).toBe(2);
    clock.now = 1_000_000 + 220;
    expect(admit("d")).toBeNull();
    expect(admissions.size).toBe(1);
  });

  it("keeps only the attempts inside the window when recording", () => {
    const { admissions, admit, clock } = ledger(2, 100);
    admit("a");
    clock.now += 50;
    admit("a");
    clock.now += 60;
    // The first attempt has left the window, so a third one fits and replaces it.
    expect(admit("a")).toBeNull();
    expect(admissions.recorded("a")).toBe(2);
    expect(admissions.recorded("b")).toBe(0);
    // A new sender starts with nothing recorded, even when one attempt is all it may make.
    expect(admit("b")).toBeNull();
    expect(admissions.recorded("b")).toBe(1);
    const single = ledger(1, 100);
    expect(single.admit("z")).toBeNull();
    expect(single.admit("z")).toBe("sender-limit");
    clock.now += 39;
    expect(admissions.refusal("a")).toBe("sender-limit");
    clock.now += 1;
    expect(admissions.refusal("a")).toBeNull();
  });
});
