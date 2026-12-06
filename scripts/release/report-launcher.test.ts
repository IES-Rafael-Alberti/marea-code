import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const managed = vi.hoisted(() => ({ runManagedReport: vi.fn() }));
vi.mock("../../apps/student/src/managed-report.boundary.js", () => managed);
/**
 * While set, writing any file fails, as in a read-only installation. Every write is recorded, and
 * the next `renames` renames fail, as Windows may refuse to rename over a file. `unreadable`
 * makes reading a launcher fail, and `stuck` removing a temporary file.
 */
const readOnly = vi.hoisted(() => ({
  active: false,
  writes: [] as unknown[][],
  renames: 0,
  unreadable: false,
  stuck: false,
}));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    writeFileSync: (...arguments_: Parameters<typeof actual.writeFileSync>) => {
      readOnly.writes.push(arguments_);
      if (readOnly.active) throw new Error("EROFS: read-only file system");
      actual.writeFileSync(...arguments_);
    },
    readFileSync: (...arguments_: Parameters<typeof actual.readFileSync>) => {
      if (readOnly.unreadable && String(arguments_[0]).includes("marea-report"))
        throw new Error("EACCES: permission denied, open");
      return actual.readFileSync(...arguments_);
    },
    rmSync: (...arguments_: Parameters<typeof actual.rmSync>) => {
      if (readOnly.stuck && String(arguments_[0]).endsWith(".tmp"))
        throw new Error("EACCES: permission denied, unlink");
      actual.rmSync(...arguments_);
    },
    renameSync: (...arguments_: Parameters<typeof actual.renameSync>) => {
      if (readOnly.renames > 0) {
        readOnly.renames -= 1;
        throw new Error("EPERM: operation not permitted, rename");
      }
      actual.renameSync(...arguments_);
    },
  };
});

import {
  posixReportLauncher,
  REPORT_LAUNCHER,
  windowsReportLauncher,
} from "./preview-launchers.js";
import {
  ensureReportLauncher,
  reportArguments,
  runInstalledReport,
} from "./report-launcher.boundary.js";

const roots: string[] = [];
afterEach(() => {
  readOnly.unreadable = false;
  readOnly.stuck = false;
  for (const root of roots.splice(0)) {
    if (existsSync(join(root, "bin"))) chmodSync(join(root, "bin"), 0o700);
    rmSync(root, { recursive: true, force: true });
  }
  vi.unstubAllEnvs();
  managed.runManagedReport.mockReset();
  readOnly.active = false;
  readOnly.writes.length = 0;
  readOnly.renames = 0;
});

function installation(withBin = true): string {
  const root = mkdtempSync(join(tmpdir(), "marea-report-launcher-"));
  roots.push(root);
  if (withBin) mkdirSync(join(root, "bin"));
  return root;
}

describe("report launchers", () => {
  it("are named after marea and forward every argument after report", () => {
    expect(REPORT_LAUNCHER).toBe("marea-report");
    expect(posixReportLauncher()).toBe('#!/bin/sh\nexec "$(dirname "$0")/marea" report "$@"\n');
    expect(windowsReportLauncher()).toBe('@echo off\r\n"%~dp0marea.cmd" report %*\r\n');
  });

  it.skipIf(process.platform === "win32")(
    "runs marea report from the same folder with the student's arguments",
    () => {
      const root = installation();
      writeFileSync(join(root, "bin", "marea"), "#!/bin/sh\nprintf '%s\\n' \"$@\"\nexit 4\n", {
        mode: 0o700,
      });
      ensureReportLauncher(root, "darwin");
      const result = spawnSync(join(root, "bin", "marea-report"), ["It froze", "$HOME"], {
        encoding: "utf8",
      });
      expect(result.stdout).toBe("report\nIt froze\n$HOME\n");
      expect(result.status).toBe(4);
    },
  );
});

describe("ensureReportLauncher", () => {
  it("writes a private executable POSIX launcher", () => {
    const root = installation();
    ensureReportLauncher(root, "linux");
    const path = join(root, "bin", "marea-report");
    expect(readOnly.writes).toEqual([
      [`${path}.${String(process.pid)}.tmp`, posixReportLauncher(), { mode: 0o700 }],
    ]);
    expect(readdirSync(join(root, "bin"))).toEqual(["marea-report"]);
    expect(readFileSync(path, "utf8")).toBe(posixReportLauncher());
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o700);
    expect(existsSync(join(root, "bin", "marea-report.cmd"))).toBe(false);
  });

  it("writes a private command file on Windows", () => {
    const root = installation();
    ensureReportLauncher(root, "win32");
    const path = join(root, "bin", "marea-report.cmd");
    expect(readFileSync(path, "utf8")).toBe(windowsReportLauncher());
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(existsSync(join(root, "bin", "marea-report"))).toBe(false);
  });

  it("replaces a different launcher and keeps one that is already current", () => {
    const root = installation();
    const path = join(root, "bin", "marea-report");
    writeFileSync(path, "old", { mode: 0o600 });
    ensureReportLauncher(root, "linux");
    expect(readFileSync(path, "utf8")).toBe(posixReportLauncher());
    chmodSync(path, 0o500);
    readOnly.writes.length = 0;
    ensureReportLauncher(root, "linux");
    expect(readOnly.writes).toEqual([]);
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o500);
  });

  it("does nothing without a launcher folder", () => {
    const root = installation(false);
    ensureReportLauncher(root, "linux");
    expect(existsSync(join(root, "bin"))).toBe(false);
    expect(readOnly.writes).toEqual([]);
  });

  it("keeps going when the launcher cannot be written", () => {
    const root = installation();
    readOnly.active = true;
    expect(() => {
      ensureReportLauncher(root, "linux");
    }).not.toThrow();
    expect(readdirSync(join(root, "bin"))).toEqual([]);
  });

  it("keeps the old launcher and no temporary file when it cannot be replaced", () => {
    const root = installation();
    const path = join(root, "bin", "marea-report");
    writeFileSync(path, "old");
    readOnly.renames = 1;
    ensureReportLauncher(root, "linux");
    expect(readFileSync(path, "utf8")).toBe("old");
    expect(readdirSync(join(root, "bin"))).toEqual(["marea-report"]);
  });

  it("removes a Windows launcher that cannot be renamed over, and renames again", () => {
    const root = installation();
    const path = join(root, "bin", "marea-report.cmd");
    writeFileSync(path, "old");
    readOnly.renames = 1;
    ensureReportLauncher(root, "win32");
    expect(readFileSync(path, "utf8")).toBe(windowsReportLauncher());
    expect(readdirSync(join(root, "bin"))).toEqual(["marea-report.cmd"]);
    rmSync(path);
    readOnly.renames = 1;
    ensureReportLauncher(root, "win32");
    expect(readFileSync(path, "utf8")).toBe(windowsReportLauncher());
    readOnly.renames = 2;
    writeFileSync(path, "old");
    ensureReportLauncher(root, "win32");
    expect(readdirSync(join(root, "bin"))).toEqual([]);
  });

  it.each(["linux", "win32"] as const)(
    "leaves a folder where the %s launcher goes as it is",
    (platform) => {
      const root = installation();
      const name = platform === "win32" ? "marea-report.cmd" : "marea-report";
      mkdirSync(join(root, "bin", name));
      expect(() => {
        ensureReportLauncher(root, platform);
      }).not.toThrow();
      expect(readdirSync(join(root, "bin"))).toEqual([name]);
      expect(statSync(join(root, "bin", name)).isDirectory()).toBe(true);
    },
  );

  it("writes again a launcher it cannot read", () => {
    const root = installation();
    const path = join(root, "bin", "marea-report");
    writeFileSync(path, posixReportLauncher());
    readOnly.writes.length = 0;
    readOnly.unreadable = true;
    ensureReportLauncher(root, "linux");
    expect(readOnly.writes).toHaveLength(1);
    readOnly.unreadable = false;
    expect(readFileSync(path, "utf8")).toBe(posixReportLauncher());
  });

  it("keeps going when a temporary file cannot be removed", () => {
    const root = installation();
    readOnly.renames = 1;
    readOnly.stuck = true;
    expect(() => {
      ensureReportLauncher(root, "linux");
    }).not.toThrow();
    expect(readdirSync(join(root, "bin"))).toEqual([`marea-report.${String(process.pid)}.tmp`]);
  });

  it("uses the current platform by default", () => {
    const root = installation();
    ensureReportLauncher(root);
    expect(
      existsSync(
        join(root, "bin", process.platform === "win32" ? "marea-report.cmd" : "marea-report"),
      ),
    ).toBe(true);
  });
});

describe("reportArguments", () => {
  const run = (forwarded: readonly string[]) => ({ action: "run", selected: "student", forwarded });
  it.each([
    [["report"], []],
    [
      ["report", "x", "--lang", "en"],
      ["x", "--lang", "en"],
    ],
    [
      ["--lang", "en", "report", "x"],
      ["--lang", "en", "x"],
    ],
    [
      ["--lang=en", "--server=https://a.test", "report"],
      ["--lang=en", "--server=https://a.test"],
    ],
    [
      ["--server", "https://a.test", "--lang", "eu", "report"],
      ["--server", "https://a.test", "--lang", "eu"],
    ],
    [["--langx", "report"], undefined],
    [["--server", "report"], undefined],
    [["--lang"], undefined],
    [["x", "report"], undefined],
    [[], undefined],
  ])("finds report in %j", (forwarded, expected) => {
    expect(reportArguments(run(forwarded))).toEqual(expected);
  });

  it("is only for running the student client", () => {
    expect(reportArguments({ ...run(["report"]), action: "update" })).toBeUndefined();
    expect(reportArguments({ ...run(["report"]), selected: "server" })).toBeUndefined();
  });
});

describe("runInstalledReport", () => {
  const settings = (serverUrl: string) =>
    JSON.stringify({
      format: 1,
      repository: "school/marea",
      component: "student",
      channel: "preview",
      serverUrl,
    });

  it("runs the student report with the installation's server and its own output", async () => {
    vi.stubEnv("MAREA_SERVER_URL", "");
    const root = installation();
    writeFileSync(join(root, "preview.json"), settings("https://school.test"));
    managed.runManagedReport.mockResolvedValue(6);
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    try {
      expect(
        await runInstalledReport({ root, stateRoot: "/state", arguments: ["It", "froze"] }),
      ).toBe(6);
      const options = managed.runManagedReport.mock.calls[0]?.[0] as {
        output: { write(text: string): void; error(text: string): void };
      };
      expect({ ...options, output: null }).toEqual({
        arguments: ["It", "froze"],
        currentDirectory: process.cwd(),
        installRoot: root,
        stateRoot: "/state",
        serverUrl: "https://school.test",
        environment: process.env,
        output: null,
      });
      options.output.write("out");
      options.output.error("err");
      expect(stdout).toHaveBeenCalledWith("out");
      expect(stderr).toHaveBeenCalledWith("err");
      expect(existsSync(join(root, "bin", "marea-report"))).toBe(process.platform !== "win32");
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
  });

  it("prefers MAREA_SERVER_URL to the installation's server", async () => {
    vi.stubEnv("MAREA_SERVER_URL", " https://environment.test ");
    const root = installation();
    writeFileSync(join(root, "preview.json"), settings("https://school.test"));
    await runInstalledReport({ root, stateRoot: "/state", arguments: [] });
    expect(managed.runManagedReport).toHaveBeenCalledWith(
      expect.objectContaining({ serverUrl: "https://environment.test" }),
    );
  });

  it.each([
    ["blank", "  "],
    ["not set", undefined],
  ])(
    "falls back to the installation's server when MAREA_SERVER_URL is %s",
    async (_name, value) => {
      vi.stubEnv("MAREA_SERVER_URL", value);
      const root = installation();
      writeFileSync(join(root, "preview.json"), settings("https://school.test"));
      await runInstalledReport({ root, stateRoot: "/state", arguments: [] });
      expect(managed.runManagedReport).toHaveBeenCalledWith(
        expect.objectContaining({ serverUrl: "https://school.test" }),
      );
    },
  );

  it.each([
    ["missing", undefined],
    ["damaged", "{"],
    ["invalid", JSON.stringify({ format: 2 })],
  ])("still runs with a %s preview.json", async (_name, content) => {
    vi.stubEnv("MAREA_SERVER_URL", "  ");
    const root = installation();
    if (content !== undefined) writeFileSync(join(root, "preview.json"), content);
    await runInstalledReport({ root, stateRoot: "/state", arguments: [] });
    expect(managed.runManagedReport).toHaveBeenCalledWith(
      expect.objectContaining({ serverUrl: undefined }),
    );
  });

  it.each([
    ["https://school.test/", "https://school.test"],
    ["https://school.test/path", undefined],
    ["not a url", undefined],
  ])("normalizes MAREA_SERVER_URL %j like a normal run, as %j", async (value, expected) => {
    vi.stubEnv("MAREA_SERVER_URL", value);
    await runInstalledReport({ root: installation(), stateRoot: "/state", arguments: [] });
    expect(managed.runManagedReport.mock.calls[0]?.[0]).toMatchObject({ serverUrl: expected });
  });
});
