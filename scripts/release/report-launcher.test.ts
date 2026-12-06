import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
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

import {
  posixReportLauncher,
  REPORT_LAUNCHER,
  windowsReportLauncher,
} from "./preview-launchers.js";
import {
  asksReport,
  ensureReportLauncher,
  runInstalledReport,
} from "./report-launcher.boundary.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    if (existsSync(join(root, "bin"))) chmodSync(join(root, "bin"), 0o700);
    rmSync(root, { recursive: true, force: true });
  }
  vi.unstubAllEnvs();
  managed.runManagedReport.mockReset();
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
    ensureReportLauncher(root, "linux");
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o500);
  });

  it("does nothing without a launcher folder", () => {
    const root = installation(false);
    ensureReportLauncher(root, "linux");
    expect(existsSync(join(root, "bin"))).toBe(false);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "keeps going when the launcher cannot be written",
    () => {
      const root = installation();
      chmodSync(join(root, "bin"), 0o500);
      expect(() => {
        ensureReportLauncher(root, "linux");
      }).not.toThrow();
      expect(existsSync(join(root, "bin", "marea-report"))).toBe(false);
    },
  );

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

describe("asksReport", () => {
  it.each([
    [{ action: "run", selected: "student", forwarded: ["report"] }, true],
    [{ action: "run", selected: "student", forwarded: ["report", "x"] }, true],
    [{ action: "update", selected: "student", forwarded: ["report"] }, false],
    [{ action: "run", selected: "server", forwarded: ["report"] }, false],
    [{ action: "run", selected: "student", forwarded: ["x", "report"] }, false],
    [{ action: "run", selected: "student", forwarded: [] }, false],
  ])("%j: %s", (request, expected) => {
    expect(asksReport(request)).toBe(expected);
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

  it("works when MAREA_SERVER_URL is not set", async () => {
    vi.stubEnv("MAREA_SERVER_URL", undefined);
    const root = installation();
    writeFileSync(join(root, "preview.json"), settings("https://school.test"));
    await runInstalledReport({ root, stateRoot: "/state", arguments: [] });
    expect(managed.runManagedReport).toHaveBeenCalledWith(
      expect.objectContaining({ serverUrl: "https://school.test" }),
    );
  });
});
