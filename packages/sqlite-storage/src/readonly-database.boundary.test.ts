import { existsSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Failures of the next opens of a path, by SQLite code, raised at the first statement as Bun
 * raises them (`SQLiteError` with `code`), and every statement run.
 */
const sqlite = vi.hoisted(() => ({ failures: new Map<string, string[]>(), runs: [] as string[] }));
vi.mock("bun:sqlite", async () => {
  const fixture = await import("../test-support/bun-sqlite.fixture.js");
  class Database extends fixture.Database {
    #failure: string | undefined;
    constructor(path: string, options?: { readonly readonly?: boolean }) {
      super(path, options);
      this.#failure = sqlite.failures.get(path)?.shift();
    }
    override run(sql: string): void {
      sqlite.runs.push(sql);
      const failure = this.#failure;
      if (failure !== undefined && sql === "BEGIN")
        throw Object.assign(new Error(failure), { name: "SQLiteError", code: failure });
      super.run(sql);
    }
  }
  return { ...fixture, Database };
});

import { finalizedStatements, nativeOpens } from "../test-support/bun-sqlite.fixture.js";
import { BUSY_TIMEOUT_MS, openReadOnlySqliteDatabase } from "./readonly-database.boundary.js";

const roots: string[] = [];
afterEach(() => {
  sqlite.failures.clear();
  sqlite.runs.length = 0;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function databaseFile(): string {
  const root = mkdtempSync(join(tmpdir(), "marea-readonly-"));
  roots.push(root);
  return join(root, "marea.sqlite");
}
function seed(path: string, wal = false): DatabaseSync {
  const writer = new DatabaseSync(path);
  if (wal) writer.exec("PRAGMA journal_mode = WAL");
  writer.exec(
    "CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT); INSERT INTO notes (text) VALUES ('one')",
  );
  return writer;
}
const lastOpen = () => nativeOpens.at(-1);
const IMMUTABLE = (path: string) => `${pathToFileURL(path).href}?immutable=1`;
/** The opens made by `open`, as the source each one read and whether it is closed. */
function opens(open: () => object): [string, boolean][] {
  const before = nativeOpens.length;
  try {
    open();
  } catch {
    // The opens are what is checked.
  }
  return nativeOpens.slice(before).map((record): [string, boolean] => [record.path, record.closed]);
}

describe("a database opened only to read it", () => {
  it("reads a database as an ordinary read-only file and creates nothing", () => {
    const path = databaseFile();
    seed(path).close();
    const before = nativeOpens.length;
    const opened = openReadOnlySqliteDatabase(path);
    expect(opened.immutable).toBe(false);
    expect(sqlite.runs).toEqual(["BEGIN"]);
    expect(nativeOpens.length - before).toBe(1);
    expect(lastOpen()).toMatchObject({
      path,
      options: { readonly: true, safeIntegers: true, strict: true },
      closed: false,
    });
    expect(lastOpen()?.options).toEqual({ readonly: true, safeIntegers: true, strict: true });
    const { database } = opened;
    const finalized = finalizedStatements.count;
    expect(database.readAll("SELECT text FROM notes")).toEqual([{ text: "one" }]);
    expect(database.readOne("SELECT text FROM notes WHERE id = ?1", [1])).toEqual({ text: "one" });
    expect(database.readOne("SELECT text FROM notes WHERE id = 2")).toBeUndefined();
    expect(database.readAll("SELECT text FROM notes WHERE id = ?1", [2])).toEqual([]);
    // Every statement is finalized, even one that fails.
    expect(() =>
      database.readOne("SELECT text FROM notes WHERE id = ?1", [Symbol("unbindable")] as never),
    ).toThrow();
    expect(() =>
      database.readAll("SELECT text FROM notes WHERE id = ?1", [Symbol("unbindable")] as never),
    ).toThrow();
    expect(finalizedStatements.count - finalized).toBe(6);
    expect(() => {
      database.execute("DELETE FROM notes");
    }).toThrow("The database was opened only to read it.");
    expect(database.transaction(() => "inside")).toBe("inside");
    opened.close();
    expect(lastOpen()?.closed).toBe(true);
    expect(readdirSync(join(path, ".."))).toEqual(["marea.sqlite"]);
  });

  it("reads a file it cannot open as immutable only when no log holds changes, and says so", () => {
    const path = databaseFile();
    seed(path, true).close();
    expect(existsSync(`${path}-wal`)).toBe(false);
    sqlite.failures.set(path, ["SQLITE_CANTOPEN"]);
    const before = nativeOpens.length;
    const opened = openReadOnlySqliteDatabase(path);
    try {
      expect(opened.immutable).toBe(true);
      expect(nativeOpens.slice(before)).toEqual([
        { path, options: { readonly: true, safeIntegers: true, strict: true }, closed: true },
        {
          path: IMMUTABLE(path),
          options: { readonly: true, safeIntegers: true, strict: true },
          closed: false,
        },
      ]);
      expect(opened.database.readAll("SELECT text FROM notes")).toEqual([{ text: "one" }]);
    } finally {
      opened.close();
    }
    expect(readdirSync(join(path, ".."))).toEqual(["marea.sqlite"]);
    // An empty log holds no change either.
    writeFileSync(`${path}-wal`, "");
    sqlite.failures.set(path, ["SQLITE_CANTOPEN"]);
    const empty = openReadOnlySqliteDatabase(path);
    expect(empty.immutable).toBe(true);
    empty.close();
    // Bun reports extended codes, which name the same failure.
    sqlite.failures.set(path, ["SQLITE_CANTOPEN_FULLPATH"]);
    const extended = openReadOnlySqliteDatabase(path);
    expect(extended.immutable).toBe(true);
    extended.close();
    // Linux refuses the same file in a folder it may not write as a read-only directory.
    for (const failure of ["SQLITE_READONLY_DIRECTORY", "SQLITE_READONLY_CANTINIT"]) {
      sqlite.failures.set(path, [failure]);
      const linux = openReadOnlySqliteDatabase(path);
      expect(linux.immutable).toBe(true);
      linux.close();
    }
  });

  it("never reads as immutable a file whose log may hold changes, or that failed otherwise", () => {
    const path = databaseFile();
    seed(path, true).close();
    // A log with changes, and one that cannot even be looked at.
    writeFileSync(`${path}-wal`, "x");
    sqlite.failures.set(path, ["SQLITE_CANTOPEN"]);
    expect(() => openReadOnlySqliteDatabase(path)).toThrow("SQLITE_CANTOPEN");
    sqlite.failures.set(path, ["SQLITE_READONLY_DIRECTORY"]);
    expect(() => openReadOnlySqliteDatabase(path)).toThrow("SQLITE_READONLY_DIRECTORY");
    rmSync(`${path}-wal`);
    symlinkSync(`${path}-wal`, `${path}-wal`);
    sqlite.failures.set(path, ["SQLITE_CANTOPEN"]);
    expect(opens(() => openReadOnlySqliteDatabase(path))).toEqual([[path, true]]);
    rmSync(`${path}-wal`);
    for (const failure of [
      "SQLITE_IOERR",
      "SQLITE_CORRUPT",
      "XSQLITE_CANTOPEN",
      "XSQLITE_BUSY",
      "SQLITE_READONLY",
      "SQLITE_READONLY_DIRECTORYX",
      "XSQLITE_READONLY_CANTINIT",
      "SQLITE_READONLY_RECOVERY",
    ]) {
      sqlite.failures.set(path, [failure]);
      expect(() => openReadOnlySqliteDatabase(path)).toThrow(failure);
    }
    // Immutable cannot read it either: the first failure is the one reported.
    sqlite.failures.set(path, ["SQLITE_CANTOPEN"]);
    sqlite.failures.set(IMMUTABLE(path), ["SQLITE_NOTADB"]);
    expect(() => openReadOnlySqliteDatabase(path)).toThrow("SQLITE_CANTOPEN");
    expect(nativeOpens.at(-1)).toMatchObject({ path: IMMUTABLE(path), closed: true });
  });

  it("waits for a writer that holds the database locked, once", () => {
    const path = databaseFile();
    seed(path).close();
    expect(BUSY_TIMEOUT_MS).toBe(2_000);
    sqlite.failures.set(path, ["SQLITE_BUSY"]);
    const opened = openReadOnlySqliteDatabase(path);
    expect(opened.immutable).toBe(false);
    expect(sqlite.runs).toEqual(["BEGIN", "PRAGMA busy_timeout = 2000", "BEGIN"]);
    expect(opened.database.readAll("SELECT text FROM notes")).toEqual([{ text: "one" }]);
    opened.close();
    sqlite.failures.set(path, ["SQLITE_BUSY", "SQLITE_BUSY"]);
    expect(opens(() => openReadOnlySqliteDatabase(path))).toEqual([
      [path, true],
      [path, true],
    ]);
    sqlite.failures.set(path, ["SQLITE_BUSY", "SQLITE_BUSY"]);
    expect(() => openReadOnlySqliteDatabase(path)).toThrow("SQLITE_BUSY");
    // Bun reports extended codes, which name the same failure.
    sqlite.runs.length = 0;
    sqlite.failures.set(path, ["SQLITE_BUSY_RECOVERY"]);
    const recovering = openReadOnlySqliteDatabase(path);
    expect(recovering.immutable).toBe(false);
    expect(sqlite.runs).toEqual(["BEGIN", "PRAGMA busy_timeout = 2000", "BEGIN"]);
    recovering.close();
  });

  it("reads a running server's database with its log, as one snapshot", () => {
    const path = databaseFile();
    const writer = seed(path, true);
    try {
      expect(existsSync(`${path}-wal`)).toBe(true);
      const opened = openReadOnlySqliteDatabase(relative(process.cwd(), path));
      try {
        expect(lastOpen()?.path).toBe(path);
        writer.exec("INSERT INTO notes (text) VALUES ('two')");
        expect(opened.database.readAll("SELECT text FROM notes")).toEqual([{ text: "one" }]);
      } finally {
        opened.close();
      }
    } finally {
      writer.close();
    }
  });

  it("refuses a file that is not a database, and closes it", () => {
    const path = databaseFile();
    writeFileSync(
      path,
      "this is not a database, only text that is long enough to be read".repeat(20),
    );
    expect(() => openReadOnlySqliteDatabase(path)).toThrow(/not a database/u);
    // No other attempt: it is no SQLITE_CANTOPEN.
    expect(opens(() => openReadOnlySqliteDatabase(path))).toEqual([[path, true]]);
  });
});
