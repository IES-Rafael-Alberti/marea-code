import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { failureText } from "../../apps/teacher-server/src/platform/problem-bundle/failure.js";
import { readActivation } from "./install.boundary.js";
import { previewSettingsSchema, type PreviewSettings } from "./preview-channel.js";

/** The installation's settings, or why they could not be read. */
function previewSettings(root: string): {
  readonly settings?: PreviewSettings;
  readonly problem?: string;
} {
  try {
    return {
      settings: previewSettingsSchema.parse(
        // Stryker disable next-line StringLiteral: without an encoding JSON.parse reads the same
        // bytes from a Buffer.
        JSON.parse(readFileSync(join(root, "preview.json"), "utf8")),
      ),
    };
  } catch (error) {
    return { problem: `unreadable: ${failureText(error)}` };
  }
}

function activation(root: string) {
  try {
    return readActivation(join(root, "programs"));
  } catch (error) {
    return `unreadable: ${failureText(error)}`;
  }
}

/**
 * `marea-teacher report`, run by the installer itself before any update check, readiness check or
 * interrupted-update recovery, and without starting the server: a server that cannot start is
 * what the teacher reports. Sets the exit code and returns true; false for every other command.
 */
export async function runTeacherReport(request: {
  readonly action: string;
  readonly selected: string;
  readonly flags: ReadonlyMap<string, string>;
  readonly forwarded: readonly string[];
}): Promise<boolean> {
  if (request.action !== "run" || request.selected !== "server") return false;
  if (request.forwarded[0] !== "report") return false;
  const root = resolve(request.flags.get("--root") ?? join(homedir(), ".marea-preview", "server"));
  const preview = previewSettings(root);
  const { runReportCommand } =
    await import("../../apps/teacher-server/src/platform/problem-bundle/report-command.boundary.js");
  process.exitCode = await runReportCommand({
    arguments: request.forwarded.slice(1),
    installation: preview.settings?.installation ?? join(root, "installation"),
    // The folder the teacher runs the command in; the installation's own folder if it refuses.
    directories: [process.cwd(), join(root, "reports")],
    launcher: {
      root,
      preview: preview.settings ?? preview.problem,
      activation: activation(root),
    },
    output: {
      write: (text) => process.stdout.write(text),
      error: (text) => process.stderr.write(text),
    },
  });
  return true;
}
