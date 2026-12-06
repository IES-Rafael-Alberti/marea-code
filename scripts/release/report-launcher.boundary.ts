import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { previewSettingsSchema } from "./preview-channel.js";
import {
  posixReportLauncher,
  REPORT_LAUNCHER,
  windowsReportLauncher,
} from "./preview-launchers.js";

/**
 * Students installed before `marea-report` existed get it the next time they run Marea. A launcher
 * that cannot be written changes nothing else: `marea report` still works.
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
  try {
    if (existsSync(path) && readFileSync(path, "utf8") === content) return;
    writeFileSync(path, content, { mode: 0o700 });
    chmodSync(path, windows ? 0o600 : 0o700);
  } catch {
    // The next run tries again.
  }
}

/** `marea report`, as the student's launcher forwards it to the installer. */
export const asksReport = (request: {
  readonly action: string;
  readonly selected: string;
  readonly forwarded: readonly string[];
}): boolean =>
  request.action === "run" && request.selected === "student" && request.forwarded[0] === "report";

/** The installation's server, or undefined when preview.json cannot be read. */
function installedServer(root: string): string | undefined {
  try {
    return previewSettingsSchema.parse(JSON.parse(readFileSync(join(root, "preview.json"), "utf8")))
      .serverUrl;
  } catch {
    // The report carries preview.json as it is.
    return undefined;
  }
}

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
    serverUrl: (process.env.MAREA_SERVER_URL ?? "").trim() || installedServer(options.root),
    environment: process.env,
    output: {
      write: (text) => process.stdout.write(text),
      error: (text) => process.stderr.write(text),
    },
  });
}
