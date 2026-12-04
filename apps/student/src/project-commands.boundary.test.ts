import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProjectCommands } from "./project-commands.js";

interface Report {
  readonly exitCode: number | null;
  readonly stopped: boolean;
  readonly truncated: boolean;
  readonly output: string;
  readonly running?: boolean;
  readonly program?: string;
  readonly note?: string;
}
const parse = (text: string | null) => JSON.parse(text ?? "null") as Report;
const never = () => new AbortController().signal;

let root: string;
let counts: number[];
let commands: ProjectCommands;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "marea-commands-"));
  counts = [];
  commands = new ProjectCommands(root, (running) => counts.push(running));
});
afterEach(async () => {
  await commands.close();
  await rm(root, { recursive: true, force: true });
});
const foreground = (command: string, signal = never()) =>
  commands.run({ command, background: false }, signal);

it("returns the exit code and the output of a command that finishes", async () => {
  expect(parse(await foreground("printf out; printf error >&2; exit 7"))).toEqual({
    exitCode: 7,
    stopped: false,
    truncated: false,
    output: expect.stringMatching(/^(outerror|errorout)$/) as string,
  });
  expect(counts).toEqual([]);
});

it("runs nothing when the turn was already cancelled or the shell cannot start", async () => {
  await expect(foreground("touch ran", AbortSignal.abort())).rejects.toThrow();
  await expect(access(join(root, "ran"))).rejects.toThrow();
  await expect(
    new ProjectCommands("/nonexistent-marea-cwd").run(
      { command: "true", background: false },
      never(),
    ),
  ).rejects.toThrow();
});

it("leaves a server running in the background, follows it and stops it", async () => {
  const started = parse(
    await commands.run(
      {
        command:
          "echo listening; while [ ! -f request ]; do sleep 0.05; done; echo served; sleep 60",
        background: true,
      },
      never(),
    ),
  );
  expect(started).toEqual({
    exitCode: null,
    stopped: false,
    truncated: false,
    output: "listening\n",
    running: true,
    program: expect.stringMatching(/^program-\d+$/) as string,
    note: expect.stringContaining("read_command_output") as string,
  });
  expect(counts).toEqual([1]);
  const id = started.program ?? "";
  expect(parse(await commands.read(id, 0)).output).toBe("");
  await foreground("touch request");
  await vi.waitFor(async () => {
    expect(parse(await commands.read(id, 0)).output).toBe("served\n");
  });
  const stopped = parse(await commands.stop(id));
  expect(stopped).toMatchObject({ stopped: true, output: "" });
  expect(stopped.running).toBeUndefined();
  expect(counts).toEqual([1, 0]);
  expect(await commands.read(id, 0)).toBeNull();
  expect(await commands.stop(id)).toBeNull();
});

it("waits for a background task until it finishes and reports it once", async () => {
  const { program } = parse(
    await commands.run({ command: "sleep 3.3; echo done; exit 3", background: true }, never()),
  );
  expect(program).toBeDefined();
  expect(parse(await commands.read(program ?? "", 20_000))).toEqual({
    exitCode: 3,
    stopped: false,
    truncated: false,
    output: "done\n",
  });
  expect(await commands.read(program ?? "", 20_000)).toBeNull();
}, 20_000);

it("goes on when a command leaves a program behind that keeps its output open", async () => {
  const before = Date.now();
  const result = parse(await foreground("sleep 60 & echo started"));
  expect(Date.now() - before).toBeLessThan(10_000);
  expect(result).toMatchObject({ exitCode: 0, output: "started\n", running: true });
  expect(counts).toEqual([1]);
  expect(parse(await commands.stop(result.program ?? ""))).toMatchObject({ stopped: true });
  expect(counts).toEqual([1, 0]);
});

it("also looks after a program that sends its output to a file, until it ends", async () => {
  const result = parse(
    await foreground("(while [ ! -f finish ]; do sleep 0.05; done) >log 2>&1 & echo started"),
  );
  expect(result).toMatchObject({ exitCode: 0, output: "started\n", running: true });
  await foreground("touch finish");
  expect(parse(await commands.read(result.program ?? "", 10_000)).running).toBeUndefined();
  await vi.waitFor(() => {
    expect(counts).toEqual([1, 0]);
  });
});

it("frees the turn when a detached program survives the cancellation", async () => {
  const controller = new AbortController();
  // A new session leaves the command's process group, like `start /b` escapes taskkill.
  const running = foreground(
    "perl -e 'use POSIX; exit if fork; POSIX::setsid(); print \"away\"; $| = 1; print $$; sleep 20'; touch ready; sleep 60",
    controller.signal,
  );
  await vi.waitFor(() => access(join(root, "ready")), { timeout: 5_000 });
  const before = Date.now();
  controller.abort();
  const result = parse(await running);
  expect(Date.now() - before).toBeLessThan(4_000);
  expect(result).toMatchObject({ stopped: true });
  expect(result.running).toBeUndefined();
  const pid = /away(\d+)/.exec(result.output)?.[1];
  if (pid !== undefined) process.kill(Number(pid), "SIGKILL");
});

it("ends every program on leaving, waiting or not", async () => {
  const background = () =>
    commands.run({ command: "echo $$ >pid; sleep 60", background: true }, never());
  await background();
  const first = Number(await readFile(join(root, "pid"), "utf8"));
  await commands.close();
  expect(() => process.kill(first, 0)).toThrow();
  await background();
  const second = Number(await readFile(join(root, "pid"), "utf8"));
  commands.kill();
  await vi.waitFor(() => {
    expect(() => process.kill(second, 0)).toThrow();
  });
  await vi.waitFor(() => {
    expect(counts).toEqual([1, 0, 1, 0]);
  });
}, 20_000);

it.runIf(process.platform === "win32")(
  "keeps inner quotes and UTF-8 output on the real Windows command processor",
  async () => {
    const result = parse(await foreground('echo "two words" & echo canción & cd'));
    expect(result.exitCode).toBe(0);
    expect(result.output).toContain('"two words"');
    expect(result.output).toContain("canción");
  },
);
