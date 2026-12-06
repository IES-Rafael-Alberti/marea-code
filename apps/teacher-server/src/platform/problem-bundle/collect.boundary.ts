import { existsSync } from "node:fs";
import { join } from "node:path";

import { openReadOnlySqliteDatabase, type ReadOnlySqliteDatabase } from "@marea/sqlite-storage";

import { deflatedZip } from "../session-export/zip.js";
import { BUNDLE_LIMITS, bundleFiles, bundleName, type BundleLimits } from "./bundle.js";
import { timeSlices, type Pause } from "./cooperative.js";
import { collectDatabaseEvidence, type DatabaseEvidence } from "./database.boundary.js";
import type { BundleDay } from "./day.js";
import { failureText } from "./failure.js";
import { collectInstallation } from "./installation.boundary.js";
import { SERVER_LOG_DIRECTORY } from "./server-log.boundary.js";
import { readDayLog } from "./server-log-reader.boundary.js";

export interface ProblemBundleRequest {
  readonly installation: string;
  readonly day: BundleDay;
  readonly message: string | null;
  readonly now: Date;
  /** What the installer knows about itself, when it runs the command. */
  readonly launcher?: object;
}

export interface ProblemBundle {
  readonly name: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  /** Why the database part is missing, when it is. */
  readonly databaseProblem: string | null;
}

/** The database opened only to read it, or why it could not be. */
function openDatabase(path: string | null): ReadOnlySqliteDatabase | string {
  if (path === null) return "not configured: the installation's configuration names no database.";
  if (!existsSync(path)) return `not found: ${path}`;
  try {
    return openReadOnlySqliteDatabase(path);
  } catch (error) {
    return `unreadable: ${failureText(error)}`;
  }
}

/**
 * Builds the day's bundle from whatever is available, the same way for `marea-teacher report`
 * and for a running server: the database is opened only to read it, and contents are read only
 * once the bundle has room for them. An installation whose database cannot be read still yields
 * its logs and status. The work is split into bounded steps separated by `pause`, which by default
 * lets the event loop run every few milliseconds, so a running server keeps answering.
 */
export async function buildProblemBundle(
  request: ProblemBundleRequest,
  limits: BundleLimits = BUNDLE_LIMITS,
  pause: Pause = timeSlices(),
): Promise<ProblemBundle> {
  const installation = await collectInstallation(request.installation, request.launcher);
  const opened = openDatabase(installation.databasePath);
  const databaseProblem = typeof opened === "string" ? opened : null;
  try {
    // Each part of the evidence catches its own failures.
    const database: DatabaseEvidence | null =
      typeof opened === "string"
        ? null
        : await collectDatabaseEvidence(opened.database, request.day, pause);
    const files = await bundleFiles(
      {
        generatedAt: request.now.toISOString(),
        day: request.day,
        message: request.message,
        installation,
        log: await readDayLog(
          join(request.installation, SERVER_LOG_DIRECTORY),
          request.day,
          limits.logBytes,
          pause,
        ),
        database,
        databaseProblem,
        // A problem text has no such flag.
        databaseImmutable: (opened as Partial<ReadOnlySqliteDatabase>).immutable === true,
      },
      pause,
      limits,
    );
    return {
      name: bundleName(request.day.day, request.now),
      bytes: await deflatedZip(files),
      databaseProblem,
    };
  } finally {
    if (typeof opened !== "string") opened.close();
  }
}
