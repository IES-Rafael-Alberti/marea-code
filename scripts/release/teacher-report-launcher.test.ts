import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ runReportCommand: vi.fn(), home: { value: "/home/test" } }));
vi.mock("../../apps/teacher-server/src/platform/problem-bundle/report-command.boundary.js", () => ({
  runReportCommand: mocks.runReportCommand,
}));
vi.mock("node:os", async (original) => ({
  ...(await original<typeof import("node:os")>()),
  homedir: () => mocks.home.value,
}));

import { runTeacherReport } from "./teacher-report-launcher.boundary.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
  process.exitCode = undefined;
});
function root(): string {
  const path = mkdtempSync(join(tmpdir(), "marea-teacher-report-"));
  roots.push(path);
  return path;
}
const request = (forwarded: readonly string[], flags = new Map<string, string>()) => ({
  action: "run",
  selected: "server",
  flags,
  forwarded,
});
interface Options {
  readonly installation: string;
  readonly directories: readonly string[];
  readonly launcher: { readonly preview: unknown; readonly activation: unknown };
  readonly output: { write(text: string): void; error(text: string): void };
}
const options = () => mocks.runReportCommand.mock.lastCall?.[0] as Options;

describe("the teacher's report launcher", () => {
  it("handles only the server's report command", async () => {
    for (const other of [
      { ...request(["report"]), action: "update" },
      { ...request(["report"]), selected: "student" },
      request(["status", "report"]),
      request([]),
    ])
      expect(await runTeacherReport(other)).toBe(false);
    expect(mocks.runReportCommand).not.toHaveBeenCalled();
  });

  it("reports the configured installation and what the installer knows", async () => {
    const path = root();
    const settings = {
      format: 1,
      repository: "school/marea",
      component: "server",
      channel: "preview",
      installation: "/data/installation",
    };
    writeFileSync(join(path, "preview.json"), JSON.stringify(settings));
    mkdirSync(join(path, "programs"));
    writeFileSync(
      join(path, "programs", "active.json"),
      JSON.stringify({ current: "server-0.1.0-preview.53", previous: null }),
    );
    mocks.runReportCommand.mockResolvedValue(0);
    const stdout = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    expect(
      await runTeacherReport(
        request(["report", "--day", "2026-12-06", "hola"], new Map([["--root", path]])),
      ),
    ).toBe(true);
    expect(process.exitCode).toBe(0);
    expect(mocks.runReportCommand).toHaveBeenCalledWith({
      arguments: ["--day", "2026-12-06", "hola"],
      installation: "/data/installation",
      directories: [process.cwd(), join(path, "reports")],
      launcher: {
        root: path,
        preview: settings,
        activation: { current: "server-0.1.0-preview.53", previous: null },
      },
      output: expect.any(Object) as object,
    });
    options().output.write("out");
    options().output.error("err");
    expect(stdout).toHaveBeenCalledWith("out");
    expect(stderr).toHaveBeenCalledWith("err");
  });

  it("still reports a damaged installer state, from the default root", async () => {
    const home = root();
    mocks.home.value = home;
    const path = join(home, ".marea-preview", "server");
    mkdirSync(join(path, "programs"), { recursive: true });
    writeFileSync(join(path, "programs", "active.json"), "{");
    mocks.runReportCommand.mockResolvedValue(1);
    expect(await runTeacherReport(request(["report"]))).toBe(true);
    expect(process.exitCode).toBe(1);
    expect(options().installation).toBe(join(path, "installation"));
    expect(options().launcher.preview).toMatch(/^unreadable: Error: ENOENT/u);
    expect(options().launcher.activation).toMatch(/^unreadable: /u);
    rmSync(join(path, "programs", "active.json"));
    writeFileSync(
      join(path, "preview.json"),
      JSON.stringify({ format: 1, repository: "a/b", component: "server", channel: "preview" }),
    );
    await runTeacherReport(request(["report"]));
    expect(options().installation).toBe(join(path, "installation"));
    expect(options().launcher.activation).toBeNull();
  });
});
