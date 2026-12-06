import { mkdir, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  MAX_PROBLEM_REPORT_BYTES,
  ProblemReportEnvelopeSchema,
  type ProblemReportEnvelope,
} from "@marea/protocol";

import { readPrivateTextFile, writePrivateFileAtomically } from "./filesystem.boundary.js";
import { REPORT_DIRECTORY, type ProblemReport } from "./problem-report.boundary.js";

/** Older reports are deleted: each one holds the whole conversation. */
export const KEPT_REPORTS = 10;
const SAVED_REPORT = /^marea-report-.+\.json$/u;

export interface ReportStorageRuntime {
  readonly createDirectory: (path: string) => Promise<unknown>;
  readonly write: (path: string, value: string) => Promise<void>;
  readonly list: (path: string) => Promise<readonly string[]>;
  readonly remove: (path: string) => Promise<void>;
}

const production: ReportStorageRuntime = {
  createDirectory: (path) => mkdir(path, { recursive: true, mode: 0o700 }),
  write: writePrivateFileAtomically,
  list: (path) => readdir(path),
  remove: (path) => rm(path),
};

const reportFileName = (report: ProblemReport) =>
  `marea-report-${report.createdAt.replaceAll(":", "-")}.json`;

/** Keeps the newest saved reports; their names sort by creation time. */
async function pruneReports(directory: string, runtime: ReportStorageRuntime): Promise<void> {
  try {
    const saved = (await runtime.list(directory)).filter((name) => SAVED_REPORT.test(name)).sort();
    for (const name of saved.slice(0, -KEPT_REPORTS)) await runtime.remove(join(directory, name));
  } catch {
    // An old report left behind is harmless; the new one is already saved.
  }
}

export interface SavedReportLocation {
  readonly path: string;
  /** The reports folder could not be written, so the report is in the current folder. */
  readonly fallback: boolean;
}

/**
 * Saves the report before anything is sent, so it survives a failed upload: in the state root's
 * reports folder, keeping the newest ones, or in the current folder when that one cannot be
 * written.
 */
export async function saveProblemReport(
  report: ProblemReport,
  folders: { readonly stateRoot: string; readonly currentDirectory: string },
  runtime: ReportStorageRuntime = production,
): Promise<SavedReportLocation> {
  const content = `${JSON.stringify(report)}\n`;
  const directory = join(resolve(folders.stateRoot), REPORT_DIRECTORY);
  try {
    await runtime.createDirectory(directory);
    const path = join(directory, reportFileName(report));
    await runtime.write(path, content);
    await pruneReports(directory, runtime);
    return { path, fallback: false };
  } catch {
    const path = join(resolve(folders.currentDirectory), reportFileName(report));
    await runtime.write(path, content);
    return { path, fallback: true };
  }
}

export type SavedReport =
  | { readonly kind: "report"; readonly report: ProblemReportEnvelope }
  | { readonly kind: "too-large" | "invalid" };

/** A report saved by `marea report`, or why the file cannot be sent as one. */
export async function readSavedReport(path: string): Promise<SavedReport> {
  try {
    const text = await readPrivateTextFile(resolve(path), MAX_PROBLEM_REPORT_BYTES);
    // Stryker disable next-line ConditionalExpression: JSON.parse(null) reads null, which is no
    // report either.
    if (text === null) return { kind: "invalid" };
    const parsed = ProblemReportEnvelopeSchema.safeParse(JSON.parse(text));
    return parsed.success ? { kind: "report", report: parsed.data } : { kind: "invalid" };
  } catch (error) {
    if (error instanceof Error && error.name === "StudentStateFileTooLargeError")
      return { kind: "too-large" };
    return { kind: "invalid" };
  }
}
