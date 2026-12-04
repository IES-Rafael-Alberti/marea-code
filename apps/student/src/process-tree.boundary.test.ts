import { ChildProcess, spawn } from "node:child_process";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { processTree } from "./process-tree.boundary.js";
import * as jobs from "./windows-job.boundary.js";

vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: vi.fn(),
}));

let child: ChildProcess;
let childKill: ReturnType<typeof vi.fn>;
let taskkill: ChildProcess;
beforeEach(() => {
  childKill = vi.fn(() => true);
  child = Object.defineProperty(new ChildProcess(), "kill", { value: childKill });
  taskkill = new ChildProcess();
  vi.mocked(spawn).mockReset().mockReturnValue(taskkill);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("signals the whole process group outside Windows", () => {
  vi.spyOn(process, "platform", "get").mockReturnValue("linux");
  const kill = vi.spyOn(process, "kill").mockReturnValue(true);
  const tree = processTree(child, 42);
  expect(tree.alive()).toBe(true);
  expect(kill).toHaveBeenLastCalledWith(-42, 0);
  tree.stop(false);
  expect(kill).toHaveBeenLastCalledWith(-42, "SIGTERM");
  tree.stop(true);
  expect(kill).toHaveBeenLastCalledWith(-42, "SIGKILL");
  expect(childKill).not.toHaveBeenCalled();
  kill.mockImplementation(() => {
    throw new Error("no such group");
  });
  expect(tree.alive()).toBe(false);
  tree.stop(false);
  expect(childKill).toHaveBeenLastCalledWith("SIGTERM");
  tree.stop(true);
  expect(childKill).toHaveBeenLastCalledWith("SIGKILL");
  expect(() => {
    tree.release();
  }).not.toThrow();
});

it("ends the Windows job, and keeps nothing once the command finished", () => {
  vi.spyOn(process, "platform", "get").mockReturnValue("win32");
  const job = { terminate: vi.fn(() => true), release: vi.fn() };
  const open = vi.spyOn(jobs, "openWindowsJob").mockReturnValue(job);
  const tree = processTree(child, 42);
  expect(open).toHaveBeenCalledExactlyOnceWith(42);
  expect(tree.alive()).toBe(false);
  tree.stop(false);
  expect(job.terminate).toHaveBeenCalledOnce();
  expect(spawn).not.toHaveBeenCalled();
  tree.release();
  expect(job.release).toHaveBeenCalledOnce();
});

it.each([null, { terminate: () => false, release: () => undefined }])(
  "asks taskkill without waiting for it when there is no working job",
  (job) => {
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
    vi.stubEnv("SystemRoot", "D:\\Windows");
    vi.spyOn(jobs, "openWindowsJob").mockReturnValue(job);
    const tree = processTree(child, 42);
    tree.stop(true);
    expect(spawn).toHaveBeenCalledExactlyOnceWith(
      "D:\\Windows\\System32\\taskkill.exe",
      ["/pid", "42", "/T", "/F"],
      { stdio: "ignore", windowsHide: true },
    );
    expect(childKill).not.toHaveBeenCalled();
    taskkill.emit("error", new Error("taskkill unavailable"));
    expect(childKill).toHaveBeenCalledOnce();
    expect(() => {
      tree.release();
    }).not.toThrow();
  },
);

it("uses the standard Windows directory when the environment does not name one", () => {
  vi.spyOn(process, "platform", "get").mockReturnValue("win32");
  vi.stubEnv("SystemRoot", undefined);
  vi.spyOn(jobs, "openWindowsJob").mockReturnValue(null);
  processTree(child, 42).stop(true);
  expect(vi.mocked(spawn).mock.calls[0]?.[0]).toBe("C:\\Windows\\System32\\taskkill.exe");
});
