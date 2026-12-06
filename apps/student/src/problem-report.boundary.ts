import { randomUUID } from "node:crypto";
import { arch, hostname, platform, release, userInfo, version as osVersion } from "node:os";
import { relative, resolve, sep } from "node:path";

import { CURRENT_PROTOCOL_VERSION, PROBLEM_REPORT_FORMAT } from "@marea/protocol";

import {
  collectReportFiles,
  contentBytes,
  SCAN_SIZES,
  type ReportFile,
  type ScanSizes,
  type ReportFileFilter,
} from "./report-files.boundary.js";
import { createKnownSecrets } from "./report-known-secrets.js";
import {
  createNameRedactor,
  createRedactor,
  learnEnvironmentSecrets,
  learnSecrets,
  redactEnvironment,
  redactValue,
  withheld,
  type Redaction,
} from "./report-redaction.boundary.js";
import { INVALID_SERVER_URL } from "./report-upload.boundary.js";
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

/** What a report keeps of each file and of all of them, and how it reads large files whole. */
export interface ReportLimits {
  readonly fileBytes: number;
  readonly totalBytes: number;
  readonly scan: ScanSizes;
}

export const REPORT_LIMITS: ReportLimits = {
  fileBytes: REPORT_FILE_BYTES,
  totalBytes: REPORT_TOTAL_BYTES,
  scan: SCAN_SIZES,
};

export interface ProblemReportRuntime {
  readonly limits: ReportLimits;
  readonly now: () => Date;
  readonly reportId: () => string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly user: () => string;
}

const production: ProblemReportRuntime = {
  limits: REPORT_LIMITS,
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
    // Stryker disable next-line ConditionalExpression: without a current folder the prefix would
    // be "undefined/", which no state folder is called.
    return current !== undefined && path.startsWith(`${current}/`) ? 1 : 2;
  };
}

/** The current project's state folder, relative to the state root, without moving anything. */
function currentStateFolder(request: ProblemReportRequest, stateRoot: string): string | undefined {
  if (request.serverUrl === undefined) return undefined;
  const directory = existingStateDirectory(stateRoot, request.serverUrl, request.currentDirectory);
  return relative(stateRoot, directory).split(sep).join("/");
}

/** A state path's project folder (`student/<id>`), or the path itself at the top. */
const stateFolderOf = (path: string) => path.split("/").slice(0, 2).join("/");

/**
 * The state files whose content stays out: none when every secret was learned; otherwise the
 * top-level logs and every file in a folder with a file whose secrets could not all be learned.
 */
function uncheckedState(files: readonly ReportFile[]): (path: string) => boolean {
  const failed = new Set(
    files.filter((file) => file.unlearned).map((file) => stateFolderOf(file.path)),
  );
  return (path) =>
    failed.size > 0 &&
    (!path.includes("/") || [...failed].some((folder) => path.startsWith(`${folder}/`)));
}

/** The files as they go into the report: redacted, or without content when left unchecked. */
function redactedFiles(
  files: readonly ReportFile[],
  unchecked: (path: string) => boolean,
  redaction: Redaction,
): ReportFile[] {
  // Only what a saved report holds: never the lead-in or what was learned. A collected file
  // without content always says why, so the default is never used.
  // Stryker disable next-line StringLiteral: the default only satisfies the types.
  return files.map(({ path: found, bytes, text, truncated, omitted = "unreadable", leadIn }) => {
    const path = redaction.name(found);
    if (text === undefined) return { path, bytes, omitted };
    if (unchecked(found)) return { path, bytes, omitted: "unchecked" };
    return {
      path,
      bytes,
      text: redaction.text(text, leadIn),
      ...(truncated ? { truncated } : {}),
    };
  });
}

/** Texts Marea writes itself into what it describes, which hold nothing from outside. */
const MAREA_WORDS = new Set<unknown>([INVALID_SERVER_URL]);

/** The value with the free text in `fields` withheld, except Marea's own words. */
function withheldFields(
  value: Readonly<Record<string, unknown>>,
  fields: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      fields.includes(key) && !MAREA_WORDS.has(item) ? withheld(String(item)) : item,
    ]),
  );
}

/** At most `length` UTF-16 units, never half of a character. */
function cutText(text: string, length: number): string {
  const end = /[\uD800-\uDBFF]/u.test(text.charAt(length - 1)) ? length - 1 : length;
  return text.slice(0, end);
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
  const { limits } = runtime;
  // Secrets are learned from every file while it is collected, whatever the report keeps of it.
  const secrets = createKnownSecrets();
  learnEnvironmentSecrets(runtime.environment, secrets);
  const learn = (text: string, atEnd: boolean, next = 0) => {
    // A credential that runs on past what the next part repeats would reach it without its
    // name, so the file is left unlearned, as one that cannot be read.
    if (learnSecrets(text, secrets, atEnd) < next) throw new Error();
    return !secrets.overflow;
  };
  // Stryker disable ConditionalExpression,ArrowFunction: a missing installation folder has no
  // files either way, and one rank for every file keeps their order whatever it returns.
  const installation =
    installRoot === null
      ? []
      : await collectReportFiles(installRoot, {
          filter: installationFilter,
          rank: () => 0,
          limits,
          learn,
          scan: limits.scan,
        });
  // Stryker restore ConditionalExpression,ArrowFunction
  const state = await collectReportFiles(stateRoot, {
    filter: stateFilter,
    rank: stateRank(currentStateFolder(request, stateRoot)),
    limits: {
      fileBytes: limits.fileBytes,
      totalBytes: limits.totalBytes - contentBytes(installation),
    },
    learn,
    scan: limits.scan,
  });
  // Past the most secrets that can be kept, no text or name is trusted to be free of the rest.
  // A state file that could not be read whole may hold a token that was never learned, which
  // the student may have pasted into any free text: that text is then withheld too.
  const overflow = secrets.overflow;
  const unlearned = state.some((file) => file.unlearned);
  const redaction: Redaction = {
    text: overflow ? withheld : createRedactor(secrets.values),
    name: overflow ? withheld : createNameRedactor(secrets.values),
  };
  const free: Redaction = unlearned ? { ...redaction, text: withheld } : redaction;
  const withFreeText = (value: Readonly<Record<string, unknown>>, fields: readonly string[]) =>
    unlearned ? withheldFields(value, fields) : value;
  const stateUnchecked = uncheckedState(state);
  return {
    format: PROBLEM_REPORT_FORMAT,
    formatVersion: 1,
    reportId: runtime.reportId(),
    createdAt: runtime.now().toISOString(),
    message:
      request.message === null ? null : cutText(free.text(request.message), MAX_REPORT_MESSAGE),
    client: redactValue(
      withFreeText(clientDescription(request, runtime, installRoot, stateRoot), [
        "currentDirectory",
      ]),
      redaction,
    ) as Record<string, unknown>,
    server: redactValue(withFreeText(request.server, ["body", "error"]), redaction) as Record<
      string,
      unknown
    >,
    environment: redactEnvironment(runtime.environment, free),
    installation: redactedFiles(
      installation,
      (path) => overflow || installation.some((file) => file.unlearned && file.path === path),
      redaction,
    ),
    state: redactedFiles(state, (path) => overflow || stateUnchecked(path), redaction),
  };
}
