import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { currentSqliteSchema } from "@marea/sqlite-storage";

import { readInstallationStatus } from "../operations-cli/installation-status.js";
import { readOperationsConfig } from "../operations-cli/operations-config.js";
import { failureText } from "./failure.js";
import { CREDENTIAL_SECTIONS, redactJson } from "./redaction.js";
import { SERVER_LOG_DIRECTORY } from "./server-log.boundary.js";

/** Private configuration files copied into the bundle, without their secrets. */
export const CONFIG_FILES = [
  "teacher-host.json",
  "operations.json",
  "operator-cli.json",
  "server-settings.json",
] as const;

export interface InstallationEvidence {
  /** JSON files of the bundle, as values: the bundle serializes them once, already redacted. */
  readonly files: readonly { readonly name: string; readonly value: unknown }[];
  readonly serverVersion: string | null;
  readonly schemaVersion: number | null;
  readonly supportedSchemaVersion: number;
  /** Where the application database is, when the configuration says so. */
  readonly databasePath: string | null;
  readonly problems: readonly string[];
}

/** A private JSON file without secrets, `absent`, or why it could not be read. */
function readJson(path: string): unknown {
  let text: string;
  try {
    text = String(readFileSync(path));
  } catch {
    return "absent";
  }
  try {
    return redactJson(JSON.parse(text), CREDENTIAL_SECTIONS);
  } catch (error) {
    return `unreadable: ${failureText(error)}`;
  }
}

function logFiles(root: string): readonly { readonly name: string; readonly bytes: number }[] {
  try {
    const directory = join(root, SERVER_LOG_DIRECTORY);
    // Stryker disable next-line MethodExpression: APFS already lists names sorted; ext4 and NTFS do not.
    return readdirSync(directory)
      .sort()
      .map((name) => ({ name, bytes: statSync(join(directory, name)).size }));
  } catch {
    return [];
  }
}

/** A field of a parsed JSON object, or undefined for anything else. */
function field(value: unknown, key: string): unknown {
  return (value as Readonly<Record<string, unknown>> | null | undefined)?.[key];
}

/**
 * The installation as this command finds it, read without the installation lock or opening the
 * database for writing: status, sanitized configuration, an interrupted update and the log files.
 */
export async function collectInstallation(
  root: string,
  launcher?: object,
): Promise<InstallationEvidence> {
  const problems: string[] = [];
  let status: unknown = null;
  try {
    status = redactJson(await readInstallationStatus(root));
  } catch (error) {
    problems.push(`Installation status: ${failureText(error)}`);
  }
  let databasePath: string | null = null;
  try {
    databasePath = readOperationsConfig(root).databasePath;
  } catch (error) {
    problems.push(`Operations configuration: ${failureText(error)}`);
  }
  const configs = CONFIG_FILES.map((name) => ({
    name,
    value: readJson(join(root, "config", name)),
  }));
  const included = configs.filter((config) => typeof config.value !== "string");
  const summary = {
    installation: root,
    status,
    configFiles: Object.fromEntries(
      configs.map((config) => [
        config.name,
        typeof config.value === "string" ? config.value : "included",
      ]),
    ),
    // The journal an interrupted update leaves; see the preview server update.
    updateJournal: readJson(join(root, "state", "preview-update-pending.json")),
    logFiles: logFiles(root),
    ...(launcher === undefined ? {} : { launcher: redactJson(launcher, CREDENTIAL_SECTIONS) }),
  };
  const serverVersion = field(
    Object.fromEntries(configs.map((config) => [config.name, config.value]))["teacher-host.json"],
    "serverVersion",
  );
  const schemaVersion = field(status, "schemaVersion");
  return {
    files: [
      { name: "server/installation.json", value: summary },
      ...included.map((config) => ({ name: `server/config/${config.name}`, value: config.value })),
    ],
    serverVersion: typeof serverVersion === "string" ? serverVersion : null,
    schemaVersion: typeof schemaVersion === "number" ? schemaVersion : null,
    supportedSchemaVersion: currentSqliteSchema().version,
    databasePath,
    problems,
  };
}
