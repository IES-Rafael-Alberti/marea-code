import { spawn, type ChildProcessByStdio } from "node:child_process";
import { win32 } from "node:path";
import type { Readable } from "node:stream";
import { StringDecoder } from "node:string_decoder";
import { COMMAND_DRAIN_MS, COMMAND_STOP_MS } from "./command-limits.js";
import { CommandOutput } from "./command-output.js";
import { processTree, windowsSystemDirectory, type ProcessTree } from "./process-tree.boundary.js";

const LEFTOVER_CHECK_MS = 250;

/** Resolves after the time, or earlier when the promise does. */
export function pause(milliseconds: number, until: Promise<void>): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    void until.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function startShell(root: string, command: string) {
  const windows = process.platform === "win32";
  return spawn(
    windows ? win32.join(windowsSystemDirectory(), "cmd.exe") : "/bin/sh",
    // Verbatim arguments plus /s keep inner quotes intact for cmd.exe, and code page 65001
    // makes accents and paths in the output decodable as UTF-8 instead of the OEM code page.
    windows ? ["/d", "/s", "/c", `"chcp 65001>nul & ${command}"`] : ["-c", command],
    {
      cwd: root,
      ...(windows ? { windowsVerbatimArguments: true } : {}),
      detached: !windows,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
}

/** One command the student approved, with everything it started, until nothing of it is left. */
export class CommandProgram {
  readonly id: string;
  /** Nothing of the command is running any more. */
  readonly ended: Promise<void>;
  /** The shell finished and had time to deliver its output, even if a child is still running. */
  readonly settled: Promise<void>;
  running = true;
  private readonly output = new CommandOutput();
  private readonly tree: ProcessTree;
  private readonly end = Promise.withResolvers<undefined>();
  private readonly settle = Promise.withResolvers<undefined>();
  private drain: ReturnType<typeof setTimeout> | undefined;
  private leftovers: ReturnType<typeof setInterval> | undefined;
  private exitCode: number | null = null;
  private stopped = false;

  private constructor(
    private readonly child: ChildProcessByStdio<null, Readable, Readable>,
    processId: number,
  ) {
    this.id = `program-${String(processId)}`;
    this.ended = this.end.promise;
    this.settled = this.settle.promise;
    this.tree = processTree(child, processId);
    const flush = [child.stdout, child.stderr].map((stream) => {
      const decoder = new StringDecoder();
      stream.on("data", (chunk: Buffer) => {
        this.output.append(decoder.write(chunk));
      });
      return () => {
        this.output.append(decoder.end());
      };
    });
    child.once("exit", (code) => {
      this.exitCode = code;
      // A child in the background keeps the output open: the command itself has finished.
      this.drain = setTimeout(this.settle.resolve, COMMAND_DRAIN_MS, undefined);
    });
    child.once("close", () => {
      for (const last of flush) last();
      this.finishWhenEmpty();
    });
  }

  static start(root: string, command: string): Promise<CommandProgram> {
    return new Promise((resolve, reject) => {
      const child = startShell(root, command);
      child.once("error", reject);
      if (child.pid !== undefined) resolve(new CommandProgram(child, child.pid));
    });
  }

  /** Output since the previous report, and whether the command finished. */
  report() {
    return {
      exitCode: this.exitCode,
      stopped: this.stopped,
      ...this.output.take(),
    };
  }

  /** Ends the command and what it started; it never takes longer than two steps. */
  async stop(): Promise<void> {
    if (!this.running) return;
    this.stopped = true;
    for (const force of [false, true]) {
      this.tree.stop(force);
      if (await this.endsSoon()) return;
    }
    // Something outside the group holds the output; the student's turn does not wait for it.
    this.child.stdout.destroy();
    this.child.stderr.destroy();
    this.child.unref();
    this.finish();
  }

  /** Immediate and without waiting, for when Marea itself is ending. */
  kill(): void {
    if (this.running) this.tree.stop(true);
  }

  private async endsSoon(): Promise<boolean> {
    await pause(COMMAND_STOP_MS, this.ended);
    return !this.running;
  }

  private finishWhenEmpty(): void {
    if (!this.tree.alive()) {
      this.finish();
      return;
    }
    // A program that sends its output to a file closes the pipes but is still running.
    this.leftovers = setInterval(() => {
      if (!this.tree.alive()) this.finish();
    }, LEFTOVER_CHECK_MS);
  }

  private finish(): void {
    if (!this.running) return;
    this.running = false;
    clearTimeout(this.drain);
    clearInterval(this.leftovers);
    this.tree.release();
    this.end.resolve(undefined);
    this.settle.resolve(undefined);
  }
}
