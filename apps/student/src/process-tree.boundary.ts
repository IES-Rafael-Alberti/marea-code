import { spawn, type ChildProcess } from "node:child_process";
import { win32 } from "node:path";
import { openWindowsJob } from "./windows-job.boundary.js";

/** A command and everything it started. */
export interface ProcessTree {
  /** Whether something of the command goes on after it closed its output. */
  alive(): boolean;
  /** Asks every process to end, or ends them when forced. */
  stop(force: boolean): void;
  /** Nothing of the command is running, or what is left must be let go. */
  release(): void;
}

export function windowsSystemDirectory(): string {
  return win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32");
}

function posixTree(child: ChildProcess, group: number): ProcessTree {
  return {
    alive() {
      try {
        return process.kill(-group, 0);
      } catch {
        return false;
      }
    },
    stop(force) {
      const kind = force ? "SIGKILL" : "SIGTERM";
      try {
        process.kill(-group, kind);
      } catch {
        child.kill(kind);
      }
    },
    release: () => undefined,
  };
}

function windowsTree(child: ChildProcess, processId: number): ProcessTree {
  const job = openWindowsJob(processId);
  return {
    // A window the command opened, such as a browser, is not a program Marea looks after.
    alive: () => false,
    stop() {
      if (job?.terminate() === true) return;
      // Not awaited: a slow taskkill must never hold the student's turn.
      spawn(
        win32.join(windowsSystemDirectory(), "taskkill.exe"),
        ["/pid", String(processId), "/T", "/F"],
        { stdio: "ignore", windowsHide: true },
      ).once("error", () => child.kill());
    },
    release() {
      job?.release();
    },
  };
}

export function processTree(child: ChildProcess, processId: number): ProcessTree {
  return process.platform === "win32" ? windowsTree(child, processId) : posixTree(child, processId);
}
