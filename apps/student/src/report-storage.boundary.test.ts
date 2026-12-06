import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { MAX_PROBLEM_REPORT_BYTES } from "@marea/protocol";
import { describe, expect, it, vi } from "vitest";

import type { ProblemReport } from "./problem-report.boundary.js";
import { reportFolders } from "./report-folders.fixture.js";
import {
  KEPT_REPORTS,
  readSavedReport,
  saveProblemReport,
  type ReportStorageRuntime,
} from "./report-storage.boundary.js";

const temporary = reportFolders("marea-report-storage-");

const report: ProblemReport = {
  format: "marea-problem-report",
  formatVersion: 1,
  reportId: "report:00000000-0000-4000-8000-000000000001",
  createdAt: "2026-12-06T10:11:12.345Z",
  message: null,
  client: {},
  server: { origin: null },
  environment: {},
  installation: [],
  state: [],
};
const FILE = "marea-report-2026-12-06T10-11-12.345Z.json";

const fakeStorage = (overrides: Partial<ReportStorageRuntime> = {}): ReportStorageRuntime => ({
  createDirectory: vi.fn().mockResolvedValue(undefined),
  write: vi.fn().mockResolvedValue(undefined),
  list: vi.fn().mockResolvedValue([]),
  remove: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

describe("saveProblemReport", () => {
  it("saves privately in the reports folder of the state root", async () => {
    const root = temporary();
    const stateRoot = join(root, "state");
    const { path, fallback } = await saveProblemReport(report, {
      stateRoot,
      currentDirectory: root,
    });
    expect(path).toBe(join(stateRoot, "reports", FILE));
    expect(fallback).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(`${JSON.stringify(report)}\n`);
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o777).toBe(0o600);
      expect(statSync(join(stateRoot, "reports")).mode & 0o777).toBe(0o700);
    }
  });

  it("saves in the current folder when the state root cannot be written", async () => {
    const root = temporary();
    const blocked = join(root, "blocked");
    writeFileSync(blocked, "a file where the state folder should be");
    const current = join(root, "here");
    mkdirSync(current);
    const { path, fallback } = await saveProblemReport(report, {
      stateRoot: blocked,
      currentDirectory: current,
    });
    expect(path).toBe(join(current, FILE));
    expect(fallback).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(report);
  });

  it("tries the current folder when writing in the reports folder fails", async () => {
    const write = vi
      .fn()
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValueOnce(undefined);
    const createDirectory = vi.fn().mockResolvedValue(undefined);
    const list = vi.fn();
    const saved = await saveProblemReport(
      report,
      { stateRoot: "/state", currentDirectory: "/here" },
      fakeStorage({ createDirectory, write, list }),
    );
    expect(saved).toEqual({ path: join("/here", FILE), fallback: true });
    expect(list).not.toHaveBeenCalled();
    expect(createDirectory).toHaveBeenCalledWith(join("/state", "reports"));
    expect(write.mock.calls).toEqual([
      [join("/state", "reports", FILE), `${JSON.stringify(report)}\n`],
      [join("/here", FILE), `${JSON.stringify(report)}\n`],
    ]);
  });

  it("fails when neither folder can be written", async () => {
    const write = vi.fn().mockRejectedValue(new Error("read-only"));
    await expect(
      saveProblemReport(
        report,
        { stateRoot: "/state", currentDirectory: "/here" },
        fakeStorage({ write }),
      ),
    ).rejects.toThrow("read-only");
  });

  it("keeps only the newest saved reports and nothing else is touched", async () => {
    expect(KEPT_REPORTS).toBe(10);
    const stateRoot = temporary(
      Object.fromEntries([
        ...Array.from({ length: 11 }, (_, index): [string, string] => [
          `reports/marea-report-2026-01-${String(index + 10)}T00-00-00.000Z.json`,
          "{}",
        ]),
        ["reports/notes.txt", "mine"],
        ["reports/marea-report-x.txt", "mine"],
        ["reports/a-marea-report-1.json", "mine"],
        ["reports/marea-report-1.json.bak", "mine"],
      ]),
    );
    await saveProblemReport(report, { stateRoot, currentDirectory: stateRoot });
    expect(readdirSync(join(stateRoot, "reports")).sort()).toEqual([
      "a-marea-report-1.json",
      "marea-report-1.json.bak",
      ...Array.from(
        { length: 9 },
        (_, index) => `marea-report-2026-01-${String(index + 12)}T00-00-00.000Z.json`,
      ),
      FILE,
      "marea-report-x.txt",
      "notes.txt",
    ]);
  });

  it("keeps the new report when old ones cannot be listed or removed", async () => {
    const old = Array.from({ length: 11 }, (_, index) => `marea-report-${String(index)}.json`);
    const remove = vi.fn().mockRejectedValue(new Error("busy"));
    const listed = await saveProblemReport(
      report,
      { stateRoot: "/state", currentDirectory: "/here" },
      fakeStorage({ list: vi.fn().mockResolvedValue(old.toReversed()), remove }),
    );
    expect(listed).toEqual({ path: join("/state", "reports", FILE), fallback: false });
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(join("/state", "reports", "marea-report-0.json"));
    const unlisted = await saveProblemReport(
      report,
      { stateRoot: "/state", currentDirectory: "/here" },
      fakeStorage({ list: vi.fn().mockRejectedValue(new Error("gone")) }),
    );
    expect(unlisted.fallback).toBe(false);
  });
});

describe("readSavedReport", () => {
  it("reads a saved report as it is", async () => {
    const root = temporary();
    const { path } = await saveProblemReport(
      { ...report, message: "hola" },
      { stateRoot: root, currentDirectory: root },
    );
    expect(await readSavedReport(path)).toEqual({
      kind: "report",
      report: { ...report, message: "hola" },
    });
  });

  it.each([
    ["is missing", null],
    ["is not JSON", "nope"],
    ["is another document", JSON.stringify({ format: "other" })],
    ["has an invalid identity", JSON.stringify({ ...report, reportId: "report:x" })],
  ])("refuses a file that %s", async (_name, content) => {
    const path = join(temporary(), "file.json");
    if (content !== null) writeFileSync(path, content);
    expect(await readSavedReport(path)).toEqual({ kind: "invalid" });
  });

  it("says when a file is larger than any report", async () => {
    const path = join(temporary(), "large.json");
    writeFileSync(path, Buffer.alloc(MAX_PROBLEM_REPORT_BYTES + 1, 32));
    expect(await readSavedReport(path)).toEqual({ kind: "too-large" });
  });

  it("refuses a folder", async () => {
    expect(await readSavedReport(temporary())).toEqual({ kind: "invalid" });
  });
});
