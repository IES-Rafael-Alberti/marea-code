import { MAX_PROBLEM_REPORT_BYTES } from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PROBLEM_REPORT_STORAGE_LIMITS } from "../../problem-reports/contracts.js";
import {
  CREATED_AT,
  gzip,
  OTHER_REPORT_ID,
  REPORT_ID,
  received,
  reportJson,
} from "../../problem-reports/problem-reports.fixture.js";
import {
  closeStores,
  EARLY,
  id,
  LATER,
  NOW,
  numbered,
  S1,
  setup,
  shift,
  SIZE,
  sized,
  usedDatabaseBytes,
} from "./problem-report-store.fixture.js";
import { SqliteProblemReportStore } from "./sqlite-problem-report-store.js";

afterEach(closeStores);

const { retentionMs } = PROBLEM_REPORT_STORAGE_LIMITS;

describe("SqliteProblemReportStore", () => {
  it("stores an unidentified report with its metadata and returns it unchanged", async () => {
    const f = setup();
    const report = received();
    expect(f.store.receive(report)).toEqual({
      state: "stored",
      receipt: { reportId: REPORT_ID, receivedAt: NOW, identified: false },
      evicted: [],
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
      evicted: [],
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

  it("stores the report unidentified when the student was deleted after signing in", async () => {
    const f = setup();
    expect(
      f.store.receive(received({ student: { userId: "ghost", classId: "class:one" } })),
    ).toEqual({
      state: "stored",
      receipt: { reportId: REPORT_ID, receivedAt: NOW, identified: false },
      evicted: [],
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

  it("knows which reports it stores", () => {
    const f = setup();
    expect(f.store.has(REPORT_ID)).toBe(false);
    f.store.receive(received());
    expect(f.store.has(REPORT_ID)).toBe(true);
    expect(f.store.has(OTHER_REPORT_ID)).toBe(false);
  });

  it("tells whether an unidentified report of a given size could be stored", () => {
    const f = setup({ unidentifiedReports: 2, unidentifiedBytes: 2 * SIZE + 1_024 });
    f.at(EARLY);
    expect(f.store.hasUnidentifiedRoom(1_024)).toBe(true);
    f.store.receive(sized(1, 100));
    f.store.receive(sized(2, 100, { student: S1 }));
    // One stored report leaves exactly 1 KiB more; students do not count.
    expect(f.store.hasUnidentifiedRoom(SIZE + 1_024)).toBe(true);
    expect(f.store.hasUnidentifiedRoom(SIZE + 1_025)).toBe(false);
    f.store.receive(sized(3, 100));
    expect(f.store.hasUnidentifiedRoom(1_024)).toBe(false);
    // Unidentified reports from before the previous local day may be deleted to make room.
    f.at(LATER);
    expect(f.store.hasUnidentifiedRoom(1_024)).toBe(true);
  });

  it("counts what stays in the store, and leaves out what may be deleted", () => {
    const f = setup({ storedReports: 2 });
    f.at(EARLY);
    f.store.receive(sized(1, 100));
    f.store.receive(sized(2, 100, { student: S1 }));
    expect(f.store.hasUnidentifiedRoom(1_024)).toBe(false);
    // The old unidentified report may go; the student's report stays until it expires.
    f.at(LATER);
    expect(f.store.hasUnidentifiedRoom(1_024)).toBe(true);
    const student = setup({ storedReports: 1 });
    student.store.receive(sized(1, 100, { student: S1 }));
    student.at(shift(retentionMs));
    expect(student.store.hasUnidentifiedRoom(1_024)).toBe(false);
    student.at(shift(retentionMs + 1));
    expect(student.store.hasUnidentifiedRoom(1_024)).toBe(true);
  });

  it("counts database pages, less what deletable reports occupy", () => {
    const f = setup();
    f.at(EARLY);
    f.store.receive(sized(1, 100));
    const used = usedDatabaseBytes(f);
    const limited = (databaseBytes: number, now: string) =>
      new SqliteProblemReportStore(
        f.database,
        { now: () => now },
        { ...PROBLEM_REPORT_STORAGE_LIMITS, databaseBytes },
      );
    expect(limited(used + 1_024, EARLY).hasUnidentifiedRoom(1_024)).toBe(true);
    expect(limited(used + 1_024, EARLY).hasUnidentifiedRoom(1_025)).toBe(false);
    const later = LATER;
    expect(limited(used - SIZE + 1_024, later).hasUnidentifiedRoom(1_024)).toBe(true);
    expect(limited(used - SIZE + 1_024, later).hasUnidentifiedRoom(1_025)).toBe(false);
  });
});
