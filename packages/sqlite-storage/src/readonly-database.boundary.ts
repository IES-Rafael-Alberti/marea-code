import { statSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { Database, type Statement } from "bun:sqlite";

import type { SqliteApplicationDatabase, SqliteParameter, SqliteRow } from "./contracts.js";

/** An existing database opened only to read it, inside one read snapshot. */
export interface ReadOnlySqliteDatabase {
  readonly database: SqliteApplicationDatabase;
  /** Read as an immutable file: changes a server had not checkpointed would be missing. */
  readonly immutable: boolean;
  close(): void;
}

/** How long a read waits for a writer that holds the database locked, once it found it busy. */
export const BUSY_TIMEOUT_MS = 2_000;

/** Runs `sql` with a statement that is always finalized, even when it fails. */
function prepared<T>(
  native: Database,
  sql: string,
  run: (statement: Statement<SqliteRow, SqliteParameter[]>) => T,
): T {
  const statement = native.prepare<SqliteRow, SqliteParameter[]>(sql);
  try {
    return run(statement);
  } finally {
    statement.finalize();
  }
}

/**
 * A read-only connection inside one read snapshot. A file that is not a database, or one that
 * cannot be read this way, fails here rather than in every later read.
 */
function connect(source: string, busyTimeout?: number): Database {
  const native = new Database(source, { readonly: true, safeIntegers: true, strict: true });
  try {
    // A connection setting only: nothing is written.
    if (busyTimeout !== undefined) native.run(`PRAGMA busy_timeout = ${String(busyTimeout)}`);
    native.run("BEGIN");
    prepared(native, "SELECT COUNT(*) AS tables FROM sqlite_schema", (statement) =>
      statement.all(),
    );
    return native;
  } catch (error) {
    native.close();
    throw error;
  }
}

/**
 * SQLite's result code of a failure, such as `SQLITE_BUSY` or the extended
 * `SQLITE_BUSY_RECOVERY`, or a file system code.
 */
function code(error: unknown): string {
  return String((error as { readonly code?: unknown }).code);
}

/** Whether the database has no write-ahead log with changes in it; an unreadable one may have. */
function noPendingLog(path: string): boolean {
  try {
    return statSync(`${path}-wal`).size === 0;
  } catch (error) {
    return code(error) === "ENOENT";
  }
}

/**
 * Whether a failure says the file cannot be opened plainly, read-only: macOS reports
 * `SQLITE_CANTOPEN` for a WAL database whose log is missing, Linux a read-only directory where
 * its shared memory cannot be made.
 */
function cannotOpenPlainly(failure: string): boolean {
  return (
    failure.startsWith("SQLITE_CANTOPEN") ||
    failure === "SQLITE_READONLY_DIRECTORY" ||
    failure === "SQLITE_READONLY_CANTINIT"
  );
}

/** The connection, and whether it reads the file as immutable. */
function open(path: string): { readonly native: Database; readonly immutable: boolean } {
  try {
    return { native: connect(path), immutable: false };
  } catch (error) {
    // A writer holds the database locked for a moment, as during a checkpoint.
    if (code(error).startsWith("SQLITE_BUSY"))
      return { native: connect(path, BUSY_TIMEOUT_MS), immutable: false };
    if (!cannotOpenPlainly(code(error)) || !noPendingLog(path)) throw error;
    try {
      return { native: connect(`${pathToFileURL(path).href}?immutable=1`), immutable: true };
    } catch {
      throw error;
    }
  }
}

/**
 * Opens an existing database only to read it, as the schema inspection does: no initialization
 * lock, no file created and no write. Every read sees one snapshot.
 *
 * It is opened as an ordinary read-only file, which also reads the write-ahead log of a running
 * server or of one that stopped abruptly. A database a writer holds locked is tried once more,
 * waiting up to `BUSY_TIMEOUT_MS`. Only when the file cannot be opened plainly (`SQLITE_CANTOPEN`,
 * or on Linux `SQLITE_READONLY_DIRECTORY` or `SQLITE_READONLY_CANTINIT`, as for a WAL database
 * closed cleanly, whose missing log or shared memory a read-only connection cannot create)
 * and no write-ahead log with changes exists is it read as an immutable file, and `immutable`
 * says so. Any other failure is the first one, thrown as it is.
 */
export function openReadOnlySqliteDatabase(path: string): ReadOnlySqliteDatabase {
  const { native, immutable } = open(resolve(path));
  const database: SqliteApplicationDatabase = {
    execute() {
      throw new Error("The database was opened only to read it.");
    },
    readAll: (sql, parameters = []) =>
      prepared(native, sql, (statement) => statement.all(...parameters)),
    readOne: (sql, parameters = []) =>
      prepared(native, sql, (statement) => statement.get(...parameters) ?? undefined),
    // Already inside the read snapshot.
    transaction: (operation) => operation(),
  };
  return {
    database,
    immutable,
    close: () => {
      native.close();
    },
  };
}
