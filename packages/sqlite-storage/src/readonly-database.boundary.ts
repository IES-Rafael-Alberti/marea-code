import {
  closeSync,
  copyFileSync,
  mkdtempSync,
  openSync,
  rmSync,
  statSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { constants, Database, type Statement } from "bun:sqlite";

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

/** A statement as Bun runs it: `safeIntegers` exists at run time but not in Bun's types. */
type SafeStatement = Statement<SqliteRow, SqliteParameter[]> & {
  safeIntegers(enabled: boolean): void;
};

/**
 * The ordinary read-only open. Parameters are always positional arrays, so `strict`, which only
 * changes how named parameters bind, makes no difference to any read.
 */
const PLAIN = { readonly: true, safeIntegers: true, strict: true } as const;
/** Header bytes 18 and 19 at 1: a rollback-journal database, which needs no log to be read. */
const ROLLBACK_JOURNAL = new Uint8Array([1, 1]);

/**
 * Runs `sql` with a statement that is always finalized, even when it fails, and reads every
 * integer exactly, as `bigint` where it does not fit a number.
 */
function prepared<T>(
  native: Database,
  sql: string,
  run: (statement: Statement<SqliteRow, SqliteParameter[]>) => T,
): T {
  const statement = native.prepare<SqliteRow, SqliteParameter[]>(sql);
  try {
    (statement as SafeStatement).safeIntegers(true);
    return run(statement);
  } finally {
    statement.finalize();
  }
}

/**
 * A read-only connection inside one read snapshot. A file that is not a database, or one that
 * cannot be read this way, fails here rather than in every later read.
 */
function connect(native: Database, busyTimeout?: number): Database {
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

/** The connection, whether it reads the file as immutable, and what to remove once closed. */
interface Opened {
  readonly native: Database;
  readonly immutable: boolean;
  readonly discard?: () => void;
}

/**
 * The main file copied into a private folder (only its owner may enter it) and marked as a
 * rollback-journal database, then opened plainly. With no log holding changes the main file is
 * the whole database, so the copy reads the same as an immutable open; the folder goes on close.
 */
function readCopy(path: string): Opened {
  const folder = mkdtempSync(join(tmpdir(), "marea-readonly-"));
  const discard = () => {
    rmSync(folder, { recursive: true });
  };
  try {
    const copy = join(folder, "marea.sqlite");
    copyFileSync(path, copy);
    const file = openSync(copy, "r+");
    try {
      writeSync(file, ROLLBACK_JOURNAL, 0, ROLLBACK_JOURNAL.length, 18);
    } finally {
      closeSync(file);
    }
    return { native: connect(new Database(copy, PLAIN)), immutable: true, discard };
  } catch (error) {
    discard();
    throw error;
  }
}

/** The file read as immutable: through a `file:` URI, or where SQLite cannot, from a copy. */
function readImmutable(path: string): Opened {
  try {
    const uri = `${pathToFileURL(path).href}?immutable=1`;
    // Bun's options do not let SQLite read a `file:` URI, so this open takes flags, which carry
    // no `safeIntegers`: every statement turns it on instead. They are read here, not when the
    // module loads, so a `bun:sqlite` stand-in without `constants` can still load the package.
    const flags = constants.SQLITE_OPEN_READONLY | constants.SQLITE_OPEN_URI;
    return { native: connect(new Database(uri, flags)), immutable: true };
  } catch {
    return readCopy(path);
  }
}

function open(path: string): Opened {
  try {
    return { native: connect(new Database(path, PLAIN)), immutable: false };
  } catch (error) {
    // A writer holds the database locked for a moment, as during a checkpoint.
    if (code(error).startsWith("SQLITE_BUSY"))
      return { native: connect(new Database(path, PLAIN), BUSY_TIMEOUT_MS), immutable: false };
    if (!cannotOpenPlainly(code(error)) || !noPendingLog(path)) throw error;
    try {
      return readImmutable(path);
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
 * says so: through a `file:` URI, or, where that cannot be opened either, from a private copy of
 * the main file that is removed on close. Any other failure is the first one, thrown as it is.
 */
export function openReadOnlySqliteDatabase(path: string): ReadOnlySqliteDatabase {
  const { native, immutable, discard } = open(resolve(path));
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
      discard?.();
    },
  };
}
