import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { arch, hostname, platform, release, userInfo, version as osVersion } from "node:os";
import { join, resolve } from "node:path";

import { CURRENT_PROTOCOL_VERSION, PROBLEM_REPORT_FORMAT } from "@marea/protocol";

import {
  collectReportFiles,
  contentBytes,
  type ReportFile,
  type ReportFileFilter,
} from "./report-files.boundary.js";
import {
  redactEnvironment,
  redactText,
  redactValue,
  secretsIn,
} from "./report-redaction.boundary.js";

/** Saved reports live here, inside the state root, and are never part of a later report. */
export const REPORT_DIRECTORY = "reports";
const CREDENTIAL_FILE = "credential.json";
export const REPORT_FILE_BYTES = 4 * 1_048_576;
/** Shared by the installation and the state, well below what a server accepts once encoded. */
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
  /** Paths are relative to `client.installRoot` and `client.stateRoot`. */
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

/** Saved credentials, read only so their values can be removed wherever else they appear. */
async function credentialSecrets(root: string, files: readonly ReportFile[]): Promise<string[]> {
  const secrets: string[] = [];
  for (const file of files.filter(({ omitted }) => omitted === "excluded")) {
    try {
      secrets.push(...secretsIn(await readFile(join(root, file.path), "utf8")));
    } catch {
      // A credential that cannot be read cannot leak either.
    }
  }
  return secrets;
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
      : await collectReportFiles(installRoot, installationFilter, {
          fileBytes: REPORT_FILE_BYTES,
          totalBytes: REPORT_TOTAL_BYTES,
        });
  const state = await collectReportFiles(stateRoot, stateFilter, {
    fileBytes: REPORT_FILE_BYTES,
    totalBytes: REPORT_TOTAL_BYTES - contentBytes(installation),
  });
  const secrets = await credentialSecrets(stateRoot, state);
  for (const file of [...installation, ...state])
    if (file.text !== undefined) secrets.push(...secretsIn(file.text));
  const redactFiles = (files: readonly ReportFile[]) =>
    files.map((file) =>
      file.text === undefined ? file : { ...file, text: redactText(file.text, secrets) },
    );
  return {
    format: PROBLEM_REPORT_FORMAT,
    formatVersion: 1,
    reportId: runtime.reportId(),
    createdAt: runtime.now().toISOString(),
    message:
      request.message === null
        ? null
        : redactText(request.message, secrets).slice(0, MAX_REPORT_MESSAGE),
    client: redactValue(
      clientDescription(request, runtime, installRoot, stateRoot),
      secrets,
    ) as Record<string, unknown>,
    server: redactValue(request.server, secrets) as Record<string, unknown>,
    environment: redactEnvironment(runtime.environment, secrets),
    installation: redactFiles(installation),
    state: redactFiles(state),
  };
}
