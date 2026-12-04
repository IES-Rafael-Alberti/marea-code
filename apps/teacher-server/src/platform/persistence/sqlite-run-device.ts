import { RunDeviceIdSchema, UtcTimestampSchema } from "@marea/protocol";
import type { SqliteApplicationDatabase } from "@marea/sqlite-storage";
import * as z from "zod";

import { RunContinuedElsewhereError } from "../../identity/errors.js";
import type { RunDevice } from "../../sessions/contracts.js";
import { rowJson, rowText } from "./row-parser.boundary.js";

/**
 * Key prefix, in the metadata table, of the computer that owns each run and since when. The
 * key-value table needs no schema change, and retention removes the entry with the run.
 */
const RUN_DEVICE_PREFIX = "run-device:";
const StoredDeviceSchema = z.object({ id: RunDeviceIdSchema, since: UtcTimestampSchema }).strict();

function storedDevice(database: SqliteApplicationDatabase, runId: string) {
  const row = database.readOne("SELECT value FROM marea_metadata WHERE key = ?1", [
    `${RUN_DEVICE_PREFIX}${runId}`,
  ]);
  return row === undefined ? undefined : rowJson(row, "value", StoredDeviceSchema);
}

/** Refuses a computer whose run the student went on with at another one, unless it takes it back. */
export function requireRunDevice(
  database: SqliteApplicationDatabase,
  runId: string,
  device: RunDevice | undefined,
): void {
  if (device === undefined || device.takesOver) return;
  const owner = storedDevice(database, runId);
  if (owner !== undefined && owner.id !== device.id) throw new RunContinuedElsewhereError();
}

/** The computer that opens a run owns it; one that gives no name leaves the run without owner. */
export function rememberRunDevice(
  database: SqliteApplicationDatabase,
  runId: string,
  device: RunDevice | undefined,
  now: string,
): void {
  if (storedDevice(database, runId)?.id === device?.id) return;
  const key = `${RUN_DEVICE_PREFIX}${runId}`;
  if (device === undefined) {
    database.execute("DELETE FROM marea_metadata WHERE key = ?1", [key]);
    return;
  }
  database.execute(
    `INSERT INTO marea_metadata(key, value) VALUES (?1, ?2)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, JSON.stringify({ id: device.id, since: now })],
  );
}

/** Whether a lease stopped working because another computer took its run, which is still open. */
export function continuedElsewhere(
  database: SqliteApplicationDatabase,
  leaseTokenHash: string,
): boolean {
  const lease = database.readOne(
    `SELECT leases.run_id, leases.issued_at FROM marea_run_leases leases
      JOIN marea_runs runs ON runs.id = leases.run_id
      WHERE leases.token_hash = ?1 AND leases.revoked_at IS NOT NULL AND runs.state = 'active'`,
    [leaseTokenHash],
  );
  if (lease === undefined) return false;
  const owner = storedDevice(database, rowText(lease, "run_id"));
  return owner !== undefined && rowText(lease, "issued_at") < owner.since;
}
