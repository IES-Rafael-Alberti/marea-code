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

  it("leaves unchecked a large file whose last line is too long to read again", async () => {
    // A stray quote before the cut token does not hide it: the line is not trusted at all.
    const line = (padding: number) => `x" ${"y".repeat(padding)} "token":"${"z".repeat(40)}`;
    const large = (padding: number) => `{"pad":"${"p".repeat(5_000)}"}\n${line(padding)}`;
    const stateRoot = folder({ "notes.log": large(600), "plain.log": "a".repeat(5_000) });
    const result = await report(stateRoot);
    expect(result.state.map(({ path, omitted }) => [path, omitted])).toEqual([
      ["notes.log", "unchecked"],
      ["plain.log", "unchecked"],
    ]);
    expect(result.message).toBe("[redacted]");
    // A shorter one is read again and its cut token learned.
    const shorter = folder({ "student/abc/credential.json": large(100), "a.log": "z".repeat(40) });
    const learned = await report(shorter);
    expect([learned.message, learned.state[0]?.text]).toEqual(["It froze", "[redacted]"]);
  });

  it("leaves unlearned a credential that runs on past what the next part repeats", async () => {
    // Parts start every 128 bytes; a token opened at 127 or before is not whole in the next one.
    const file = (before: number, length: number) =>
      `${"x".repeat(before - 1)}\n"token":"${"t".repeat(length)}"\n${"n\n".repeat(600)}`;
    const reported = (before: number, length: number) =>
      report(folder({ "student/abc/credential.json": file(before, length) }));
    expect((await reported(128, 200)).message).toBe("It froze");
    expect((await reported(127, 200)).message).toBe("[redacted]");
    // Longer than the parts repeat, the token never stands whole in one part.
    expect((await reported(10, 300)).message).toBe("[redacted]");
  });

  it("leaves unlearned a credential name whose value starts past what the next part repeats", async () => {
    const token = "t".repeat(40);
    const spaces = " ".repeat(300);
    for (const field of [
      `"token":${spaces}"${token}"`,
      `"token": [${spaces}"${token}"]`,
      String.raw`"c":"{\"token\":${spaces}\"${token}\"}"`,
    ]) {
      const credential = `{${field}}\n${"n\n".repeat(600)}`;
      const stateRoot = folder({ "student/abc/credential.json": credential });
      expect((await report(stateRoot)).message).toBe("[redacted]");
    }
    // A name whose value starts within what the next part repeats is learned there.
    const near = `{"token":${" ".repeat(50)}"${token}"}\n${"n\n".repeat(600)}`;
    expect((await report(folder({ "student/abc/credential.json": near }))).message).toBe(
      "It froze",
    );
  });

  it("keeps Marea's own words about the server when free text is withheld", async () => {
    const stateRoot = folder({ "notes.log": `{"note":"${"a".repeat(5_000)}` });
    const result = await report(stateRoot, { server: { origin: null, error: INVALID_SERVER_URL } });
    expect(result.message).toBe("[redacted]");
    expect(result.server).toEqual({ origin: null, error: "invalid server URL" });
  });
});
