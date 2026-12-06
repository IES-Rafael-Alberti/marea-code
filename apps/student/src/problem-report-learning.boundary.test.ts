import { describe, expect, it } from "vitest";

import {
  createProblemReport,
  REPORT_LIMITS,
  type ProblemReportRequest,
  type ProblemReportRuntime,
} from "./problem-report.boundary.js";
import { reportFolders } from "./report-folders.fixture.js";
import { INVALID_SERVER_URL } from "./report-upload.boundary.js";

const folder = reportFolders("marea-report-learning-");

/**
 * Files over 4 KiB are read again whole: those over 1 KiB in 256-byte parts that overlap by 128,
 * and then their last line, up to 512 bytes.
 */
const SMALL = {
  fileBytes: 4_096,
  totalBytes: 1_048_576,
  scan: { wholeBytes: 1_024, chunkBytes: 256, overlapBytes: 128, lineBytes: 512 },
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

  it("keeps a state file written as one line of over a mebibyte", async () => {
    const token = "R".repeat(40);
    const state = JSON.stringify({ pending: ["p".repeat(1_100_000)], runToken: token });
    const result = await report(folder({ "state.json": state }), {}, REPORT_LIMITS);
    expect(result.message).toBe("It froze");
    expect(result.state[0]?.text).toBe(state.replace(token, "[redacted]"));
  });

  it("learns a value cut off across the last parts of a large listed file", async () => {
    const token = "abcdefghij".repeat(40);
    const credential = (value: string) => `{"padding":"${"p".repeat(1_000)}",\n"token":"${value}`;
    const stateRoot = folder({
      "student/abc/credential.json": credential(token),
      "client-log.jsonl": `{"note":"pasted ${token}"}\n`,
    });
    const { message, state } = await report(stateRoot);
    expect(message).toBe("It froze");
    expect(state[0]?.text).toBe('{"note":"pasted [redacted]"}\n');
    // A last line longer than is read again, ending inside a string, cannot be vouched for.
    const longer = credential(`${token}${"k".repeat(200)}`);
    expect((await report(folder({ "student/abc/credential.json": longer }))).message).toBe(
      "[redacted]",
    );
  });

  it("leaves unchecked a large file whose too long last line ends inside a string", async () => {
    const stateRoot = folder({
      "notes.log": `{"note":"${"a".repeat(5_000)}`,
      "plain.log": "a".repeat(5_000),
    });
    const result = await report(stateRoot);
    expect(result.state.map(({ path, omitted }) => [path, omitted])).toEqual([
      ["notes.log", "unchecked"],
      ["plain.log", "unchecked"],
    ]);
    expect(result.message).toBe("[redacted]");
    const plain = await report(folder({ "plain.log": "a".repeat(5_000) }));
    expect(plain.state[0]?.text).toBe("a".repeat(4_096));
  });

  it("keeps Marea's own words about the server when free text is withheld", async () => {
    const stateRoot = folder({ "notes.log": `{"note":"${"a".repeat(5_000)}` });
    const result = await report(stateRoot, { server: { origin: null, error: INVALID_SERVER_URL } });
    expect(result.message).toBe("[redacted]");
    expect(result.server).toEqual({ origin: null, error: "invalid server URL" });
  });
});
