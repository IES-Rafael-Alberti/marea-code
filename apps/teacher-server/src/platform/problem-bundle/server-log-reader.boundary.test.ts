import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { DAY, noPause } from "./problem-bundle.fixture.js";
import { isServerFailure, readDayLog } from "./server-log-reader.boundary.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function directory(): string {
  const root = mkdtempSync(join(tmpdir(), "marea-log-reader-"));
  roots.push(root);
  const logs = join(root, "logs");
  mkdirSync(logs);
  return logs;
}
const entry = (at: string, body: object) => JSON.stringify({ at, ...body });

describe("a day of the server log", () => {
  it("collects the day's lines from neighbouring files in order and finds the errors", async () => {
    const logs = directory();
    const lines = {
      before: entry("2026-12-05T22:59:59.999Z", { text: "yesterday error" }),
      first: entry("2026-12-05T23:00:00.000Z", { record: { event: "unhandled-error", x: 1 } }),
      moved: entry("2026-12-06T08:00:00.000Z", { text: "Teacher host did not start: lock." }),
      plain: entry("2026-12-06T09:00:00.000Z", { text: "HTTP LAN mode" }),
      record: entry("2026-12-06T10:00:00.000Z", { record: { event: "turn-failed" } }),
      quiet: entry("2026-12-06T10:30:00.000Z", { record: { component: "x" } }),
      refused: entry("2026-12-06T11:00:00.000Z", { record: { event: "report-refused" } }),
      last: entry("2026-12-06T22:59:59.999Z", { record: { event: "schema-migration" } }),
      after: entry("2026-12-06T23:00:00.000Z", { text: "tomorrow failed" }),
    };
    writeFileSync(join(logs, "server-2026-12-05.jsonl"), `${lines.before}\n${lines.first}\n`);
    writeFileSync(join(logs, "server-2026-12-06.1.jsonl"), `${lines.moved}\n`);
    writeFileSync(
      join(logs, "server-2026-12-06.jsonl"),
      `${lines.plain}\n\n${lines.record}\nnot json\n{"at":"yesterday"}\n${lines.quiet}\n${lines.refused}\n${lines.last}\n`,
    );
    writeFileSync(join(logs, "server-2026-12-07.jsonl"), `${lines.after}\n`);
    writeFileSync(join(logs, "server-2026-12-08.jsonl"), `${lines.plain}\n`);
    const pause = vi.fn(() => Promise.resolve());
    const log = await readDayLog(logs, DAY, 1_000_000, pause);
    // Every line that is not empty, of the day's file and of its neighbours'.
    expect(pause).toHaveBeenCalledTimes(11);
    const kept = [
      lines.first,
      lines.moved,
      lines.plain,
      lines.record,
      lines.quiet,
      lines.refused,
      lines.last,
    ];
    expect(log).toEqual({
      text: `${kept.join("\n")}\n`,
      lines: 7,
      omittedLines: 0,
      unreadableLines: 2,
      errors: [
        JSON.parse(lines.first),
        JSON.parse(lines.moved),
        JSON.parse(lines.record),
        JSON.parse(lines.refused),
      ],
      missing: false,
    });
  });

  it("recognizes the failure records the server really writes", () => {
    const failure = (record: object) =>
      isServerFailure({ at: "2026-12-06T10:00:00.000Z", record: record as never });
    const inference = {
      runId: "run:a",
      requestId: "request:a",
      attempt: 1,
      startedAt: "2026-12-06T10:00:00.000Z",
      endedAt: "2026-12-06T10:00:30.000Z",
      durationMs: 30_000,
      limitMs: 30_000,
      code: "provider.timeout",
      emitted: false,
      settlement: "unknown",
      retryable: true,
      retryBlockedBy: null,
    };
    expect(failure(inference)).toBe(true);
    expect(failure({ ...inference, settlement: undefined })).toBe(false);
    expect(failure({ ...inference, code: 3 })).toBe(false);
    for (const event of ["report-stalled", "report-failed", "report-run-unavailable"])
      expect(failure({ component: "class-reports", event, reportId: "r", code: "deadline" })).toBe(
        true,
      );
    expect(failure({ component: "class-reports", event: "report-findings-adjusted" })).toBe(false);
    expect(
      failure({
        component: "evaluation",
        runId: "run:a",
        evaluationId: "e",
        reason: "json",
        outputBytes: 9,
      }),
    ).toBe(true);
    expect(failure({ component: "problem-reports", event: "report-evicted" })).toBe(false);
    expect(failure({ component: "problem-reports", event: "report-refused" })).toBe(true);
    expect(failure({ event: "turn-failed" })).toBe(true);
    expect(failure({ event: "schema-migration", code: "x", settlement: "y" })).toBe(false);
    const migration = { event: "schema-migration", detectedSchema: 19, targetSchema: 20 };
    for (const outcome of ["backup-failed", "migration-failed", "newer-schema", "x-error"])
      expect(failure({ ...migration, outcome })).toBe(true);
    expect(failure({ ...migration, outcome: "migrated", finalSchema: 20, backupPath: "/b" })).toBe(
      false,
    );
    // An outcome that is not a failure still lets the event say so.
    expect(failure({ event: "report-failed", outcome: "completed" })).toBe(true);
    expect(failure({ event: "report-done", outcome: ["failed"] })).toBe(false);
    expect(
      failure({
        kind: "dashboard-release",
        pluginId: "catalog",
        reason: "descriptor-limit",
        remedy: "rebuild-compatible-release",
      }),
    ).toBe(true);
    expect(failure({ kind: "credential-login" })).toBe(false);
    expect(failure({ event: 5, code: "x", settlement: "y" })).toBe(true);
    expect(failure({ component: "teacher-product-http" })).toBe(false);
    expect(isServerFailure({ at: "2026-12-06T10:00:00.000Z" })).toBe(false);
    expect(
      isServerFailure({ at: "2026-12-06T10:00:00.000Z", text: "Teacher host did not start" }),
    ).toBe(true);
  });

  it("redacts again what an older server wrote", async () => {
    const logs = directory();
    writeFileSync(
      join(logs, "server-2026-12-06.jsonl"),
      `${entry("2026-12-06T10:00:00.000Z", { text: 'PASSWORD="abc" failed', record: undefined })}\n`,
    );
    const log = await readDayLog(logs, DAY, 1_000_000, noPause);
    expect(log.text).not.toContain("abc");
    expect(log.errors).toEqual([
      { at: "2026-12-06T10:00:00.000Z", text: 'PASSWORD="[REDACTED]" failed' },
    ]);
  });

  it("keeps the newest lines that fit and says how many it left out", async () => {
    const logs = directory();
    const lines = ["08", "09", "10"].map((hour) =>
      entry(`2026-12-06T${hour}:00:00.000Z`, { text: hour }),
    );
    writeFileSync(join(logs, "server-2026-12-06.jsonl"), `${lines.join("\n")}\n`);
    const size = Buffer.byteLength(String(lines[0])) + 1;
    expect(await readDayLog(logs, DAY, size * 2, noPause)).toMatchObject({
      text: `${lines.slice(1).join("\n")}\n`,
      lines: 2,
      omittedLines: 1,
    });
    expect(await readDayLog(logs, DAY, size * 2 - 1, noPause)).toMatchObject({
      lines: 1,
      omittedLines: 2,
    });
    expect(await readDayLog(logs, DAY, 0, noPause)).toMatchObject({
      text: "",
      lines: 0,
      omittedLines: 3,
    });
  });

  it("keeps only the newest thousand errors and says when there is no log at all", async () => {
    const logs = directory();
    const errors = Array.from({ length: 1_001 }, (_, index) =>
      entry(`2026-12-06T10:00:00.${String(index % 1000).padStart(3, "0")}Z`, {
        text: `failed ${String(index)}`,
      }),
    );
    writeFileSync(join(logs, "server-2026-12-06.jsonl"), errors.join("\n"));
    const log = await readDayLog(logs, DAY, 10_000_000, noPause);
    expect(log.errors).toHaveLength(1_000);
    expect(log.errors[0]).toMatchObject({ text: "failed 1" });
    expect(await readDayLog(join(logs, "absent"), DAY, 10, noPause)).toEqual({
      text: "",
      lines: 0,
      omittedLines: 0,
      unreadableLines: 0,
      errors: [],
      missing: true,
    });
  });
});
