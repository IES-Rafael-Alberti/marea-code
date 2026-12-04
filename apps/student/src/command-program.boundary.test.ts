import { ChildProcess, spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as trees from "./process-tree.boundary.js";
import { ProjectCommands } from "./project-commands.js";

vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn: vi.fn(),
}));

let alive = false;
const tree = { alive: () => alive, stop: vi.fn(), release: vi.fn() };
beforeEach(() => {
  alive = false;
  vi.useFakeTimers();
  vi.spyOn(trees, "processTree").mockReturnValue(tree);
  tree.stop.mockReset();
  tree.release.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

interface CommandResult {
  readonly exitCode: number | null;
  readonly stopped: boolean;
  readonly running?: boolean;
  readonly truncated: boolean;
  readonly output: string;
}

async function fixture(background = false, pid: number | null = 42) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const unref = vi.fn();
  const child = Object.defineProperties(new ChildProcess(), {
    pid: { value: pid ?? undefined },
    stdout: { value: stdout },
    stderr: { value: stderr },
    unref: { value: unref },
  });
  vi.mocked(spawn).mockReturnValue(child);
  const abort = new AbortController();
  const remove = vi.spyOn(abort.signal, "removeEventListener");
  const counts: number[] = [];
  const commands = new ProjectCommands("/synthetic", (count) => counts.push(count));
  const running = commands.run({ command: "synthetic command", background }, abort.signal);
  let result: CommandResult | undefined;
  void running.then(
    (text) => {
      result = JSON.parse(text) as CommandResult;
    },
    () => undefined,
  );
  await vi.advanceTimersByTimeAsync(0);
  return {
    child,
    stdout,
    stderr,
    unref,
    abort,
    remove,
    counts,
    commands,
    running,
    result: () => result,
  };
}
const end = (f: Awaited<ReturnType<typeof fixture>>, code: number | null) => {
  f.child.emit("exit", code);
  f.child.emit("close", code);
};

it("starts the POSIX shell in its own process group and leaves nothing behind", async () => {
  vi.spyOn(process, "platform", "get").mockReturnValue("linux");
  const f = await fixture();
  expect(spawn).toHaveBeenLastCalledWith("/bin/sh", ["-c", "synthetic command"], {
    cwd: "/synthetic",
    detached: true,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  expect(trees.processTree).toHaveBeenCalledExactlyOnceWith(f.child, 42);
  end(f, 7);
  expect(JSON.parse(await f.running)).toEqual({
    exitCode: 7,
    stopped: false,
    truncated: false,
    output: "",
  });
  expect(tree.release).toHaveBeenCalledOnce();
  expect(tree.stop).not.toHaveBeenCalled();
  expect(f.remove).toHaveBeenCalledWith("abort", expect.any(Function));
  expect(vi.getTimerCount()).toBe(0);
  expect(f.counts).toEqual([]);
  expect(await f.commands.read("program-42", 0)).toBeNull();
});

it("starts the Windows command processor with UTF-8 output and verbatim quotes", async () => {
  vi.spyOn(process, "platform", "get").mockReturnValue("win32");
  vi.stubEnv("SystemRoot", "D:\\Windows");
  const f = await fixture();
  expect(spawn).toHaveBeenLastCalledWith(
    "D:\\Windows\\System32\\cmd.exe",
    ["/d", "/s", "/c", '"chcp 65001>nul & synthetic command"'],
    {
      cwd: "/synthetic",
      windowsVerbatimArguments: true,
      detached: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  end(f, 0);
  await f.running;
});

it("reports a shell that cannot start", async () => {
  const f = await fixture(false, null);
  const error = new Error("spawn failed");
  f.child.emit("error", error);
  await expect(f.running).rejects.toBe(error);
  expect(vi.getTimerCount()).toBe(0);
});

it("decodes UTF-8 split across pieces on each stream and completes what is left", async () => {
  const f = await fixture();
  f.stdout.write(Buffer.from([0xe2, 0x82]));
  f.stderr.write(Buffer.from([0xc3]));
  f.stdout.write(Buffer.from([0xac]));
  f.stderr.write(Buffer.from([0xa9]));
  f.stdout.write(Buffer.from([0xe2]));
  f.stderr.write(Buffer.from([0xc3]));
  await vi.advanceTimersByTimeAsync(0);
  end(f, 0);
  expect(JSON.parse(await f.running)).toMatchObject({ output: "€é��", truncated: false });
});

it.each([
  [false, 30_000],
  [true, 3_000],
])("hands a command back while it runs (background %s after %s ms)", async (background, after) => {
  const f = await fixture(background);
  f.stdout.write("hello");
  await vi.advanceTimersByTimeAsync(after - 1);
  expect(f.result()).toBeUndefined();
  expect(f.counts).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  expect(f.result()).toEqual({
    exitCode: null,
    stopped: false,
    truncated: false,
    output: "hello",
    running: true,
    program: "program-42",
    note: expect.stringContaining("Still running in the background") as string,
  });
  expect(f.counts).toEqual([1]);
  expect(tree.stop).not.toHaveBeenCalled();
  // Cancelling a later turn does not touch it.
  f.abort.abort();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(tree.stop).not.toHaveBeenCalled();
  end(f, 0);
  await vi.advanceTimersByTimeAsync(0);
  expect(f.counts).toEqual([1, 0]);
  expect(JSON.parse((await f.commands.read("program-42", 60_000)) ?? "")).toMatchObject({
    exitCode: 0,
    output: "",
  });
});

it("waits two seconds for the output a finished shell left open, then goes on", async () => {
  const f = await fixture();
  f.child.emit("exit", 0);
  await vi.advanceTimersByTimeAsync(1_999);
  expect(f.result()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  expect(f.result()).toMatchObject({ exitCode: 0, stopped: false, running: true });
});

it("checks a program without output until its group is empty", async () => {
  alive = true;
  const f = await fixture();
  end(f, 0);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(f.result()).toMatchObject({ running: true });
  expect(tree.release).not.toHaveBeenCalled();
  alive = false;
  await vi.advanceTimersByTimeAsync(249);
  expect(f.counts).toEqual([1]);
  await vi.advanceTimersByTimeAsync(1);
  expect(f.counts).toEqual([1, 0]);
  expect(tree.release).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("asks a cancelled command to end, then forces it, and never waits more than two seconds", async () => {
  const f = await fixture();
  const destroyed = [vi.spyOn(f.stdout, "destroy"), vi.spyOn(f.stderr, "destroy")];
  f.abort.abort();
  await vi.advanceTimersByTimeAsync(999);
  expect(tree.stop.mock.calls).toEqual([[false]]);
  await vi.advanceTimersByTimeAsync(1);
  expect(tree.stop.mock.calls).toEqual([[false], [true]]);
  await vi.advanceTimersByTimeAsync(999);
  expect(f.result()).toBeUndefined();
  await vi.advanceTimersByTimeAsync(1);
  expect(f.result()).toEqual({ exitCode: null, stopped: true, truncated: false, output: "" });
  for (const destroy of destroyed) expect(destroy).toHaveBeenCalledOnce();
  expect(f.unref).toHaveBeenCalledOnce();
  expect(tree.release).toHaveBeenCalledOnce();
  expect(f.counts).toEqual([]);
  // A late end changes nothing.
  end(f, 0);
  expect(tree.release).toHaveBeenCalledOnce();
});

it("does not force a command that ends when asked", async () => {
  const f = await fixture();
  f.abort.abort();
  await vi.advanceTimersByTimeAsync(10);
  end(f, null);
  expect(JSON.parse(await f.running)).toMatchObject({ stopped: true });
  expect(tree.stop.mock.calls).toEqual([[false]]);
  expect(f.unref).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("also stops a command cancelled while its shell was starting", async () => {
  const abort = new AbortController();
  const f = await fixture();
  end(f, 0);
  await f.running;
  const running = f.commands.run({ command: "late", background: false }, abort.signal);
  abort.abort();
  await vi.advanceTimersByTimeAsync(0);
  expect(tree.stop.mock.calls).toEqual([[false]]);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(JSON.parse(await running)).toMatchObject({ stopped: true });
});

it("kills at once what is running, awaited or not, and nothing that finished", async () => {
  const f = await fixture();
  f.commands.kill();
  expect(tree.stop.mock.calls).toEqual([[true]]);
  await vi.advanceTimersByTimeAsync(30_000);
  end(f, 0);
  await vi.advanceTimersByTimeAsync(0);
  f.commands.kill();
  await f.commands.close();
  expect(tree.stop.mock.calls).toEqual([[true]]);
});

it("works without anyone counting the programs", async () => {
  await fixture();
  const commands = new ProjectCommands("/synthetic");
  const running = commands.run(
    { command: "quiet", background: true },
    new AbortController().signal,
  );
  await vi.advanceTimersByTimeAsync(3_000);
  expect(JSON.parse(await running)).toMatchObject({ running: true });
});
