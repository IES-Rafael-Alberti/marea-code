import { randomUUID } from "node:crypto";
import { arch, hostname, platform, release, userInfo, version as osVersion } from "node:os";
import { join, relative, resolve, sep } from "node:path";

import { CURRENT_PROTOCOL_VERSION, PROBLEM_REPORT_FORMAT } from "@marea/protocol";

import {
  collectReportFiles,
  contentBytes,
  scanFile,
  type ReportFile,
  type ReportFileFilter,
} from "./report-files.boundary.js";
import {
  createRedactor,
  learnEnvironmentSecrets,
  learnSecrets,
  redactEnvironment,
  redactFileText,
  redactValue,
  type Redactor,
} from "./report-redaction.boundary.js";
import { existingStateDirectory } from "./student-state-directory.boundary.js";

/** Saved reports live here, inside the state root, and are never part of a later report. */
export const REPORT_DIRECTORY = "reports";
const CREDENTIAL_FILE = "credential.json";
export const REPORT_FILE_BYTES = 4 * 1_048_576;
/** Shared by the installation and the state, encoded as JSON, below what a server accepts. */
export const REPORT_TOTAL_BYTES = 24 * 1_048_576;
/** The longest message a server accepts. */
export const MAX_REPORT_MESSAGE = 16_384;

export interface ProblemReport {
  readonly format: typeof PROBLEM_REPORT_FORMAT;
  readonly formatVersion: 1;
  readonly reportId: string;
  readonly createdAt: string;
  readonly message: string | null;
  readonly client: Readonly<Record<string, unknown>>;
  readonly server: Readonly<Record<string, unknown>>;
  readonly environment: Readonly<Record<string, string>>;
  /** Paths are relative to `client.installRoot` and `client.stateRoot`, most useful first. */
  readonly installation: readonly ReportFile[];
  readonly state: readonly ReportFile[];
}

export interface ProblemReportRequest {
  readonly message: string | null;
  readonly clientVersion: string;
  readonly locale: string;
  readonly currentDirectory: string;
  /** The managed installation folder, or undefined when Marea runs without one. */
  readonly installRoot: string | undefined;
  readonly stateRoot: string;
  /** The selected server, whose state for the current project comes first. */
  readonly serverUrl: string | undefined;
  /** What the server answered, or `{ origin: null }` when there is no server to ask. */
  readonly server: Readonly<Record<string, unknown>>;
}

export interface ProblemReportRuntime {
  readonly now: () => Date;
  readonly reportId: () => string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly user: () => string;
}

const production: ProblemReportRuntime = {
  now: () => new Date(),
  reportId: () => `report:${randomUUID()}`,
  environment: process.env,
  user: () => userInfo().username,
};

/** Only the installation's small descriptive files: settings, activation, manifests, launchers. */
const INSTALLATION_FILES =
  /^(?:[^/]+\.(?:json|txt)|programs\/active\.(?:json|txt)|programs\/[^/]+\/manifest\.json|bin\/[^/]+)$/u;
export const installationFilter: ReportFileFilter = (path) =>
  INSTALLATION_FILES.test(path) ? "read" : "skip";

/** All of the student's state except earlier reports; saved credentials are only listed. */
export const stateFilter: ReportFileFilter = (path) => {
  if (path === REPORT_DIRECTORY || path.startsWith(`${REPORT_DIRECTORY}/`)) return "skip";
  return path.split("/").at(-1) === CREDENTIAL_FILE ? "list" : "read";
};

/**
 * The state root's own files (settings, server, logs) first, then the folder of the current
 * project on the selected server, then every other project.
 */
export function stateRank(current: string | undefined): (path: string) => number {
  return (path) => {
    if (!path.includes("/")) return 0;
    return current !== undefined && path.startsWith(`${current}/`) ? 1 : 2;
  };
}

/** The current project's state folder, relative to the state root, without moving anything. */
function currentStateFolder(request: ProblemReportRequest, stateRoot: string): string | undefined {
  if (request.serverUrl === undefined) return undefined;
  const directory = existingStateDirectory(stateRoot, request.serverUrl, request.currentDirectory);
  return relative(stateRoot, directory).split(sep).join("/");
}

/**
 * Learns every secret in the collected files, each read whole, whatever the report keeps of it.
 * Returns the files that could not be read to the end: their content is left out, since a
 * secret in the unread part would not be known.
 */
async function learnFileSecrets(
  root: string,
  files: readonly ReportFile[],
  into: Set<string>,
): Promise<ReadonlySet<string>> {
  const unscanned = new Set<string>();
  for (const file of files) {
    try {
      await scanFile(join(root, file.path), (text) => {
        learnSecrets(text, into);
      });
    } catch {
      unscanned.add(file.path);
    }
  }
  return unscanned;
}

/** The files as they go into the report: redacted, or without content when it was not scanned. */
function redactedFiles(
  files: readonly ReportFile[],
  unscanned: ReadonlySet<string>,
  redact: Redactor,
): ReportFile[] {
  return files.map((file) => {
    if (file.text === undefined) return file;
    if (unscanned.has(file.path))
      return { path: file.path, bytes: file.bytes, omitted: "unreadable" };
    return { ...file, text: redactFileText(file.text, redact) };
  });
}

function currentUser(runtime: ProblemReportRuntime): string | null {
  try {
    return runtime.user();
  } catch {
    // Some containers have no user entry.
    return null;
  }
}

function clientDescription(
  request: ProblemReportRequest,
  runtime: ProblemReportRuntime,
  installRoot: string | null,
  stateRoot: string,
): Record<string, unknown> {
  return {
    version: request.clientVersion,
    protocolVersion: CURRENT_PROTOCOL_VERSION,
    locale: request.locale,
    platform: platform(),
    arch: arch(),
    osRelease: release(),
    osVersion: osVersion(),
    hostname: hostname(),
    user: currentUser(runtime),
    runtime: process.versions,
    currentDirectory: request.currentDirectory,
    installRoot,
    stateRoot,
  };
}

/** Collects everything about Marea on this computer, with credentials removed. */
export async function createProblemReport(
  request: ProblemReportRequest,
  runtime: ProblemReportRuntime = production,
): Promise<ProblemReport> {
  const stateRoot = resolve(request.stateRoot);
  const installRoot = request.installRoot === undefined ? null : resolve(request.installRoot);
  const installation =
    installRoot === null
      ? []
      : await collectReportFiles(installRoot, {
          filter: installationFilter,
          rank: () => 0,
          limits: { fileBytes: REPORT_FILE_BYTES, totalBytes: REPORT_TOTAL_BYTES },
        });
  const state = await collectReportFiles(stateRoot, {
    filter: stateFilter,
    rank: stateRank(currentStateFolder(request, stateRoot)),
    limits: {
      fileBytes: REPORT_FILE_BYTES,
      totalBytes: REPORT_TOTAL_BYTES - contentBytes(installation),
    },
  });
  const secrets = new Set<string>();
  const unscannedInstallation =
    installRoot === null
      ? new Set<string>()
      : await learnFileSecrets(installRoot, installation, secrets);
  const unscannedState = await learnFileSecrets(stateRoot, state, secrets);
  learnEnvironmentSecrets(runtime.environment, secrets);
  const redact = createRedactor(secrets);
  return {
    format: PROBLEM_REPORT_FORMAT,
    formatVersion: 1,
    reportId: runtime.reportId(),
    createdAt: runtime.now().toISOString(),
    message: request.message === null ? null : redact(request.message).slice(0, MAX_REPORT_MESSAGE),
    client: redactValue(
      clientDescription(request, runtime, installRoot, stateRoot),
      redact,
    ) as Record<string, unknown>,
    server: redactValue(request.server, redact) as Record<string, unknown>,
    environment: redactEnvironment(runtime.environment, redact),
    installation: redactedFiles(installation, unscannedInstallation, redact),
    state: redactedFiles(state, unscannedState, redact),
  };
}
