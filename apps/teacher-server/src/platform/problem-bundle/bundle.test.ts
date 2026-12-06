import { afterEach, describe, expect, it, vi } from "vitest";

import { NodeSqliteTestDatabase } from "../../../test-support/node-sqlite-database.boundary.js";
import { id } from "../persistence/problem-report-store.fixture.js";
import {
  BUNDLE_LIMITS,
  bundleFiles,
  bundleName,
  bytesOf,
  type BundleInput,
  type BundleLimits,
} from "./bundle.js";
import {
  collectDatabaseEvidence,
  DATABASE_EVIDENCE_LIMITS,
  SESSION_GONE,
  type DatabaseEvidence,
  type SessionEntry,
  type StudentReportEntry,
} from "./database.boundary.js";
import type { InstallationEvidence } from "./installation.boundary.js";
import { DAY, evidenceDatabase, noPause, PLANTED_SECRETS } from "./problem-bundle.fixture.js";
import type { DayLog } from "./server-log-reader.boundary.js";

const open: NodeSqliteTestDatabase[] = [];
afterEach(() => {
  for (const database of open.splice(0)) database.close();
});
function evidence(): Promise<DatabaseEvidence> {
  const database = evidenceDatabase();
  open.push(database);
  return collectDatabaseEvidence(database, DAY, noPause);
}

const INSTALLATION: InstallationEvidence = {
  files: [{ name: "server/installation.json", value: {} }],
  serverVersion: "0.1.0-preview.53",
  schemaVersion: 20,
  supportedSchemaVersion: 20,
  databasePath: "/data/marea.sqlite",
  problems: [],
};
const ERROR = { at: "2026-12-06T10:00:00.000Z", text: "Teacher host did not start" };
const LOG: DayLog = {
  text: `${JSON.stringify(ERROR)}\n`,
  lines: 1,
  omittedLines: 0,
  unreadableLines: 0,
  errors: [ERROR],
  missing: false,
};
function input(values: Partial<BundleInput>): BundleInput {
  return {
    generatedAt: "2026-12-06T12:00:00.000Z",
    day: DAY,
    message: "Bearer abc-12345678 no funciona",
    installation: INSTALLATION,
    log: LOG,
    database: null,
    databaseProblem: null,
    databaseImmutable: false,
    ...values,
  };
}
const content = (files: readonly { name: string; content: string }[], name: string) =>
  files.find((file) => file.name === name)?.content;
const safe = (value: string) => value.replace(/[^A-Za-z0-9._-]/gu, "_");

function report(
  reportId: string,
  rawBytes: number,
  load: () => Promise<string | undefined>,
): StudentReportEntry {
  return {
    reportId,
    receivedAt: "2026-12-06T10:00:00.000Z",
    createdAt: "2026-12-06T10:00:00.000Z",
    identified: false,
    studentId: null,
    studentDisplayName: null,
    classId: null,
    runId: null,
    remoteAddress: null,
    message: null,
    clientVersion: null,
    clientPlatform: null,
    compressedBytes: 1,
    rawBytes,
    load,
  };
}
function session(
  runId: string,
  size: SessionEntry["size"],
  load: SessionEntry["load"] = () => SESSION_GONE.deleted,
): SessionEntry {
  return { runId, size, load };
}
const NO_EVIDENCE: DatabaseEvidence = {
  reports: [],
  turnDiagnostics: [],
  omittedTurnDiagnostics: 0,
  unreadableTurnDiagnostics: 0,
  attempts: [],
  attemptsTruncated: false,
  uncorrelatedRequests: 0,
  truncatedRequests: 0,
  sessions: [],
  omittedSessions: 0,
  problems: [],
  limits: DATABASE_EVIDENCE_LIMITS,
};

describe("the bundle's files", () => {
  it("puts what explains the incidents first and leaves no secret behind", async () => {
    const files = await bundleFiles(input({ database: await evidence() }), noPause);
    expect(BUNDLE_LIMITS).toEqual({
      totalBytes: 96 * 1_048_576,
      logBytes: 16 * 1_048_576,
      incidentBytes: 4 * 1_048_576,
      sessionBytes: 8 * 1_048_576,
      sessionEvents: 5_000,
    });
    expect(files.map((file) => file.name)).toEqual([
      "README.txt",
      "server/installation.json",
      "teacher-incidents.json",
      "correlation.json",
      "turn-diagnostics.jsonl",
      "provider-attempts.jsonl",
      "student-reports/index.json",
      "logs/server.jsonl",
      `student-reports/${safe(id(1))}.json`,
      `student-reports/${safe(id(2))}.json`,
      "conversations/run_diag.md",
      "conversations/run_diag.json",
      "conversations/run_report.md",
      "conversations/run_report.json",
      "conversations/run_failed.md",
      "conversations/run_failed.json",
    ]);
    expect(JSON.parse(content(files, "teacher-incidents.json") ?? "")).toEqual({
      message: "Bearer [REDACTED] no funciona",
      serverErrors: [ERROR],
    });
    const text = files.map((file) => file.content).join("\n");
    for (const secret of [...PLANTED_SECRETS, "abc-12345678"]) expect(text).not.toContain(secret);
    expect(content(files, "turn-diagnostics.jsonl")).toContain("Bearer [REDACTED]");
    expect(content(files, "turn-diagnostics.jsonl")?.split("\n")).toHaveLength(2);
    const records = (name: string) =>
      (content(files, name) ?? "")
        .split("\n")
        .map((line) => line === "" || (JSON.parse(line) as object));
    expect(records("provider-attempts.jsonl")).toEqual([
      expect.objectContaining({ runId: "run:diag" }),
      expect.objectContaining({ runId: "run:failed" }),
      expect.objectContaining({ runId: "run:quiet" }),
      true,
    ]);
    expect(content(files, "logs/server.jsonl")).toBe(LOG.text);
    expect(JSON.parse(content(files, "student-reports/index.json") ?? "")).toEqual([
      expect.not.objectContaining({ load: expect.anything() as unknown }),
      expect.objectContaining({ reportId: id(2), message: "Bearer [REDACTED]" }),
    ]);
    // A report stays the JSON it was, its secrets blanked field by field.
    expect(JSON.parse(content(files, `student-reports/${safe(id(1))}.json`) ?? "")).toMatchObject({
      env: 'OPENROUTER_API_KEY="[REDACTED]" API_KEY="[REDACTED]" PASSWORD=[REDACTED]',
      notes: "token: [REDACTED]",
      headers: { authorization: "[REDACTED]" },
    });
    expect(content(files, "conversations/run_diag.md")).toContain("hola, my password: [REDACTED]");
    expect(JSON.parse(content(files, "conversations/run_diag.json") ?? "")).toMatchObject({
      runId: "run:diag",
    });
    const readme = content(files, "README.txt") ?? "";
    for (const line of [
      "Generated: 2026-12-06T12:00:00.000Z",
      "Day: 2026-12-06 (server time zone Europe/Madrid)",
      "UTC interval: 2026-12-05T23:00:00.000Z to 2026-12-06T23:00:00.000Z (end excluded)",
      "Server version: 0.1.0-preview.53",
      "Database schema: 20 (this program supports 20)",
      "Teacher's message:\nBearer [REDACTED] no funciona\n",
      "  Student problem reports: 2\n",
      "  Turn diagnostics: 1\n",
      "  Provider attempts: 3 (2 failed)\n",
      "  Conversations of sessions with incidents: 3\n",
      "  Server log lines: 1\n",
      "  Server errors in the log: 1\n",
      "Missing or incomplete parts:\n  (none)\n",
      "Contents:\n  README.txt: this index.\n  server/installation.json (3 bytes)\n",
    ])
      expect(readme).toContain(line);
    // As many provider-failure incidents as failed calls counted above.
    const incidents = JSON.parse(content(files, "correlation.json") ?? "") as {
      incidents: { kind: string }[];
    };
    expect(
      incidents.incidents.filter((incident) => incident.kind === "provider-failure"),
    ).toHaveLength(2);
  });

  it("says what is missing and leaves out what does not fit before making it", async () => {
    const files = await bundleFiles(
      input({
        message: null,
        installation: {
          ...INSTALLATION,
          serverVersion: null,
          schemaVersion: null,
          problems: ["Installation status: Error: gone"],
        },
        log: {
          ...LOG,
          text: "",
          lines: 0,
          errors: [],
          missing: true,
          omittedLines: 2,
          unreadableLines: 3,
        },
        databaseProblem: "unreadable: Error: nope",
        databaseImmutable: true,
      }),
      noPause,
      { ...BUNDLE_LIMITS, totalBytes: 3 },
    );
    expect(files.map((file) => file.name)).toEqual([
      "README.txt",
      "server/installation.json",
      "logs/server.jsonl",
    ]);
    const readme = content(files, "README.txt") ?? "";
    const incidents = `${JSON.stringify({ message: null, serverErrors: [] }, null, 2)}\n`;
    for (const line of [
      "Server version: unknown",
      "Database schema: unknown (this program supports 20)",
      "Teacher's message:\n(none)\n",
      "  Student problem reports: unavailable\n",
      "  Turn diagnostics: unavailable\n",
      "  Provider attempts: unavailable (0 failed)\n",
      "  Conversations of sessions with incidents: 0\n",
      [
        "Missing or incomplete parts:",
        "  - Database: unreadable: Error: nope",
        "  - Database: read as immutable: uncheckpointed changes would not be included.",
        "  - Installation status: Error: gone",
        "  - Server log: no log file for this day.",
        "  - Server log: 2 older lines left out (size limit).",
        "  - Server log: 3 unreadable lines skipped.",
        `  - Left out to keep the bundle small: teacher-incidents.json (${String(Buffer.byteLength(incidents))} bytes or more).`,
        "",
      ].join("\n"),
      "  logs/server.jsonl (0 bytes)\n",
    ])
      expect(readme).toContain(line);
    expect(readme).toMatchSnapshot();
  });

  it("lists what the database could not give", async () => {
    const database: DatabaseEvidence = {
      reports: null,
      turnDiagnostics: null,
      omittedTurnDiagnostics: 4,
      unreadableTurnDiagnostics: 3,
      attempts: null,
      attemptsTruncated: true,
      uncorrelatedRequests: 5,
      truncatedRequests: 6,
      sessions: [],
      omittedSessions: 2,
      problems: ["Turn diagnostics: Error: broken"],
      limits: { ...DATABASE_EVIDENCE_LIMITS, correlatedRequests: 7, attemptsPerRequest: 8 },
    };
    const files = await bundleFiles(input({ database }), noPause);
    expect(JSON.parse(content(files, "correlation.json") ?? "")).toMatchObject({ incidents: [] });
    expect(content(files, "turn-diagnostics.jsonl")).toBe("");
    expect(content(files, "provider-attempts.jsonl")).toBe("");
    expect(content(files, "student-reports/index.json")).toBe("[]\n");
    expect(content(files, "README.txt")).toContain(
      [
        "  - Turn diagnostics: Error: broken",
        "  - Turn diagnostics: 4 newer ones left out (count or size limit).",
        "  - Turn diagnostics: 3 stored events could not be read and were skipped.",
        "  - Provider attempts: more than the limit; the oldest are included.",
        "  - Provider attempts: 5 diagnosed requests past the first 7 were not looked up on other days.",
        "  - Provider attempts: 6 diagnosed requests have more than 8 calls; only the first 8 of each were looked up.",
        "  - Conversations: 2 sessions with incidents left out.",
        "",
      ].join("\n"),
    );
    // Only conversations count as conversations, whatever else is Markdown.
    const notes = { ...INSTALLATION, files: [{ name: "server/notes.md", value: "x" }] };
    const quiet = await bundleFiles(input({ database: NO_EVIDENCE, installation: notes }), noPause);
    expect(content(quiet, "README.txt")).toContain("Missing or incomplete parts:\n  (none)\n");
    expect(content(quiet, "README.txt")).toContain(
      "  Conversations of sessions with incidents: 0\n",
    );
  });

  it("reads a report or a session only once it fits, and notes every one left out", async () => {
    const limits: BundleLimits = { ...BUNDLE_LIMITS, sessionBytes: 100, sessionEvents: 3 };
    const loads = {
      big: vi.fn(() => Promise.resolve("{}")),
      gone: vi.fn(() => Promise.resolve(undefined)),
      bad: vi.fn(() => Promise.reject(new Error("boom"))),
      grown: vi.fn(() => Promise.resolve(JSON.stringify({ text: "x".repeat(200) }))),
      fits: vi.fn(() => Promise.resolve('{"token":"x1"}')),
      text: vi.fn(() => Promise.resolve("not json, token=abc")),
    };
    const reports = [
      report("big", 101, loads.big),
      report("gone", 1, loads.gone),
      report("bad", 1, loads.bad),
      report("grown", 1, loads.grown),
      report("fits", 2, loads.fits),
      report("text", 1, loads.text),
    ];
    const gone = () => SESSION_GONE.deleted;
    const sessions = {
      heavy: vi.fn(gone),
      chatty: vi.fn(gone),
      costly: vi.fn(gone),
      edge: vi.fn(gone),
      gone: vi.fn(gone),
    };
    const database: DatabaseEvidence = {
      ...NO_EVIDENCE,
      reports,
      sessions: [
        session("heavy", { bytes: 101, events: 1, attempts: 0 }, sessions.heavy),
        session("chatty", { bytes: 1, events: 4, attempts: 0 }, sessions.chatty),
        session("costly", { bytes: 1, events: 0, attempts: 4 }, sessions.costly),
        session("edge", { bytes: 100, events: 3, attempts: 3 }, sessions.edge),
        session("gone", { bytes: 1, events: 1, attempts: 1 }, sessions.gone),
      ],
    };
    // What every report and session leaves room for, after the parts always included.
    const fixed = await bundleFiles(
      input({
        database: {
          ...database,
          reports: reports.map((entry) => ({ ...entry, load: () => Promise.resolve(undefined) })),
          sessions: [],
        },
      }),
      noPause,
      limits,
    );
    const room = 100;
    const files = await bundleFiles(input({ database }), noPause, {
      ...limits,
      totalBytes: bytesOf(fixed.slice(1)) + room,
    });
    expect(loads.big).not.toHaveBeenCalled();
    for (const load of [loads.gone, loads.bad, loads.grown, loads.fits, loads.text])
      expect(load).toHaveBeenCalledOnce();
    expect(sessions.heavy).not.toHaveBeenCalled();
    expect(sessions.chatty).not.toHaveBeenCalled();
    expect(sessions.costly).not.toHaveBeenCalled();
    expect(sessions.edge).not.toHaveBeenCalled();
    expect(sessions.gone).toHaveBeenCalledOnce();
    expect(content(files, "student-reports/fits.json")).toBe('{"token":"[REDACTED]"}');
    expect(content(files, "student-reports/text.json")).toBe("not json, token=[REDACTED]");
    const grown = Buffer.byteLength(JSON.stringify({ text: "x".repeat(200) }));
    expect(content(files, "README.txt")).toContain(
      [
        "  - Left out to keep the bundle small: student-reports/big.json (101 bytes or more).",
        "  - Left out student-reports/gone.json: it was deleted while the bundle was being made.",
        "  - Left out student-reports/bad.json: it could not be read (Error: boom).",
        `  - Left out to keep the bundle small: student-reports/grown.json (${String(grown)} bytes).`,
        "  - Left out conversations/heavy.md and .json: the session is too large (101 bytes in 1 events, 0 calls; at most 100 bytes and 3 events or calls).",
        "  - Left out conversations/chatty.md and .json: the session is too large (1 bytes in 4 events, 0 calls; at most 100 bytes and 3 events or calls).",
        "  - Left out conversations/costly.md and .json: the session is too large (1 bytes in 0 events, 4 calls; at most 100 bytes and 3 events or calls).",
        "  - Left out to keep the bundle small: conversations/edge.md and .json (100 bytes or more).",
        "  - Left out conversations/gone.md and .json: it was deleted while the bundle was being made.",
        "",
      ].join("\n"),
    );
    // What exactly fills the room is kept.
    const alone = (load: StudentReportEntry["load"]) =>
      input({ database: { ...NO_EVIDENCE, reports: [report("fits", 22, load)] } });
    const base = await bundleFiles(
      alone(() => Promise.resolve(undefined)),
      noPause,
      limits,
    );
    const exact = await bundleFiles(alone(loads.fits), noPause, {
      ...limits,
      totalBytes: bytesOf(base.slice(1)) + 22,
    });
    expect(content(exact, "student-reports/fits.json")).toBe('{"token":"[REDACTED]"}');
  });

  it("keeps the newest server errors that fit in teacher-incidents.json and says how many it left out", async () => {
    const errors = ["a", "b", "c"].map((text, index) => ({
      at: `2026-12-06T10:00:0${String(index)}.000Z`,
      text: `${text} failed token=planted${String(index)}`,
    }));
    const log = { ...LOG, errors };
    const incidents = async (incidentBytes: number) => {
      const files = await bundleFiles(input({ log, message: "x" }), noPause, {
        ...BUNDLE_LIMITS,
        incidentBytes,
      });
      const text = content(files, "teacher-incidents.json") ?? "";
      const parsed = JSON.parse(text) as { message: string; serverErrors: { text: string }[] };
      return {
        text,
        message: parsed.message,
        kept: parsed.serverErrors.map((error) => error.text.slice(0, 1)),
        readme: content(files, "README.txt") ?? "",
      };
    };
    const whole = await incidents(BUNDLE_LIMITS.incidentBytes);
    expect(whole.kept).toEqual(["a", "b", "c"]);
    expect(whole.message).toBe("x");
    expect(whole.text).not.toContain("planted");
    expect(whole.text).toContain('\n    {"at":"2026-12-06T10:00:00.000Z"');
    const size = Buffer.byteLength(whole.text);
    const exact = await incidents(size);
    expect(exact.text).toBe(whole.text);
    expect(exact.readme).toContain("Missing or incomplete parts:\n  (none)\n");
    const less = await incidents(size - 1);
    expect(less.kept).toEqual(["b", "c"]);
    expect(less.readme).toContain(
      `  - teacher-incidents.json: 1 older server errors left out (size limit of ${String(size - 1)} bytes); logs/server.jsonl may still hold them.\n`,
    );
    const none = await incidents(0);
    expect(none.kept).toEqual([]);
    expect(none.text).toBe('{\n  "message": "x",\n  "serverErrors": []\n}\n');
    expect(none.readme).toContain("teacher-incidents.json: 3 older server errors left out");
  });

  it("pauses between its steps", async () => {
    const pause = vi.fn(() => Promise.resolve());
    await bundleFiles(input({}), pause);
    // The installation file, teacher-incidents.json and its one error, and the log.
    expect(pause).toHaveBeenCalledTimes(4);
  });

  it("names the zip after the day and the local time it was made", () => {
    expect(bundleName("2026-12-06", new Date(2026, 11, 6, 9, 5, 7))).toBe(
      "marea-report-2026-12-06-090507.zip",
    );
    expect(bundleName("2026-12-05", new Date(2026, 11, 6, 23, 59, 59))).toBe(
      "marea-report-2026-12-05-235959.zip",
    );
  });
});
