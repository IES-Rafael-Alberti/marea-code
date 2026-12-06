import { MAX_PROBLEM_REPORT_BYTES } from "@marea/protocol";
import { afterEach, describe, expect, it } from "vitest";

import {
  IDENTIFIED_REPORTS_PER_DAY,
  MAX_STORED_PROBLEM_REPORT_BYTES,
  PROBLEM_REPORT_RETENTION_MS,
  UNIDENTIFIED_REPORTS_PER_HOUR,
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

function setup() {
  const database = reportDatabase();
  open.push(database);
  let now = NOW;
  const store = new SqliteProblemReportStore(database, { now: () => now });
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

function numbered(index: number, overrides: Parameters<typeof received>[0] = {}) {
  return received(overrides, reportJson({ reportId: id(index) }));
}

function shift(milliseconds: number): string {
  return new Date(Date.parse(NOW) + milliseconds).toISOString();
}

const S1 = { userId: "s1", classId: "class:one" };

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
    for (let index = 0; index < UNIDENTIFIED_REPORTS_PER_HOUR; index++) {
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
    for (let index = 0; index < IDENTIFIED_REPORTS_PER_DAY; index++) {
      f.at(shift(index));
      expect(f.store.receive(numbered(index, { student: S1 })).state).toBe("stored");
    }
    expect(f.store.receive(numbered(100, { student: S1 }))).toEqual({ state: "rate-limited" });
    expect(f.store.receive(numbered(101, { student: { userId: "s2", classId: null } })).state).toBe(
      "stored",
    );
    expect(f.store.receive(numbered(102)).state).toBe("stored");
    f.at(shift(86_400_000 - 1));
    expect(f.store.receive(numbered(103, { student: S1 })).state).toBe("rate-limited");
    f.at(shift(86_400_000));
    expect(f.store.receive(numbered(104, { student: S1 })).state).toBe("stored");
  });

  it("refuses a report that would exceed the total compressed size", () => {
    const f = setup();
    const filler = (index: number, bytes: number) =>
      numbered(index, { student: S1, compressed: new Uint8Array(bytes).fill(1) });
    f.store.receive(filler(1, MAX_STORED_PROBLEM_REPORT_BYTES - 10));
    expect(f.store.receive(filler(2, 11))).toEqual({ state: "full" });
    expect(f.store.receive(filler(3, 10)).state).toBe("stored");
    expect(f.store.receive(filler(4, 1))).toEqual({ state: "full" });
  });

  it("deletes reports past retention when a report arrives and on demand", () => {
    const f = setup();
    f.store.receive(numbered(1));
    f.at(shift(1));
    f.store.receive(numbered(2));
    f.at(shift(PROBLEM_REPORT_RETENTION_MS));
    expect(f.store.purgeExpired()).toBe(0);
    f.at(shift(PROBLEM_REPORT_RETENTION_MS + 1));
    expect(f.store.purgeExpired()).toBe(1);
    expect(f.store.listReceived(NOW, shift(2)).map((report) => report.reportId)).toEqual([id(2)]);
    f.at(shift(PROBLEM_REPORT_RETENTION_MS + 2));
    expect(f.store.receive(numbered(3)).state).toBe("stored");
    expect(f.store.listReceived(NOW, shift(PROBLEM_REPORT_RETENTION_MS + 3))).toHaveLength(1);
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
