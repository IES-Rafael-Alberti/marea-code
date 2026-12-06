import { chmodSync } from "node:fs";
import { arch, hostname, platform, release, version } from "node:os";
import { join } from "node:path";

import { CURRENT_PROTOCOL_VERSION } from "@marea/protocol";
import { describe, expect, it } from "vitest";

import {
  createProblemReport,
  installationFilter,
  MAX_REPORT_MESSAGE,
  REPORT_FILE_BYTES,
  REPORT_TOTAL_BYTES,
  stateFilter,
  type ProblemReportRequest,
  type ProblemReportRuntime,
} from "./problem-report.boundary.js";
import { reportFolders } from "./report-folders.fixture.js";

const folder = reportFolders("marea-problem-report-");

const SESSION_TOKEN = "S".repeat(40);
const RUN_TOKEN = "R".repeat(40);

const runtime = (overrides: Partial<ProblemReportRuntime> = {}): ProblemReportRuntime => ({
  now: () => new Date("2026-12-06T10:11:12.345Z"),
  reportId: () => "report:00000000-0000-4000-8000-000000000001",
  environment: { HOME: "/home/student", OPENROUTER_API_KEY: "secret", NOTE: SESSION_TOKEN },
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
    server: { origin: null },
    ...overrides,
  };
}

describe("filters", () => {
  it.each([
    ["preview.json", "read"],
    ["notes.txt", "read"],
    ["programs/active.json", "read"],
    ["programs/active.txt", "read"],
    ["programs/student-1.0.0/manifest.json", "read"],
    ["bin/marea", "read"],
    ["bin/marea-report.cmd", "read"],
    ["programs/student-1.0.0/marea", "skip"],
    ["programs/student-1.0.0/sub/manifest.json", "skip"],
    ["programs/other.json", "skip"],
    ["student-state/settings.json", "skip"],
    ["bin/nested/x", "skip"],
    ["preview.jsonl", "skip"],
    ["xpreview.json/y", "skip"],
  ])("the installation reads %s: %s", (path, decision) => {
    expect(installationFilter(path)).toBe(decision);
  });

  it.each([
    ["reports", "skip"],
    ["reports/marea-report-1.json", "skip"],
    ["reportsx/file", "read"],
    ["student/abc/credential.json", "list"],
    ["credential.json", "list"],
    ["student/abc/credential.json.bak", "read"],
    ["student/abc/session.json", "read"],
    ["client-log.jsonl", "read"],
  ])("the state reads %s: %s", (path, decision) => {
    expect(stateFilter(path)).toBe(decision);
  });
});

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
      environment: { HOME: "/home/student", OPENROUTER_API_KEY: "[redacted]", NOTE: SESSION_TOKEN },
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

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "keeps going when a credential cannot be read",
    async () => {
      const stateRoot = folder({ "credential.json": JSON.stringify({ token: SESSION_TOKEN }) });
      chmodSync(join(stateRoot, "credential.json"), 0o000);
      const report = await createProblemReport(request({ stateRoot }), runtime());
      expect(report.state).toEqual([{ path: "credential.json", bytes: 52, omitted: "excluded" }]);
    },
  );

  it("shares one content budget between the installation and the state", async () => {
    expect(REPORT_FILE_BYTES).toBe(4 * 1_048_576);
    expect(REPORT_TOTAL_BYTES).toBe(24 * 1_048_576);
    const big = "i".repeat(REPORT_FILE_BYTES);
    const installRoot = folder(
      Object.fromEntries(Array.from({ length: 6 }, (_, index) => [`${String(index)}.txt`, big])),
    );
    const stateRoot = folder({ "a.json": "{}" });
    const report = await createProblemReport(request({ installRoot, stateRoot }), runtime());
    expect(report.installation.every((file) => file.text !== undefined)).toBe(true);
    expect(report.state).toEqual([{ path: "a.json", bytes: 2, omitted: "budget" }]);
  });

  it("keeps a message within what a server accepts and an absent message absent", async () => {
    const long = await createProblemReport(
      request({ message: "m".repeat(MAX_REPORT_MESSAGE + 1) }),
      runtime(),
    );
    expect(long.message).toBe("m".repeat(MAX_REPORT_MESSAGE));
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
