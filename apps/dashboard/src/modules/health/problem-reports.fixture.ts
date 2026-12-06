import { ProblemReportListResponseSchema } from "@marea/protocol";

export const REPORT_ID = "report:7f8c2a10-d9cb-469f-a165-70867728950e";

export const problemList = ProblemReportListResponseSchema.parse({
  day: "2026-12-06",
  zone: "Europe/Madrid",
  from: "2026-12-05T23:00:00.000Z",
  to: "2026-12-06T23:00:00.000Z",
  reports: [
    {
      reportId: REPORT_ID,
      receivedAt: "2026-12-06T10:00:00.000Z",
      identified: true,
      studentName: "Ana",
      message: "No arranca",
      messageTruncated: false,
      clientVersion: "0.1.0-preview.53",
      clientPlatform: "win32-x64",
      rawBytes: 1_024,
    },
    {
      reportId: "report:00000001-d9cb-469f-a165-70867728950e",
      receivedAt: "2026-12-06T11:00:00.000Z",
      identified: false,
      studentName: null,
      message: null,
      messageTruncated: false,
      clientVersion: null,
      clientPlatform: null,
      rawBytes: 10,
    },
  ],
});
