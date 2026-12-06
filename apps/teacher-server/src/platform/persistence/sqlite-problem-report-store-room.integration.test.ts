import { afterEach, describe, expect, it } from "vitest";

import {
  PROBLEM_REPORT_STORAGE_LIMITS,
  UNIDENTIFIED_UPLOAD_LIMITS,
} from "../../problem-reports/contracts.js";
import {
  closeStores,
  EARLY,
  full,
  id,
  LATER,
  localTime,
  numbered,
  S1,
  setup,
  shift,
  SIZE,
  sized,
  sizeOf,
  stored,
  usedDatabaseBytes,
} from "./problem-report-store.fixture.js";
import { SqliteProblemReportStore } from "./sqlite-problem-report-store.js";

afterEach(closeStores);

describe("SqliteProblemReportStore storage limits", () => {
  it("defaults to the documented storage limits", () => {
    expect(PROBLEM_REPORT_STORAGE_LIMITS).toEqual({
      retentionMs: 2_592_000_000,
      storedBytes: 67_108_864,
      storedReports: 1_000,
      unidentifiedBytes: 16_777_216,
      unidentifiedReports: 200,
      studentBytes: 20_971_520,
      studentReports: 40,
      databaseBytes: 201_326_592,
    });
  });

  it("counts the body, the message in UTF-8 bytes and a row allowance", () => {
    const report = sized(1, 100, {}, "Ñandú");
    expect(sizeOf(report)).toBe(100 + 7 + 1_024);
    expect(setup({ storedBytes: sizeOf(report) - 1 }).store.receive(report)).toEqual(
      full("stored"),
    );
    expect(setup({ storedBytes: sizeOf(report) }).store.receive(report).state).toBe("stored");
    const silent = sized(2, 100, {}, null);
    expect(sizeOf(silent)).toBe(1_124);
    expect(setup({ storedBytes: 1_123 }).store.receive(silent)).toEqual(full("stored"));
    expect(setup({ storedBytes: 1_124 }).store.receive(silent).state).toBe("stored");
  });

  it("keeps unidentified reports within their own share of bytes and rows", () => {
    const bytes = setup({ unidentifiedBytes: 2 * SIZE });
    expect(bytes.store.receive(sized(1, 100)).state).toBe("stored");
    expect(bytes.store.receive(sized(2, 100)).state).toBe("stored");
    expect(bytes.store.receive(sized(3, 100))).toEqual(full("unidentified-share"));
    // The share counts only unidentified reports, and students keep reporting.
    expect(bytes.store.receive(sized(4, 100, { student: S1 })).state).toBe("stored");
    const rows = setup({ unidentifiedReports: 2 });
    rows.store.receive(sized(1, 100, { student: S1 }));
    rows.store.receive(sized(2, 100));
    expect(rows.store.receive(sized(3, 100)).state).toBe("stored");
    expect(rows.store.receive(sized(4, 100))).toEqual(full("unidentified-share"));
  });

  it("refuses an unidentified report when everything stored is full, without evicting", () => {
    const bytes = setup({ storedBytes: 2 * SIZE });
    bytes.store.receive(sized(1, 100, { student: S1 }));
    bytes.store.receive(sized(2, 100));
    expect(bytes.store.receive(sized(3, 100))).toEqual(full("stored"));
    const rows = setup({ storedReports: 2 });
    rows.store.receive(sized(1, 100, { student: S1 }));
    rows.store.receive(sized(2, 100));
    expect(rows.store.receive(sized(3, 100))).toEqual(full("stored"));
    expect(stored(rows)).toEqual([id(1), id(2)]);
  });

  it("evicts the oldest unidentified reports, only as many as an identified one needs", () => {
    const f = setup({ storedBytes: 4 * SIZE });
    for (const index of [3, 1, 2]) {
      f.at(shift(index));
      f.store.receive(sized(index, 100));
    }
    f.at(shift(10));
    expect(f.store.receive(sized(10, 100, { student: S1 })).state).toBe("stored");
    expect(stored(f)).toEqual([id(1), id(2), id(3), id(10)]);
    expect(f.store.receive(sized(11, 100 + SIZE, { student: S1 }))).toMatchObject({
      state: "stored",
      evicted: [
        { reportId: id(1), reason: "stored" },
        { reportId: id(2), reason: "stored" },
      ],
    });
    expect(stored(f)).toEqual([id(3), id(10), id(11)]);
    expect(f.store.receive(sized(12, 100, { student: S1 })).state).toBe("stored");
    expect(stored(f)).toEqual([id(10), id(11), id(12)]);
    // Identified reports alone fill it: nothing is evicted and the report is refused.
    expect(f.store.receive(sized(13, 100, { student: S1 }))).toEqual(full("stored"));
    expect(stored(f)).toEqual([id(10), id(11), id(12)]);
  });

  it("evicts unidentified reports by row count and never when the report cannot fit", () => {
    const rows = setup({ storedReports: 2 });
    rows.store.receive(sized(1, 100));
    rows.store.receive(sized(2, 100));
    expect(rows.store.receive(sized(3, 100, { student: S1 })).state).toBe("stored");
    expect(stored(rows)).toEqual([id(2), id(3)]);
    const large = setup({ storedBytes: 2 * SIZE });
    large.store.receive(sized(1, 100));
    // Evicting the unidentified report is not enough, so it is restored.
    expect(large.store.receive(sized(2, 101 + SIZE, { student: S1 }))).toEqual(full("stored"));
    expect(stored(large)).toEqual([id(1)]);
  });

  it("refuses any report that would take the database past its safe backup size", () => {
    const probe = setup();
    const used = usedDatabaseBytes(probe);
    expect(setup({ databaseBytes: used + SIZE - 1 }).store.receive(sized(1, 100))).toEqual(
      full("database"),
    );
    const f = setup({ databaseBytes: used + SIZE });
    expect(f.store.receive(sized(1, 100, { student: S1 })).state).toBe("stored");
  });

  it("evicts unidentified reports to keep the database small enough, or restores them", () => {
    const f = setup();
    for (const index of [1, 2, 3]) {
      f.at(shift(index));
      f.store.receive(sized(index, 20_000));
    }
    const used = usedDatabaseBytes(f);
    const report = sized(4, 100, { student: S1 });
    const limited = (databaseBytes: number) =>
      new SqliteProblemReportStore(
        f.database,
        { now: () => shift(10) },
        { ...PROBLEM_REPORT_STORAGE_LIMITS, databaseBytes },
      );
    // Even without every unidentified report the database stays too large: nothing changes.
    expect(limited(used - 100_000).receive(report)).toEqual(full("database"));
    expect(stored(f)).toEqual([id(1), id(2), id(3)]);
    expect(limited(used + sizeOf(report) - 1).receive(report)).toMatchObject({
      evicted: [{ reportId: id(1), reason: "database" }],
    });
    expect(stored(f)).toEqual([id(2), id(3), id(4)]);
  });

  it("protects every report since the previous server-local day began", () => {
    const f = setup({ studentBytes: 2 * SIZE, storedBytes: 6 * SIZE });
    const S2 = { userId: "s2", classId: null };
    for (const [index, student, at] of [
      [1, null, localTime(5, 12)],
      [2, S1, localTime(5, 23, 3_599_999)],
      [3, S2, localTime(6, 1)],
      [4, S1, localTime(6, 0)],
    ] as const) {
      f.at(at);
      f.store.receive(sized(index, 100, { student }));
    }
    // Late on day 7, day 6 is still protected; a 24-hour window would have exposed report 4.
    f.at(localTime(7, 12));
    expect(f.store.receive(sized(5, 100, { student: S1 }))).toMatchObject({
      state: "stored",
      evicted: [{ reportId: id(2), reason: "student-share" }],
    });
    expect(f.store.receive(sized(6, 100, { student: S1 }))).toEqual(full("student-share"));
    expect(stored(f)).toEqual([id(1), id(4), id(3), id(5)]);
    f.at(localTime(8, 0));
    expect(f.store.receive(sized(6, 100, { student: S1 })).state).toBe("stored");
    expect(stored(f)).toEqual([id(1), id(3), id(5), id(6)]);
  });

  it("keeps each student to a number of stored reports the same way", () => {
    const f = setup({ studentReports: 2 });
    f.at(EARLY);
    f.store.receive(sized(1, 100, { student: S1 }));
    f.at(LATER);
    f.store.receive(sized(2, 100, { student: S1 }));
    expect(f.store.receive(sized(3, 100, { student: S1 }))).toMatchObject({
      evicted: [{ reportId: id(1), reason: "student-share" }],
    });
    expect(f.store.receive(sized(4, 100, { student: S1 }))).toEqual(full("student-share"));
    expect(stored(f)).toEqual([id(2), id(3)]);
  });

  it("refuses a report larger than a student's share, deleting nothing", () => {
    const f = setup({ studentBytes: 2 * SIZE });
    f.at(EARLY);
    f.store.receive(sized(1, 100, { student: S1 }));
    f.at(LATER);
    expect(f.store.receive(sized(2, 101 + SIZE, { student: S1 }))).toEqual(full("student-share"));
    expect(f.store.receive(sized(3, 100 + SIZE, { student: S1 })).state).toBe("stored");
    expect(stored(f)).toEqual([id(3)]);
  });

  it("lets an unidentified report replace unprotected unidentified ones only", () => {
    const share = setup({ unidentifiedReports: 2 });
    share.at(EARLY);
    share.store.receive(sized(1, 100));
    share.store.receive(sized(2, 100));
    expect(share.store.receive(sized(3, 100))).toEqual(full("unidentified-share"));
    share.at(LATER);
    expect(share.store.receive(sized(3, 100))).toMatchObject({
      evicted: [{ reportId: id(1), reason: "unidentified-share" }],
    });
    expect(stored(share)).toEqual([id(2), id(3)]);
    const total = setup({ storedReports: 2 });
    total.at(EARLY);
    total.store.receive(sized(1, 100, { student: S1 }));
    total.store.receive(sized(2, 100));
    total.at(LATER);
    expect(total.store.receive(sized(3, 100))).toMatchObject({
      evicted: [{ reportId: id(2), reason: "stored" }],
    });
    // Students' reports are never deleted for an unidentified one.
    expect(total.store.receive(sized(4, 100))).toEqual(full("stored"));
    expect(stored(total)).toEqual([id(1), id(3)]);
  });

  it("holds a deleted student's report to the limits of anyone without a session", () => {
    const f = setup();
    const ghost = { userId: "ghost", classId: "class:one" };
    const { compressedBytes, rawBytes } = UNIDENTIFIED_UPLOAD_LIMITS;
    expect(
      f.store.receive(
        numbered(1, { student: ghost, compressed: new Uint8Array(compressedBytes + 1) }),
      ),
    ).toEqual({ state: "too-large" });
    expect(f.store.receive(numbered(2, { student: ghost, rawBytes: rawBytes + 1 }))).toEqual({
      state: "too-large",
    });
    expect(
      f.store.receive(
        numbered(3, { student: ghost, compressed: new Uint8Array(compressedBytes), rawBytes }),
      ).state,
    ).toBe("stored");
    // A student who still exists may send more.
    expect(
      f.store.receive(numbered(4, { student: S1, compressed: new Uint8Array(compressedBytes + 1) }))
        .state,
    ).toBe("stored");
  });
});
