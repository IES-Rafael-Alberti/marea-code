import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { previewSettingsSchema, serverOrigin } from "./preview-channel.js";
import {
  posixReportLauncher,
  REPORT_LAUNCHER,
  windowsReportLauncher,
} from "./preview-launchers.js";

/** Replaces a file; Windows may refuse to rename over one, which then goes first. */
function replaceFile(from: string, to: string, windows: boolean): void {
  try {
    renameSync(from, to);
  } catch (error) {
    if (!windows) throw error;
    rmSync(to, { force: true });
    renameSync(from, to);
  }
}

/** Whether the file holds exactly `content`; one that cannot be read does not. */
function holds(path: string, content: string): boolean {
  let current: string | undefined;
  try {
    current = readFileSync(path, "utf8");
  } catch {
    // Missing, a folder or unreadable: written again.
  }
  return current === content;
}

/** Writes the launcher beside its place and renames it into it; a failure leaves nothing. */
function writeLauncher(path: string, content: string, windows: boolean): void {
  const temporary = `${path}.${String(process.pid)}.tmp`;
  try {
    writeFileSync(temporary, content, { mode: 0o700 });
    chmodSync(temporary, windows ? 0o600 : 0o700);
    replaceFile(temporary, path, windows);
  } catch {
    try {
      rmSync(temporary);
    } catch {
      // Never written, or not removable now: the next run writes it again.
    }
  }
}

/**
 * Students installed before `marea-report` existed get it the next time they run Marea. The
 * launcher is written beside its place and renamed into it, so a running one is never seen half
 * written. This never fails: a launcher that cannot be written changes nothing else, `marea
 * report` still works, and the next run tries again.
 */
export function ensureReportLauncher(
  root: string,
  platform: NodeJS.Platform = process.platform,
): void {
  const bin = join(root, "bin");
  if (!existsSync(bin)) return;
  const windows = platform === "win32";
  const path = join(bin, windows ? `${REPORT_LAUNCHER}.cmd` : REPORT_LAUNCHER);
  const content = windows ? windowsReportLauncher() : posixReportLauncher();
  if (!holds(path, content)) writeLauncher(path, content, windows);
}

/** Options Marea reads before or after its command, as in `marea --lang en report`. */
const GLOBAL_OPTIONS = ["--lang", "--server"];

/** Where the command is: the first argument that is not a global option or its value. */
function commandIndex(forwarded: readonly string[]): number {
  let index = 0;
  // Stryker disable next-line EqualityOperator: one step past the end reads "undefined", which is
  // no global option, so the loop stops at the same index.
  while (index < forwarded.length) {
    const argument = String(forwarded[index]);
    if (GLOBAL_OPTIONS.includes(argument)) index += 2;
    else if (GLOBAL_OPTIONS.some((option) => argument.startsWith(`${option}=`))) index += 1;
    else break;
  }
  return index;
}

/**
 * The arguments of `marea report`, as the student's launcher forwards it to the installer: every
 * argument but `report` itself, so global options before it are kept. Undefined for anything else.
 */
export function reportArguments(request: {
  readonly action: string;
  readonly selected: string;
  readonly forwarded: readonly string[];
}): readonly string[] | undefined {
  if (request.action !== "run" || request.selected !== "student") return undefined;
  const index = commandIndex(request.forwarded);
  if (request.forwarded[index] !== "report") return undefined;
  return [...request.forwarded.slice(0, index), ...request.forwarded.slice(index + 1)];
}

// Stryker disable BlockStatement: emptying either catch block below still returns undefined.
/** The installation's server origin, or undefined when preview.json cannot be read. */
function installedServer(root: string): string | undefined {
  try {
    // Stryker disable next-line StringLiteral: without an encoding JSON.parse reads the same bytes
    // from a Buffer.
    return previewSettingsSchema.parse(JSON.parse(readFileSync(join(root, "preview.json"), "utf8")))
      .serverUrl;
  } catch {
    // The report carries preview.json as it is.
    return undefined;
  }
}

/** The server a normal run falls back to, after `--server` and the saved one. */
function fallbackServer(root: string): string | undefined {
  const url = (process.env.MAREA_SERVER_URL ?? "").trim() || installedServer(root);
  try {
    // Stryker disable next-line ConditionalExpression: serverOrigin(undefined) throws, which also
    // ends in undefined; the check keeps the types honest.
    return url === undefined ? undefined : serverOrigin(url);
  } catch {
    return undefined;
  }
}
// Stryker restore BlockStatement

/**
 * `marea report` reads as little as it can before collecting, without checking for updates or
 * starting the client: a damaged installation or a client that cannot start is what it reports.
 * Only the report modules are loaded, never the conversation or the agent.
 */
export async function runInstalledReport(options: {
  readonly root: string;
  readonly stateRoot: string;
  readonly arguments: readonly string[];
}): Promise<number> {
  ensureReportLauncher(options.root);
  const { runManagedReport } = await import("../../apps/student/src/managed-report.boundary.js");
  return runManagedReport({
    arguments: options.arguments,
    currentDirectory: process.cwd(),
    installRoot: options.root,
    stateRoot: options.stateRoot,
    serverUrl: fallbackServer(options.root),
    environment: process.env,
    output: {
      write: (text) => process.stdout.write(text),
      error: (text) => process.stderr.write(text),
    },
  });
}
