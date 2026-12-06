import { createHash } from "node:crypto";
import { existsSync, mkdirSync, symlinkSync } from "node:fs";
import type * as FileSystem from "node:fs/promises";
import { arch, hostname, platform, release, version } from "node:os";
import { join, relative, sep } from "node:path";

import { CURRENT_PROTOCOL_VERSION } from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createProblemReport,
  MAX_REPORT_MESSAGE,
  REPORT_FILE_BYTES,
  REPORT_LIMITS,
  REPORT_TOTAL_BYTES,
  stateRank,
  type ProblemReportRequest,
  type ProblemReportRuntime,
} from "./problem-report.boundary.js";
import { reportFolders } from "./report-folders.fixture.js";
import { MAX_KNOWN_SECRETS } from "./report-known-secrets.js";
import { canonicalStateDirectory } from "./student-state-directory.boundary.js";

/** How many more times the mocked file system opens a path before refusing; it still measures. */
const opensLeft = vi.hoisted(() => new Map<string, number>());

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof FileSystem>();
  return {
    ...actual,
    open: async (path: string, flags: string) => {
      const left = opensLeft.get(path);
      if (left === 0) throw new Error(`EACCES: ${path}`);
      if (left !== undefined) opensLeft.set(path, left - 1);
      return actual.open(path, flags);
    },
  };
});

afterEach(() => {
  opensLeft.clear();
});

const folder = reportFolders("marea-problem-report-");

const SESSION_TOKEN = "S".repeat(40);
const RUN_TOKEN = "R".repeat(40);
const ENV_TOKEN = "E".repeat(24);

/** Small limits, so large files stay small; the real ones are checked on their own. */
const LIMITS = {
  fileBytes: 4_096,
  totalBytes: 65_536,
  scan: { wholeBytes: 1_024, chunkBytes: 256, overlapBytes: 128 },
};

const runtime = (overrides: Partial<ProblemReportRuntime> = {}): ProblemReportRuntime => ({
  limits: LIMITS,
  now: () => new Date("2026-12-06T10:11:12.345Z"),
  reportId: () => "report:00000000-0000-4000-8000-000000000001",
  environment: {
    HOME: "/home/student",
    OPENROUTER_API_KEY: "secret",
    NOTE: SESSION_TOKEN,
    GITHUB_TOKEN: ENV_TOKEN,
  },
  user: () => "student",
  ...overrides,
});

function request(overrides: Partial<ProblemReportRequest> = {}): ProblemReportRequest {
  return {
    message: "It froze",
    clientVersion: "1.2.3",
    locale: "es",
    currentDirectory: "/courses/project",
    installRoot: undefined,
    stateRoot: folder(),
    serverUrl: undefined,
    server: { origin: null },
    ...overrides,
  };
}

describe("createProblemReport", () => {
  it("describes the client, the server answer and the environment", async () => {
    const report = await createProblemReport(
      request({ server: { origin: "https://teacher.example", status: 200 } }),
      runtime(),
    );
    expect(report).toMatchObject({
      format: "marea-problem-report",
      formatVersion: 1,
      reportId: "report:00000000-0000-4000-8000-000000000001",
      createdAt: "2026-12-06T10:11:12.345Z",
      message: "It froze",
      server: { origin: "https://teacher.example", status: 200 },
      environment: {
        GITHUB_TOKEN: "[redacted]",
        HOME: "/home/student",
        OPENROUTER_API_KEY: "[redacted]",
        NOTE: SESSION_TOKEN,
      },
      installation: [],
      state: [],
    });
    expect(report.client).toEqual({
      version: "1.2.3",
      protocolVersion: CURRENT_PROTOCOL_VERSION,
      locale: "es",
      platform: platform(),
      arch: arch(),
      osRelease: release(),
      osVersion: version(),
      hostname: hostname(),
      user: "student",
      runtime: process.versions,
      currentDirectory: "/courses/project",
      installRoot: null,
      stateRoot: report.client.stateRoot,
    });
    expect(report.client.stateRoot).toContain("marea-problem-report-");
  });

  it("collects the installation and the state, without earlier reports or credentials", async () => {
    const installRoot = folder({
      "preview.json": '{"serverUrl":"https://teacher.example"}',
      "programs/student-1/marea": "binary-ish",
      "bin/marea": "#!/bin/sh",
    });
    const directory = "student/abc";
    const stateRoot = folder({
      [`${directory}/credential.json`]: JSON.stringify({ token: SESSION_TOKEN }),
      [`${directory}/session.json`]: JSON.stringify({ run: { runToken: RUN_TOKEN } }),
      "client-log.jsonl": `{"event":"start","note":"${SESSION_TOKEN} and ${RUN_TOKEN}"}\n`,
      "reports/marea-report-old.json": "{}",
    });
    const report = await createProblemReport(
      request({
        installRoot,
        stateRoot,
        message: `token ${SESSION_TOKEN}`,
        server: { body: RUN_TOKEN },
      }),
      runtime(),
    );
    expect(report.installation).toEqual([
      { path: "bin/marea", bytes: 9, text: "#!/bin/sh" },
      { path: "preview.json", bytes: 39, text: '{"serverUrl":"https://teacher.example"}' },
    ]);
    expect(report.state).toEqual([
      {
        path: "client-log.jsonl",
        bytes: 113,
        text: '{"event":"start","note":"[redacted] and [redacted]"}\n',
      },
      { path: `${directory}/credential.json`, bytes: 52, omitted: "excluded" },
      {
        path: `${directory}/session.json`,
        bytes: 63,
        text: '{"run":{"runToken":"[redacted]"}}',
      },
    ]);
    expect(report.message).toBe("token [redacted]");
    expect(report.server).toEqual({ body: "[redacted]" });
    expect(report.environment.NOTE).toBe("[redacted]");
    expect(report.client.installRoot).toBe(installRoot);
    expect(JSON.stringify(report)).not.toContain(SESSION_TOKEN);
    expect(JSON.stringify(report)).not.toContain(RUN_TOKEN);
  });

  it("withholds only free text when a credential cannot be read", async () => {
    // Marea's tokens have no shape of their own: one never learned is only known as a secret
    // where it is declared, so no text the student or a server wrote is trusted.
    const stateRoot = folder({
      "credential.json": JSON.stringify({ token: SESSION_TOKEN }),
      "notes.txt": "kept",
    });
    opensLeft.set(join(stateRoot, "credential.json"), 0);
    const report = await createProblemReport(
      request({
        stateRoot,
        message: `my token ${SESSION_TOKEN}`,
        currentDirectory: `/courses/${SESSION_TOKEN}`,
        server: { origin: "https://teacher.example", status: 500, body: SESSION_TOKEN },
      }),
      runtime({ environment: { NOTE: SESSION_TOKEN, HOME: "/home/student" } }),
    );
    const unreachable = await createProblemReport(
      request({ stateRoot, server: { origin: "https://teacher.example", error: SESSION_TOKEN } }),
      runtime(),
    );
    expect(report.state).toEqual([
      { path: "credential.json", bytes: 52, omitted: "excluded" },
      { path: "notes.txt", bytes: 4, omitted: "unchecked" },
    ]);
    expect(report.message).toBe("[redacted]");
    expect(report.environment).toEqual({ HOME: "[redacted]", NOTE: "[redacted]" });
    expect(report.server).toEqual({
      origin: "https://teacher.example",
      status: 500,
      body: "[redacted]",
    });
    expect(unreachable.server).toEqual({ origin: "https://teacher.example", error: "[redacted]" });
    expect(report.client).toMatchObject({
      version: "1.2.3",
      platform: platform(),
      osRelease: release(),
      runtime: process.versions,
      currentDirectory: "[redacted]",
    });
    expect(JSON.stringify(report)).not.toContain(SESSION_TOKEN);
    expect(JSON.stringify(unreachable)).not.toContain(SESSION_TOKEN);
  });

  it("trusts free text again once every credential was read", async () => {
    const stateRoot = folder({ "credential.json": JSON.stringify({ token: SESSION_TOKEN }) });
    const report = await createProblemReport(
      request({ stateRoot, message: `my token ${SESSION_TOKEN}` }),
      runtime({ environment: { NOTE: SESSION_TOKEN } }),
    );
    expect(report.message).toBe("my token [redacted]");
    expect(report.environment).toEqual({ NOTE: "[redacted]" });
  });

  it("removes known secrets from file names and keys too, keeping each apart", async () => {
    const stateRoot = folder({
      "student/abc/credential.json": JSON.stringify({ token: SESSION_TOKEN }),
      [`student/abc/${SESSION_TOKEN}.log`]: "x",
      [`${ENV_TOKEN}.log`]: "y",
    });
    const installRoot = folder({ [`${ENV_TOKEN}.txt`]: "z" });
    const report = await createProblemReport(
      request({ stateRoot, installRoot, server: { [ENV_TOKEN]: 1, "[redacted]": 2 } }),
      runtime({ environment: { GITHUB_TOKEN: ENV_TOKEN, [SESSION_TOKEN]: "v" } }),
    );
    expect(report.installation.map((file) => file.path)).toEqual(["[redacted].txt"]);
    expect(report.state.map((file) => file.path)).toEqual([
      "[redacted].log",
      "student/abc/[redacted].log",
      "student/abc/credential.json",
    ]);
    expect(report.server).toEqual({ "[redacted]": 1, "[redacted] (2)": 2 });
    expect(report.environment).toEqual({ GITHUB_TOKEN: "[redacted]", "[redacted]": "v" });
    expect(JSON.stringify(report)).not.toContain(SESSION_TOKEN);
    expect(JSON.stringify(report)).not.toContain(ENV_TOKEN);
  });

  it("learns secrets from whole files, even when the report keeps only their end", async () => {
    const conversation = "x".repeat(LIMITS.fileBytes);
    const stateRoot = folder({
      "client-log.jsonl": `{"event":"start","detail":"run ${RUN_TOKEN}"}\n`,
      "session.jsonl": `{"runToken":"${RUN_TOKEN}","conversation":"${conversation}"}\n{"note":"pasted ${RUN_TOKEN} end"}`,
    });
    const report = await createProblemReport(request({ stateRoot }), runtime());
    expect(report.state.map((file) => file.truncated)).toEqual([undefined, true]);
    expect(report.state[1]?.text?.endsWith('"}\n{"note":"pasted [redacted] end"}')).toBe(true);
    expect(JSON.stringify(report)).not.toContain(RUN_TOKEN);
  });

  it("learns a secret declared anywhere in a file larger than one read", async () => {
    const declaration = `{"runToken":"${RUN_TOKEN}"}\n`;
    const filler = `${JSON.stringify({ text: "y".repeat(100) })}\n`.repeat(60);
    const stateRoot = folder({
      "events.jsonl": `${declaration}${filler}{"note":"copied ${RUN_TOKEN}"}\n`,
    });
    const report = await createProblemReport(request({ stateRoot }), runtime());
    expect(report.state[0]?.bytes).toBeGreaterThan(LIMITS.fileBytes);
    expect(report.state[0]?.text?.endsWith(`{"note":"copied [redacted]"}\n`)).toBe(true);
    expect(JSON.stringify(report)).not.toContain(RUN_TOKEN);
  });

  it("leaves out the content of a large file it could not read whole", async () => {
    const content = `{"runToken":"${RUN_TOKEN}"}\n${"x".repeat(LIMITS.fileBytes)}\nend`;
    const stateRoot = folder({ "session.json": content });
    opensLeft.set(join(stateRoot, "session.json"), 1);
    const report = await createProblemReport(request({ stateRoot }), runtime());
    expect(report.state).toEqual([
      { path: "session.json", bytes: Buffer.byteLength(content), omitted: "unchecked" },
    ]);
  });

  it("learns a credential written over several lines, and removes it wherever it was copied", async () => {
    const stateRoot = folder({
      "student/abc/credential.json": `{\n  "token":\n    "${SESSION_TOKEN}"\n}\n`,
      "client-log.jsonl": `{"note":"pasted ${SESSION_TOKEN}"}\n`,
    });
    const report = await createProblemReport(request({ stateRoot }), runtime({ environment: {} }));
    expect(report.state[0]?.text).toBe('{"note":"pasted [redacted]"}\n');
  });

  it("leaves out the logs and the projects of credentials it cannot read", async () => {
    const stateRoot = folder({
      "student/abc/credential.json": JSON.stringify({ token: SESSION_TOKEN }),
      "student/abc/session.json": `{"note":"${SESSION_TOKEN}"}`,
      "student/def/session.json": "other project",
      "student/ghi/credential.json": "{}",
      "student/ghi/session.json": "ghi",
      "client-log.jsonl": `{"note":"${SESSION_TOKEN}"}`,
    });
    opensLeft.set(join(stateRoot, "student/abc/credential.json"), 0);
    opensLeft.set(join(stateRoot, "student/ghi/credential.json"), 0);
    const report = await createProblemReport(request({ stateRoot }), runtime({ environment: {} }));
    expect(report.state).toEqual([
      { path: "client-log.jsonl", bytes: 51, omitted: "unchecked" },
      { path: "student/abc/credential.json", bytes: 52, omitted: "excluded" },
      { path: "student/abc/session.json", bytes: 51, omitted: "unchecked" },
      { path: "student/def/session.json", bytes: 13, text: "other project" },
      { path: "student/ghi/credential.json", bytes: 2, omitted: "excluded" },
      { path: "student/ghi/session.json", bytes: 3, omitted: "unchecked" },
    ]);
    expect(JSON.stringify(report)).not.toContain(SESSION_TOKEN);
  });

  it("lists a file it could not open, and leaves out the logs that might hold its secrets", async () => {
    const stateRoot = folder({ "client-log.jsonl": "log", "student/abc/session.json": "{}" });
    opensLeft.set(join(stateRoot, "student/abc/session.json"), 0);
    const report = await createProblemReport(request({ stateRoot }), runtime());
    expect(report.state).toEqual([
      { path: "client-log.jsonl", bytes: 3, omitted: "unchecked" },
      { path: "student/abc/session.json", bytes: 0, omitted: "unreadable" },
    ]);
  });

  it("leaves out an installation file it could not check, and only that one", async () => {
    const large = `${"x".repeat(LIMITS.fileBytes)}\n{}`;
    const installRoot = folder({ "a.json": large, "b.json": "[]", "c.json": "{}" });
    opensLeft.set(join(installRoot, "a.json"), 1);
    opensLeft.set(join(installRoot, "c.json"), 0);
    const report = await createProblemReport(request({ installRoot }), runtime());
    expect(report.installation).toEqual([
      { path: "a.json", bytes: Buffer.byteLength(large), omitted: "unchecked" },
      { path: "b.json", bytes: 2, text: "[]" },
      { path: "c.json", bytes: 0, omitted: "unreadable" },
    ]);
  });

  it("keeps no text it cannot trust beyond the most secrets it can remove", async () => {
    const lines = Array.from(
      { length: MAX_KNOWN_SECRETS + 1 },
      (_, index) => `{"token":"${String(index).padStart(16, "t")}"}`,
    );
    const installRoot = folder({ "a.json": "{}" });
    const stateRoot = folder({
      "a.log": lines.join("\n"),
      "b.log": "later",
      [`${ENV_TOKEN}.log`]: ENV_TOKEN,
    });
    const report = await createProblemReport(
      request({
        installRoot,
        stateRoot,
        message: `it froze ${ENV_TOKEN}`,
        server: { origin: "o", n: 1, [ENV_TOKEN]: ENV_TOKEN },
      }),
      runtime({ environment: { HOME: "/home/student", EMPTY: "", GITHUB_TOKEN: ENV_TOKEN } }),
    );
    expect(report.installation).toEqual([{ path: "[redacted]", bytes: 2, omitted: "unchecked" }]);
    expect(report.state.map((file) => [file.path, file.text])).toEqual([
      ["[redacted]", undefined],
      ["[redacted]", undefined],
      ["[redacted]", undefined],
    ]);
    expect(report.state[2]?.omitted).toBe("unchecked");
    expect(report.message).toBe("[redacted]");
    expect(report.environment).toEqual({
      "[redacted]": "",
      "[redacted] (2)": "[redacted]",
      "[redacted] (3)": "[redacted]",
    });
    expect(report.server).toEqual({
      "[redacted]": "[redacted]",
      "[redacted] (2)": 1,
      "[redacted] (3)": "[redacted]",
    });
    expect(Object.values(report.client)[0]).toBe("[redacted]");
    expect(JSON.stringify(report)).not.toContain(ENV_TOKEN);
  });

  it("removes the values of credential variables wherever they were copied", async () => {
    const stateRoot = folder({ "notes.txt": `export GH=${ENV_TOKEN}` });
    const report = await createProblemReport(
      request({ stateRoot, message: `my key ${ENV_TOKEN}` }),
      runtime(),
    );
    expect(report.state).toEqual([{ path: "notes.txt", bytes: 34, text: "export GH=[redacted]" }]);
    expect(report.message).toBe("my key [redacted]");
  });

  it("puts the state root's files and the current project's folder first", async () => {
    const serverUrl = "https://teacher.example";
    // The folder's name does not depend on the state root.
    const current = relative("/state", canonicalStateDirectory("/state", serverUrl, "/p"))
      .split(sep)
      .join("/");
    const files = {
      "student/0/session.json": "other",
      [`${current}/session.json`]: "current",
      "client-log.jsonl": "log",
    };
    const root = folder(files);
    const ordered = async (url: string | undefined) =>
      (
        await createProblemReport(
          request({ stateRoot: root, serverUrl: url, currentDirectory: "/p" }),
          runtime(),
        )
      ).state.map((file) => file.text);
    expect(current.startsWith("student/")).toBe(true);
    expect(await ordered(undefined)).toEqual(["log", "other", "current"]);
    expect(await ordered(serverUrl)).toEqual(["log", "current", "other"]);
  });

  it("puts the current project's legacy folder first, without moving it", async () => {
    const serverUrl = "https://teacher.example";
    const projects = folder();
    mkdirSync(join(projects, "real"));
    const project = join(projects, "link");
    symlinkSync(join(projects, "real"), project, "junction");
    const legacy = createHash("sha256").update(serverUrl).update("\0").update(project);
    const name = `student/${legacy.digest("hex")}`;
    const stateRoot = folder({
      "student/0/session.json": "other",
      [`${name}/session.json`]: "current",
    });
    const report = await createProblemReport(
      request({ stateRoot, serverUrl, currentDirectory: project }),
      runtime(),
    );
    expect(report.state.map((file) => file.text)).toEqual(["current", "other"]);
    expect(existsSync(join(stateRoot, name))).toBe(true);
  });

  it("ranks state paths", () => {
    const rank = stateRank("student/abc");
    expect(
      ["x.json", "student/abc/s.json", "student/abcd/s.json", "student/abc"].map(rank),
    ).toEqual([0, 1, 2, 2]);
    expect(stateRank(undefined)("student/abc/s.json")).toBe(2);
  });

  it("shares one content budget between the installation and the state", async () => {
    expect(REPORT_FILE_BYTES).toBe(4 * 1_048_576);
    expect(REPORT_TOTAL_BYTES).toBe(24 * 1_048_576);
    expect(REPORT_LIMITS).toEqual({
      fileBytes: REPORT_FILE_BYTES,
      totalBytes: REPORT_TOTAL_BYTES,
      scan: { wholeBytes: 20 * 1_048_576, chunkBytes: 4 * 1_048_576, overlapBytes: 65_536 },
    });
    // Each file, written as a JSON string with its quotes, takes exactly a sixth of the budget.
    const limits = { ...LIMITS, totalBytes: 6 * LIMITS.fileBytes };
    const big = "i".repeat(LIMITS.fileBytes - 2);
    const installRoot = folder(
      Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`${String(index)}.txt`, big])),
    );
    const stateRoot = folder({ "a.json": "{}" });
    const report = await createProblemReport(
      request({ installRoot, stateRoot }),
      runtime({ limits }),
    );
    expect(report.installation.every((file) => file.text !== undefined)).toBe(true);
    expect(report.state).toEqual([{ path: "a.json", bytes: 2, omitted: "budget" }]);
  });

  it("keeps a message within what a server accepts and an absent message absent", async () => {
    const long = await createProblemReport(
      request({ message: "m".repeat(MAX_REPORT_MESSAGE + 1) }),
      runtime(),
    );
    expect(long.message).toBe("m".repeat(MAX_REPORT_MESSAGE));
    const split = `${"m".repeat(MAX_REPORT_MESSAGE - 1)}😀`;
    const whole = `${"m".repeat(MAX_REPORT_MESSAGE - 2)}😀`;
    expect((await createProblemReport(request({ message: split }), runtime())).message).toBe(
      "m".repeat(MAX_REPORT_MESSAGE - 1),
    );
    expect((await createProblemReport(request({ message: whole }), runtime())).message).toBe(whole);
    expect((await createProblemReport(request({ message: null }), runtime())).message).toBeNull();
  });

  it("records no user when the system has none", async () => {
    const report = await createProblemReport(
      request(),
      runtime({
        user: () => {
          throw new Error("no passwd entry");
        },
      }),
    );
    expect(report.client.user).toBeNull();
  });

  it("uses the real clock, identity and environment by default", async () => {
    const report = await createProblemReport(request());
    expect(report.reportId).toMatch(/^report:[0-9a-f-]{36}$/u);
    expect(Date.parse(report.createdAt)).not.toBeNaN();
    expect(Object.keys(report.environment).length).toBeGreaterThan(0);
    expect(typeof report.client.user).toBe("string");
  });
});
