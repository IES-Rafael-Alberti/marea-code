import { MAX_PROBLEM_REPORT_BYTES } from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  PROBLEM_REPORT_STORAGE_LIMITS,
  type ProblemReportStorageLimits,
  type ReceivedProblemReport,
} from "../../problem-reports/contracts.js";
import {
  CREATED_AT,
  gzip,
  OTHER_REPORT_ID,
  REPORT_ID,
  received,
  reportDatabase,
  reportJson,
} from "../../problem-reports/problem-reports.fixture.js";
import type { NodeSqliteTestDatabase } from "../../../test-support/node-sqlite-database.boundary.js";
import { SqliteProblemReportStore } from "./sqlite-problem-report-store.js";

const NOW = "2026-12-06T10:00:00.000Z";
const open: NodeSqliteTestDatabase[] = [];
afterEach(() => {
  for (const database of open.splice(0)) database.close();
});

const DAY_MS = 86_400_000;
const { unidentifiedPerHour, identifiedPerDay, retentionMs } = PROBLEM_REPORT_STORAGE_LIMITS;

/** Without `limits` the store uses its defaults; with them, only the given ones change. */
function setup(limits?: Partial<ProblemReportStorageLimits>) {
  const database = reportDatabase();
  open.push(database);
  let now = NOW;
  const clock = { now: () => now };
  const store =
    limits === undefined
      ? new SqliteProblemReportStore(database, clock)
      : new SqliteProblemReportStore(database, clock, {
          ...PROBLEM_REPORT_STORAGE_LIMITS,
          ...limits,
        });
  return {
    database,
    store,
    at(value: string) {
      now = value;
    },
  };
}

function id(index: number): string {
  return `report:${index.toString(16).padStart(8, "0")}-d9cb-469f-a165-70867728950e`;
}

function numbered(
  index: number,
  overrides: Parameters<typeof received>[0] = {},
  message?: string | null,
) {
  return received(
    overrides,
    reportJson({ reportId: id(index), ...(message === undefined ? {} : { message }) }),
  );
}

function shift(milliseconds: number): string {
  return new Date(Date.parse(NOW) + milliseconds).toISOString();
}

const S1 = { userId: "s1", classId: "class:one" };

/** A report whose body has `bytes` bytes; it then counts `bytes` + 10 (message) + 1024. */
function sized(
  index: number,
  bytes: number,
  overrides: Parameters<typeof received>[0] = {},
  message?: string | null,
) {
  return numbered(index, { compressed: new Uint8Array(bytes).fill(1), ...overrides }, message);
}
const SIZE = 100 + 10 + 1_024;

function sizeOf(report: ReceivedProblemReport): number {
  return report.compressed.byteLength + Buffer.byteLength(report.envelope.message ?? "") + 1_024;
}

function stored(f: ReturnType<typeof setup>): string[] {
  return f.database
    .readAll("SELECT report_id FROM marea_problem_reports ORDER BY received_at, report_id")
    .map((row) => String(row.report_id));
}

function usedDatabaseBytes(f: ReturnType<typeof setup>): number {
  return Number(
    f.database.readOne(
      "SELECT (page_count - freelist_count) * page_size AS bytes FROM pragma_page_count(), pragma_freelist_count(), pragma_page_size()",
    )?.bytes,
  );
}

describe("SqliteProblemReportStore", () => {
  it("stores an unidentified report with its metadata and returns it unchanged", async () => {
    const f = setup();
    const report = received();
    expect(f.store.receive(report)).toEqual({
      state: "stored",
      receipt: { reportId: REPORT_ID, receivedAt: NOW, identified: false },
    });
    const summary = {
      reportId: REPORT_ID,
      receivedAt: NOW,
      createdAt: CREATED_AT,
      identified: false,
      studentId: null,
      studentDisplayName: null,
      classId: null,
      runId: null,
      remoteAddress: "192.0.2.10",
      message: "No arranca",
      clientVersion: "0.1.0-preview.53",
      clientPlatform: "linux-x64",
      compressedBytes: report.compressed.byteLength,
      rawBytes: report.rawBytes,
    };
    expect(f.store.listReceived(NOW, shift(1))).toEqual([summary]);
    expect(await f.store.read(REPORT_ID)).toEqual({ ...summary, json: reportJson() });
    expect(await f.store.read(OTHER_REPORT_ID)).toBeUndefined();
    expect(f.database.readOne("SELECT content_sha256, report FROM marea_problem_reports")).toEqual({
      content_sha256: report.sha256,
      report: report.compressed,
    });
  });

  it("attaches a student's class and most recently active session", async () => {
    const f = setup();
    expect(
      f.store.receive(
        received({ student: S1, remoteAddress: null, clientVersion: null, clientPlatform: null }),
      ),
    ).toEqual({
      state: "stored",
      receipt: { reportId: REPORT_ID, receivedAt: NOW, identified: true },
    });
    expect(await f.store.read(REPORT_ID)).toMatchObject({
      identified: true,
      studentId: "s1",
      studentDisplayName: "Student One",
      classId: "class:one",
      runId: "run:tie",
      remoteAddress: null,
      clientVersion: null,
      clientPlatform: null,
    });
    f.store.receive(numbered(2, { student: { userId: "s2", classId: null } }));
    expect(f.store.listReceived(NOW, shift(1))[0]).toMatchObject({
      reportId: id(2),
      studentId: "s2",
      classId: null,
      runId: null,
    });
  });

  it("returns the original receipt for a retry and rejects another report under the same id", () => {
    const f = setup();
    f.store.receive(received({ student: S1 }));
    f.at(shift(1_000));
    // A retry without a session still gets the original receipt.
    expect(f.store.receive(received())).toEqual({
      state: "repeated",
      receipt: { reportId: REPORT_ID, receivedAt: NOW, identified: true },
    });
    expect(f.store.receive(received({}, reportJson({ message: "Otro" })))).toEqual({
      state: "conflict",
    });
    expect(f.store.listReceived(NOW, shift(2_000))).toHaveLength(1);
  });

  it("limits unidentified reports per address and rolling hour", () => {
    const f = setup();
    for (let index = 0; index < unidentifiedPerHour; index++) {
      f.at(shift(index));
      expect(f.store.receive(numbered(index)).state).toBe("stored");
    }
    expect(f.store.receive(numbered(100))).toEqual({ state: "rate-limited" });
    // Other addresses, unknown addresses and students have their own allowance.
    expect(f.store.receive(numbered(101, { remoteAddress: "192.0.2.11" })).state).toBe("stored");
    expect(f.store.receive(numbered(102, { remoteAddress: null })).state).toBe("stored");
    expect(f.store.receive(numbered(103, { student: S1 })).state).toBe("stored");
    // Exactly one hour after the first report, it no longer counts.
    f.at(shift(3_600_000 - 1));
    expect(f.store.receive(numbered(104)).state).toBe("rate-limited");
    f.at(shift(3_600_000));
    expect(f.store.receive(numbered(105)).state).toBe("stored");
  });

  it("limits a student's reports per rolling day", () => {
    const f = setup();
    for (let index = 0; index < identifiedPerDay; index++) {
      f.at(shift(index));
      expect(f.store.receive(numbered(index, { student: S1 })).state).toBe("stored");
    }
    expect(f.store.receive(numbered(100, { student: S1 }))).toEqual({ state: "rate-limited" });
    expect(f.store.receive(numbered(101, { student: { userId: "s2", classId: null } })).state).toBe(
      "stored",
    );
    expect(f.store.receive(numbered(102)).state).toBe("stored");
    f.at(shift(DAY_MS - 1));
    expect(f.store.receive(numbered(103, { student: S1 })).state).toBe("rate-limited");
    f.at(shift(DAY_MS));
    expect(f.store.receive(numbered(104, { student: S1 })).state).toBe("stored");
  });

  it("defaults to the documented storage limits", () => {
    expect(PROBLEM_REPORT_STORAGE_LIMITS).toEqual({
      retentionMs: 2_592_000_000,
      unidentifiedPerHour: 20,
      identifiedPerDay: 30,
      storedBytes: 67_108_864,
      storedReports: 1_000,
      unidentifiedBytes: 16_777_216,
      unidentifiedReports: 200,
      databaseBytes: 201_326_592,
    });
  });

  it("counts the body, the message in UTF-8 bytes and a row allowance", () => {
    const report = sized(1, 100, {}, "Ñandú");
    expect(sizeOf(report)).toBe(100 + 7 + 1_024);
    expect(setup({ storedBytes: sizeOf(report) - 1 }).store.receive(report)).toEqual({
      state: "full",
    });
    expect(setup({ storedBytes: sizeOf(report) }).store.receive(report).state).toBe("stored");
    const silent = sized(2, 100, {}, null);
    expect(sizeOf(silent)).toBe(1_124);
    expect(setup({ storedBytes: 1_123 }).store.receive(silent)).toEqual({ state: "full" });
  });

  it("keeps unidentified reports within their own share of bytes and rows", () => {
    const bytes = setup({ unidentifiedBytes: 2 * SIZE });
    expect(bytes.store.receive(sized(1, 100)).state).toBe("stored");
    expect(bytes.store.receive(sized(2, 100)).state).toBe("stored");
    expect(bytes.store.receive(sized(3, 100))).toEqual({ state: "full" });
    // The share counts only unidentified reports, and students keep reporting.
    expect(bytes.store.receive(sized(4, 100, { student: S1 })).state).toBe("stored");
    const rows = setup({ unidentifiedReports: 2 });
    rows.store.receive(sized(1, 100, { student: S1 }));
    rows.store.receive(sized(2, 100));
    expect(rows.store.receive(sized(3, 100)).state).toBe("stored");
    expect(rows.store.receive(sized(4, 100))).toEqual({ state: "full" });
  });

  it("refuses an unidentified report when everything stored is full, without evicting", () => {
    const bytes = setup({ storedBytes: 2 * SIZE });
    bytes.store.receive(sized(1, 100, { student: S1 }));
    bytes.store.receive(sized(2, 100));
    expect(bytes.store.receive(sized(3, 100))).toEqual({ state: "full" });
    const rows = setup({ storedReports: 2 });
    rows.store.receive(sized(1, 100, { student: S1 }));
    rows.store.receive(sized(2, 100));
    expect(rows.store.receive(sized(3, 100))).toEqual({ state: "full" });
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
    expect(f.store.receive(sized(11, 100 + SIZE, { student: S1 })).state).toBe("stored");
    expect(stored(f)).toEqual([id(3), id(10), id(11)]);
    expect(f.store.receive(sized(12, 100, { student: S1 })).state).toBe("stored");
    expect(stored(f)).toEqual([id(10), id(11), id(12)]);
    // Identified reports alone fill it: nothing is evicted and the report is refused.
    expect(f.store.receive(sized(13, 100, { student: S1 }))).toEqual({ state: "full" });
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
    expect(large.store.receive(sized(2, 101 + SIZE, { student: S1 }))).toEqual({
      state: "full",
    });
    expect(stored(large)).toEqual([id(1)]);
  });

  it("refuses any report that would take the database past its safe backup size", () => {
    const probe = setup();
    const used = usedDatabaseBytes(probe);
    expect(setup({ databaseBytes: used + SIZE - 1 }).store.receive(sized(1, 100))).toEqual({
      state: "full",
    });
    const f = setup({ databaseBytes: used + SIZE });
    expect(f.store.receive(sized(1, 100, { student: S1 })).state).toBe("stored");
  });

  it("stores the report unidentified when the student was deleted after signing in", async () => {
    const f = setup();
    expect(
      f.store.receive(received({ student: { userId: "ghost", classId: "class:one" } })),
    ).toEqual({
      state: "stored",
      receipt: { reportId: REPORT_ID, receivedAt: NOW, identified: false },
    });
    expect(await f.store.read(REPORT_ID)).toMatchObject({
      studentId: null,
      classId: null,
      runId: null,
    });
  });

  it("lists and reads without loading other columns than the summary and the body", async () => {
    const f = setup();
    f.store.receive(received());
    const reads = vi.spyOn(f.database, "readAll");
    const listed = f.store.listReceived(NOW, shift(1));
    const [row] = reads.mock.results[0]?.value as readonly object[];
    expect(Object.keys(row ?? {}).sort()).toEqual([
      "class_id",
      "client_platform",
      "client_version",
      "compressed_bytes",
      "created_at",
      "message",
      "raw_bytes",
      "received_at",
      "remote_address",
      "report_id",
      "run_id",
      "student_display_name",
      "student_id",
    ]);
    expect(listed[0]).not.toHaveProperty("json");
    expect(await f.store.read(REPORT_ID)).toMatchObject({ json: reportJson() });
  });

  it("tells whether a sender may still upload before its body is read", () => {
    const f = setup({ unidentifiedPerHour: 1, identifiedPerDay: 1 });
    expect(f.store.admits(null, "192.0.2.10")).toBe(true);
    f.store.receive(received());
    expect(f.store.admits(null, "192.0.2.10")).toBe(false);
    expect(f.store.admits(null, "192.0.2.11")).toBe(true);
    expect(f.store.admits(S1, "192.0.2.10")).toBe(true);
    f.store.receive(numbered(2, { student: S1 }));
    expect(f.store.admits(S1, "192.0.2.10")).toBe(false);
    f.at(shift(3_600_000));
    expect(f.store.admits(null, "192.0.2.10")).toBe(true);
  });

  it("deletes reports past retention when a report arrives and on demand", () => {
    const f = setup();
    f.store.receive(numbered(1));
    f.at(shift(1));
    f.store.receive(numbered(2));
    f.at(shift(retentionMs));
    expect(f.store.purgeExpired()).toBe(0);
    f.at(shift(retentionMs + 1));
    expect(f.store.purgeExpired()).toBe(1);
    expect(f.store.listReceived(NOW, shift(2)).map((report) => report.reportId)).toEqual([id(2)]);
    f.at(shift(retentionMs + 2));
    expect(f.store.receive(numbered(3)).state).toBe("stored");
    expect(f.store.listReceived(NOW, shift(retentionMs + 3))).toHaveLength(1);
    expect(f.store.purgeExpired()).toBe(0);
  });

  it("never decompresses a stored report beyond the protocol limit", async () => {
    const f = setup();
    for (const [index, bytes] of [
      [1, MAX_PROBLEM_REPORT_BYTES],
      [2, MAX_PROBLEM_REPORT_BYTES + 1],
    ] as const)
      f.store.receive(numbered(index, { compressed: gzip("x".repeat(bytes)) }));
    expect((await f.store.read(id(1)))?.json).toHaveLength(MAX_PROBLEM_REPORT_BYTES);
    await expect(f.store.read(id(2))).rejects.toMatchObject({ code: "ERR_BUFFER_TOO_LARGE" });
  });

  it("lists the reports received in a half-open UTC interval, oldest first", () => {
    const f = setup();
    f.store.receive(numbered(3));
    f.store.receive(numbered(2));
    f.at(shift(1));
    f.store.receive(numbered(1));
    f.at(shift(2));
    f.store.receive(numbered(4));
    const ids = (from: string, to: string) =>
      f.store.listReceived(from, to).map((report) => report.reportId);
    expect(ids(NOW, shift(2))).toEqual([id(2), id(3), id(1)]);
    expect(ids(shift(1), shift(3))).toEqual([id(1), id(4)]);
    // Any UTC notation of the same instants selects the same reports.
    expect(ids("2026-12-06T11:00:00.001+01:00", "2026-12-06T10:00:00.002Z")).toEqual([id(1)]);
    expect(ids(shift(3), shift(4))).toEqual([]);
  });
});
