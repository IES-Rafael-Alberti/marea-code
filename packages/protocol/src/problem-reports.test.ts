import { describe, expect, it } from "vitest";

import {
  MAX_PROBLEM_REPORT_BYTES,
  MAX_PROBLEM_REPORT_UPLOAD_BYTES,
  MAX_UNIDENTIFIED_PROBLEM_REPORT_BYTES,
  MAX_UNIDENTIFIED_PROBLEM_REPORT_UPLOAD_BYTES,
  PROBLEM_REPORT_CONTENT_TYPE,
  PROBLEM_REPORT_FORMAT,
  PROBLEM_REPORT_ID_HEADER,
  PROBLEM_REPORT_PATH,
  PROBLEM_REPORTS_CAPABILITY,
  ProblemReportEnvelopeSchema,
  ProblemReportIdSchema,
  ProblemReportReceiptSchema,
} from "./problem-reports.js";

const reportId = "report:0f8fad5b-d9cb-469f-a165-70867728950e";
const envelope = {
  format: "marea-problem-report",
  formatVersion: 1,
  reportId,
  createdAt: "2026-12-06T10:00:00.000Z",
  message: "No he podido iniciar",
};

describe("problem reports", () => {
  it("names the capability, route, format and limits", () => {
    expect(PROBLEM_REPORTS_CAPABILITY).toBe("marea.reports");
    expect(PROBLEM_REPORT_PATH).toBe("/v1/reports");
    expect(PROBLEM_REPORT_ID_HEADER).toBe("x-marea-report-id");
    expect(PROBLEM_REPORT_FORMAT).toBe("marea-problem-report");
    expect(PROBLEM_REPORT_CONTENT_TYPE).toBe("application/gzip");
    expect(MAX_PROBLEM_REPORT_UPLOAD_BYTES).toBe(16_777_216);
    expect(MAX_PROBLEM_REPORT_BYTES).toBe(33_554_432);
    expect(MAX_UNIDENTIFIED_PROBLEM_REPORT_UPLOAD_BYTES).toBe(4_194_304);
    expect(MAX_UNIDENTIFIED_PROBLEM_REPORT_BYTES).toBe(16_777_216);
  });

  it("accepts only lowercase UUID report identifiers", () => {
    expect(ProblemReportIdSchema.parse(reportId)).toBe(reportId);
    for (const invalid of [
      "report:0F8FAD5B-D9CB-469F-A165-70867728950E",
      "0f8fad5b-d9cb-469f-a165-70867728950e",
      `${reportId}x`,
      `x${reportId}`,
      "report:0f8fad5b-d9cb-469f-a165-70867728950",
    ])
      expect(ProblemReportIdSchema.safeParse(invalid).success).toBe(false);
  });

  it("checks the envelope and keeps every other field as sent", () => {
    const report = { ...envelope, state: [{ path: "session.json" }], client: { version: "x" } };
    expect(ProblemReportEnvelopeSchema.parse(report)).toEqual(report);
    expect(ProblemReportEnvelopeSchema.parse({ ...envelope, message: null }).message).toBeNull();
    expect(
      ProblemReportEnvelopeSchema.safeParse({ ...envelope, message: "x".repeat(16_384) }).success,
    ).toBe(true);
    for (const invalid of [
      { ...envelope, format: "other" },
      { ...envelope, formatVersion: 2 },
      { ...envelope, reportId: "report:x" },
      { ...envelope, createdAt: "2026-12-06T10:00:00+01:00" },
      { ...envelope, message: "x".repeat(16_385) },
      { ...envelope, message: undefined },
    ])
      expect(ProblemReportEnvelopeSchema.safeParse(invalid).success).toBe(false);
  });

  it("describes the receipt strictly", () => {
    const receipt = { reportId, receivedAt: "2026-12-06T10:00:01.000Z", identified: false };
    expect(ProblemReportReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(ProblemReportReceiptSchema.safeParse({ ...receipt, extra: 1 }).success).toBe(false);
    expect(ProblemReportReceiptSchema.safeParse({ ...receipt, identified: "no" }).success).toBe(
      false,
    );
  });
});
