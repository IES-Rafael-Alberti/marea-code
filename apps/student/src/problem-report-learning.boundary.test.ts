import { describe, expect, it } from "vitest";

import {
  createProblemReport,
  type ProblemReportRequest,
  type ProblemReportRuntime,
} from "./problem-report.boundary.js";
import { reportFolders } from "./report-folders.fixture.js";
import { CUT_LINE_LIMIT } from "./report-redaction.boundary.js";
import { INVALID_SERVER_URL } from "./report-upload.boundary.js";

const folder = reportFolders("marea-report-learning-");

/** Files over 4 KiB are read whole in 256-byte parts that overlap by 128. */
const SMALL = {
  fileBytes: 4_096,
  totalBytes: 1_048_576,
  scan: { wholeBytes: 1_024, chunkBytes: 256, overlapBytes: 128 },
};

const report = (
  stateRoot: string,
  details: Partial<ProblemReportRequest> = {},
  limits: ProblemReportRuntime["limits"] = SMALL,
) =>
  createProblemReport(
    {
      message: "It froze",
      clientVersion: "1.2.3",
      locale: "es",
      currentDirectory: "/courses/project",
      installRoot: undefined,
      stateRoot,
      serverUrl: undefined,
      server: { origin: null },
      ...details,
    },
    {
      limits,
      now: () => new Date("2026-12-06T10:11:12.345Z"),
      reportId: () => "report:00000000-0000-4000-8000-000000000001",
      environment: {},
      user: () => "student",
    },
  );

describe("createProblemReport learning", () => {
  it("learns a value cut off only where its file ends, not where a part of it does", async () => {
    const token = "abcdefghijklmnopqrstuvwxyz0123456789ABCD";
    // The first part ends 26 characters into the token; ordinary text that only shares those
    // characters with it stays.
    const content = [
      "a".repeat(219),
      `{"token":"${token}"}`,
      ...Array.from({ length: 2_400 }, () => "x"),
      `note abcdefghijklmnopqrstuvwxyz! and ${token}`,
      "",
    ].join("\n");
    const { state } = await report(folder({ "session.log": content }));
    expect(state[0]?.truncated).toBe(true);
    expect(state[0]?.text?.endsWith("note abcdefghijklmnopqrstuvwxyz! and [redacted]\n")).toBe(
      true,
    );
  });

  it("learns a credential cut off at the end of a file, over several lines", async () => {
    const token = "T".repeat(40);
    const stateRoot = folder({
      "student/abc/session.json": `{\r\n  "runToken":\r\n    "${token}`,
      "client-log.jsonl": `{"note":"pasted ${token}"}\n`,
    });
    const { state } = await report(stateRoot);
    expect(state[0]?.text).toBe('{"note":"pasted [redacted]"}\n');
  });

  it("leaves unchecked a file that ends in a line too long to search", async () => {
    const stateRoot = folder({ "notes.log": "a".repeat(CUT_LINE_LIMIT + 1) });
    const limits = { ...SMALL, fileBytes: 2 * CUT_LINE_LIMIT, totalBytes: 4 * CUT_LINE_LIMIT };
    const result = await report(stateRoot, {}, limits);
    expect(result.state).toEqual([
      { path: "notes.log", bytes: CUT_LINE_LIMIT + 1, omitted: "unchecked" },
    ]);
    expect(result.message).toBe("[redacted]");
  }, 60_000);

  it("keeps Marea's own words about the server when free text is withheld", async () => {
    const stateRoot = folder({ "notes.log": "a".repeat(CUT_LINE_LIMIT + 1) });
    const limits = { ...SMALL, fileBytes: 2 * CUT_LINE_LIMIT, totalBytes: 4 * CUT_LINE_LIMIT };
    const result = await report(
      stateRoot,
      { server: { origin: null, error: INVALID_SERVER_URL } },
      limits,
    );
    expect(result.server).toEqual({ origin: null, error: "invalid server URL" });
  }, 60_000);
});
