import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import { MAX_PROBLEM_REPORT_BYTES, ProblemReportEnvelopeSchema } from "@marea/protocol";

import { readPrivateTextFile, writePrivateFileAtomically } from "./filesystem.boundary.js";
import { REPORT_DIRECTORY, type ProblemReport } from "./problem-report.boundary.js";

export interface ReportStorageRuntime {
  readonly createDirectory: (path: string) => Promise<unknown>;
  readonly write: (path: string, value: string) => Promise<void>;
}

const production: ReportStorageRuntime = {
  createDirectory: (path) => mkdir(path, { recursive: true, mode: 0o700 }),
  write: writePrivateFileAtomically,
};

const reportFileName = (report: ProblemReport) =>
  `marea-report-${report.createdAt.replaceAll(":", "-")}.json`;

/**
 * Saves the report before anything is sent, so it survives a failed upload: in the state root's
 * reports folder, or in the current folder when that one cannot be written. Returns where it is.
 */
export async function saveProblemReport(
  report: ProblemReport,
  folders: { readonly stateRoot: string; readonly currentDirectory: string },
  runtime: ReportStorageRuntime = production,
): Promise<string> {
  const content = `${JSON.stringify(report)}\n`;
  try {
    const directory = join(resolve(folders.stateRoot), REPORT_DIRECTORY);
    await runtime.createDirectory(directory);
    const path = join(directory, reportFileName(report));
    await runtime.write(path, content);
    return path;
  } catch {
    const path = join(resolve(folders.currentDirectory), reportFileName(report));
    await runtime.write(path, content);
    return path;
  }
}

/** A report saved by `marea report`, or undefined when the file is missing or is not one. */
export async function readSavedReport(path: string): Promise<unknown> {
  try {
    const text = await readPrivateTextFile(resolve(path), MAX_PROBLEM_REPORT_BYTES);
    if (text === null) return undefined;
    const report: unknown = JSON.parse(text);
    return ProblemReportEnvelopeSchema.safeParse(report).success ? report : undefined;
  } catch {
    return undefined;
  }
}
