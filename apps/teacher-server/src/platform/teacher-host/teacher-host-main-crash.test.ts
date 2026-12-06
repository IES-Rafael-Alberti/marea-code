import { EventEmitter } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ start: vi.fn() }));
vi.mock("../installation/abandoned-lock-recovery.js", () => ({
  offerAbandonedLockRemoval: vi.fn(),
}));
vi.mock("../installation/lock-recovery-terminal.boundary.js", () => ({
  processLockRecovery: () => ({}),
}));
vi.mock("./teacher-host.js", () => ({ startTeacherHost: mocks.start }));
vi.mock("./bun-serve.boundary.js", () => ({ bunServe: vi.fn() }));
vi.mock("../../identity/password-hasher.boundary.js", () => ({
  bunArgon2idPasswordHasher: {},
}));

import { runTeacherHostMain } from "./teacher-host-main.js";

afterEach(() => {
  vi.clearAllMocks();
});

/** Every line of the installation's log, as the record or text it holds. */
function logged(root: string): unknown[] {
  return readdirSync(join(root, "logs"))
    .map((file) => readFileSync(join(root, "logs", file), "utf8"))
    .join("")
    .trimEnd()
    .split("\n")
    .map((line) => {
      const entry = JSON.parse(line) as { record?: object; text?: string };
      return entry.record ?? entry.text;
    });
}

it("keeps an uncaught failure as one record after a last unfinished line, then exits as Bun would", async () => {
  const root = mkdtempSync(join(tmpdir(), "marea-host-crash-"));
  const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const exit = vi.fn();
  const crashes = Object.assign(new EventEmitter(), { exit });
  try {
    const failure = new Error("boom");
    const bare = new TypeError("no stack");
    Reflect.deleteProperty(bare, "stack");
    mocks.start.mockImplementationOnce(() => {
      process.stderr.write("partial");
      expect(crashes.listenerCount("uncaughtException")).toBe(1);
      expect(crashes.listenerCount("unhandledRejection")).toBe(1);
      crashes.emit("uncaughtException", failure);
      expect(exit).toHaveBeenLastCalledWith(1);
      crashes.emit("unhandledRejection", bare);
      crashes.emit("unhandledRejection", "plain");
      expect(exit).toHaveBeenCalledTimes(3);
      return Promise.resolve({ state: "failed", reason: "config" });
    });
    const argv = ["--installation", root, "--release", "release:one"];
    expect(await runTeacherHostMain(argv, crashes)).toBe(5);
    expect(crashes.eventNames()).toEqual([]);
    expect(logged(root)).toEqual([
      "partial",
      {
        event: "uncaught-error",
        name: "Error",
        message: "boom",
        stack: expect.stringContaining("Error: boom") as unknown,
      },
      { event: "unhandled-rejection", name: "TypeError", message: "no stack", stack: null },
      { event: "unhandled-rejection", name: null, message: "plain", stack: null },
      "Teacher host did not start: config.",
    ]);
    expect(write).toHaveBeenCalledWith(
      `${JSON.stringify({ event: "unhandled-rejection", name: null, message: "plain", stack: null })}\n`,
    );
  } finally {
    write.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
});

it("keeps why the host failed to start or to stop before it stops listening", async () => {
  const root = mkdtempSync(join(tmpdir(), "marea-host-rejection-"));
  const write = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
  const crashes = Object.assign(new EventEmitter(), { exit: vi.fn() });
  const argv = ["--installation", root, "--release", "release:one"];
  try {
    mocks.start.mockRejectedValueOnce(new RangeError("no start"));
    await expect(runTeacherHostMain(argv, crashes)).rejects.toThrow("no start");
    expect(crashes.eventNames()).toEqual([]);
    mocks.start.mockResolvedValueOnce({
      state: "ready",
      url: "http://127.0.0.1:2",
      stop: () => Promise.reject(new Error("no stop")),
    });
    const stopping = runTeacherHostMain(argv, crashes);
    await vi.waitFor(() => {
      expect(out).toHaveBeenCalledWith("Teacher host ready at http://127.0.0.1:2\n");
    });
    process.emit("SIGTERM");
    await expect(stopping).rejects.toThrow("no stop");
    expect(crashes.eventNames()).toEqual([]);
    expect(logged(root)).toEqual([
      expect.objectContaining({ event: "startup-failed", name: "RangeError", message: "no start" }),
      expect.objectContaining({ event: "startup-failed", name: "Error", message: "no stop" }),
    ]);
    // Once the host has returned, nothing more is copied into the log.
    process.stderr.write("after\n");
    expect(logged(root)).toHaveLength(2);
  } finally {
    write.mockRestore();
    out.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
});
