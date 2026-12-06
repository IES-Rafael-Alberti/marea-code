import { describe, expect, it } from "vitest";

import {
  MAX_PROBLEM_BUNDLE_MESSAGE,
  MAX_PROBLEM_REPORT_LIST_BYTES,
  MAX_PROBLEM_REPORT_PREVIEW,
  MAX_PROBLEM_REPORT_REQUEST_BYTES,
  PROBLEM_REPORT_DASHBOARD_PATH,
  ProblemBundleRequestSchema,
  ProblemReportDownloadRequestSchema,
  ProblemReportListRequestSchema,
  ProblemReportListResponseSchema,
  problemReportPreview,
  ServerDaySchema,
} from "./index.js";

const REPORT_ID = "report:7f8c2a10-d9cb-469f-a165-70867728950e";
const item = {
  reportId: REPORT_ID,
  receivedAt: "2026-12-06T10:00:00.000Z",
  identified: false,
  studentName: null,
  message: "No arranca",
  messageTruncated: false,
  clientVersion: "0.1.0-preview.53",
  clientPlatform: "win32-x64",
  rawBytes: 0,
};
const list = {
  day: "2026-12-06",
  zone: "Europe/Madrid",
  from: "2026-12-05T23:00:00.000Z",
  to: "2026-12-06T23:00:00.000Z",
  reports: [item],
};

describe("problem report dashboard contract", () => {
  it("names the route and accepts only YYYY-MM-DD days", () => {
    expect(PROBLEM_REPORT_DASHBOARD_PATH).toBe("/api/v1/dashboard/problem-reports");
    expect(ServerDaySchema.safeParse("2026-12-06").success).toBe(true);
    for (const day of ["2026-12-6", "x2026-12-06", "2026-12-06x", "20261206"])
      expect(ServerDaySchema.safeParse(day).success).toBe(false);
    expect(ProblemReportListRequestSchema.parse({ day: "2026-12-06" })).toEqual({
      day: "2026-12-06",
    });
    expect(ProblemReportListRequestSchema.parse({})).toEqual({});
    expect(ProblemReportListRequestSchema.safeParse({ day: "today" }).success).toBe(false);
    expect(ProblemReportListRequestSchema.safeParse({ day: "2026-12-06", x: 1 }).success).toBe(
      false,
    );
  });

  it("lists at most a thousand bounded reports of a day", () => {
    expect(ProblemReportListResponseSchema.parse(list)).toEqual(list);
    const invalid = [
      { ...list, extra: true },
      { ...list, zone: "" },
      { ...list, zone: "z".repeat(129) },
      { ...list, reports: Array.from({ length: 1_001 }, () => item) },
      { ...list, reports: [{ ...item, rawBytes: -1 }] },
      { ...list, reports: [{ ...item, rawBytes: 1.5 }] },
      { ...list, reports: [{ ...item, extra: 1 }] },
      { ...list, reports: [{ ...item, studentName: "n".repeat(513) }] },
      { ...list, reports: [{ ...item, message: "m".repeat(281) }] },
      { ...list, reports: [{ ...item, message: "\u{1F600}".repeat(280) + "m" }] },
      { ...list, reports: [{ ...item, message: "\u{1F600}".repeat(281) }] },
      { ...list, reports: [{ ...item, messageTruncated: undefined }] },
      { ...list, reports: [{ ...item, clientVersion: "v".repeat(129) }] },
      { ...list, reports: [{ ...item, clientPlatform: "p".repeat(129) }] },
      { ...list, reports: [{ ...item, reportId: "report:x" }] },
    ];
    for (const value of invalid)
      expect(ProblemReportListResponseSchema.safeParse(value).success).toBe(false);
    expect(
      ProblemReportListResponseSchema.safeParse({
        ...list,
        zone: "z".repeat(128),
        reports: [
          {
            ...item,
            studentName: "n".repeat(512),
            message: "m".repeat(280),
            clientVersion: "v".repeat(128),
            clientPlatform: "p".repeat(128),
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("previews a message in the list, cut between characters", () => {
    expect(MAX_PROBLEM_REPORT_PREVIEW).toBe(280);
    expect(problemReportPreview(null)).toEqual({ message: null, messageTruncated: false });
    for (const whole of ["", "m".repeat(280), "\u{1F600}".repeat(280)])
      expect(problemReportPreview(whole)).toEqual({ message: whole, messageTruncated: false });
    for (const [long, start] of [
      ["m".repeat(281), "m".repeat(280)],
      ["\u{1F600}".repeat(281), "\u{1F600}".repeat(280)],
      ["\u{1F600}".repeat(280) + "m", "\u{1F600}".repeat(280)],
      ["m" + "\u{1F600}".repeat(280), "m" + "\u{1F600}".repeat(279)],
      ["m".repeat(100_000), "m".repeat(280)],
    ] as [string, string][])
      expect(problemReportPreview(long)).toEqual({ message: start, messageTruncated: true });
  });

  it("bounds the longest list whatever the characters of its texts", () => {
    expect(MAX_PROBLEM_REPORT_LIST_BYTES).toBe(
      1_000 * (1_024 + 6 * (512 + 560 + 256)) + 1_024 + 768,
    );
    const bytes = (value: object) => new TextEncoder().encode(JSON.stringify(value)).length;
    for (const unit of ["\u0001", "\ud800", "\u20ac", '"', "\u{1F600}"]) {
      const text = (length: number) => unit.repeat(Math.floor(length / unit.length));
      const worst = ProblemReportListResponseSchema.parse({
        ...list,
        zone: text(128),
        reports: Array.from({ length: 1_000 }, () => ({
          ...item,
          studentName: text(512),
          ...problemReportPreview(text(100_000)),
          clientVersion: text(128),
          clientPlatform: text(128),
          rawBytes: Number.MAX_SAFE_INTEGER,
        })),
      });
      expect(bytes(worst)).toBeLessThanOrEqual(MAX_PROBLEM_REPORT_LIST_BYTES);
    }
    const escaped = "\u0001";
    const tightest = {
      ...list,
      reports: Array.from({ length: 1_000 }, () => ({
        ...item,
        studentName: escaped.repeat(512),
        ...problemReportPreview(escaped.repeat(1_000)),
        clientVersion: escaped.repeat(128),
        clientPlatform: escaped.repeat(128),
      })),
    };
    // Control characters fill most of the bound; it stays far below the 24 MiB it replaced.
    expect(bytes(tightest)).toBeGreaterThan(MAX_PROBLEM_REPORT_LIST_BYTES * 0.6);
    expect(MAX_PROBLEM_REPORT_LIST_BYTES).toBeLessThan(10 * 1_048_576);
  });

  it("downloads one report or a day's bundle with an optional message", () => {
    expect(ProblemReportDownloadRequestSchema.parse({ reportId: REPORT_ID })).toEqual({
      reportId: REPORT_ID,
    });
    expect(ProblemReportDownloadRequestSchema.safeParse({ reportId: "x" }).success).toBe(false);
    expect(ProblemBundleRequestSchema.parse({ day: "2026-12-06" })).toEqual({ day: "2026-12-06" });
    expect(
      ProblemBundleRequestSchema.parse({ day: "2026-12-06", message: "m".repeat(16_384) }).message,
    ).toHaveLength(16_384);
    for (const value of [
      { day: "2026-12-06", message: "m".repeat(16_385) },
      { day: "2026-12-06", other: 1 },
      { reportId: REPORT_ID, other: 1 },
    ])
      expect(
        ProblemBundleRequestSchema.safeParse(value).success ||
          ProblemReportDownloadRequestSchema.safeParse(value).success,
      ).toBe(false);
  });

  it("bounds a request body so the longest message fits whatever its characters", () => {
    expect(MAX_PROBLEM_BUNDLE_MESSAGE).toBe(16_384);
    expect(MAX_PROBLEM_REPORT_REQUEST_BYTES).toBe(16_384 * 6 + 1_024);
    const worst = JSON.stringify(
      ProblemBundleRequestSchema.parse({ day: "2026-12-06", message: "\u0001".repeat(16_384) }),
    );
    expect(new TextEncoder().encode(worst).length).toBeLessThanOrEqual(
      MAX_PROBLEM_REPORT_REQUEST_BYTES,
    );
    expect(new TextEncoder().encode(worst).length).toBeGreaterThan(16_384 * 6);
  });
});
