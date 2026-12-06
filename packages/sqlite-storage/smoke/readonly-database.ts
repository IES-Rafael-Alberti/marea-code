// The read-only open, as the teacher server's problem bundle uses it, against real bun:sqlite, which the unit tests mock: a
// cleanly closed WAL database, a copy whose log still holds changes, a running server's database,
// a database a writer holds locked and a file that is not a database.
import assert from "node:assert/strict";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Database } from "bun:sqlite";

import { openReadOnlySqliteDatabase } from "../src/readonly-database.boundary.js";

const root = mkdtempSync(join(tmpdir(), "marea-readonly-smoke-"));
function notes(path: string): string[] {
  const opened = openReadOnlySqliteDatabase(path);
  try {
    return opened.database.readAll("SELECT text FROM notes").map((row) => String(row.text));
  } finally {
    opened.close();
  }
}

function walDatabase(name: string): { path: string; writer: Database } {
  mkdirSync(join(root, name));
  const path = join(root, name, "marea.sqlite");
  const writer = new Database(path);
  writer.run("PRAGMA journal_mode = WAL");
  writer.run("CREATE TABLE notes (id INTEGER PRIMARY KEY, text TEXT)");
  writer.run("INSERT INTO notes (text) VALUES ('one')");
  return { path, writer };
}

try {
  // Closed cleanly, in a folder it may not write: Bun cannot open it plainly without its log, so
  // it is read as an immutable file, and nothing is created next to it.
  const closed = walDatabase("closed");
  closed.writer.run("PRAGMA wal_checkpoint(TRUNCATE)");
  closed.writer.close();
  for (const suffix of ["-wal", "-shm"]) rmSync(`${closed.path}${suffix}`, { force: true });
  assert.throws(() => {
    const plain = new Database(closed.path, { readonly: true });
    try {
      plain.run("BEGIN");
      plain.prepare("SELECT COUNT(*) FROM notes").all();
    } finally {
      plain.close();
    }
  }, /unable to open database file/u);
  chmodSync(join(root, "closed"), 0o555);
  const before = readdirSync(join(root, "closed"));
  const immutable = openReadOnlySqliteDatabase(closed.path);
  assert.equal(immutable.immutable, true);
  immutable.close();
  assert.deepEqual(notes(closed.path), ["one"]);
  assert.deepEqual(readdirSync(join(root, "closed")), before);
  chmodSync(join(root, "closed"), 0o755);

  // A copy whose log still holds changes and has no shared-memory file is read plainly, changes
  // included: only a file that cannot be opened at all, without such a log, is read as immutable.
  const pending = walDatabase("pending");
  mkdirSync(join(root, "copy"));
  const copy = join(root, "copy", "marea.sqlite");
  for (const suffix of ["", "-wal"]) copyFileSync(`${pending.path}${suffix}`, `${copy}${suffix}`);
  pending.writer.close();
  const copied = openReadOnlySqliteDatabase(copy);
  assert.equal(copied.immutable, false);
  assert.deepEqual(
    copied.database.readAll("SELECT text FROM notes").map((row) => row.text),
    ["one"],
  );
  copied.close();

  // A running server: read plainly with its log, as one snapshot.
  const running = walDatabase("running");
  assert.equal(existsSync(`${running.path}-wal`), true);
  const live = openReadOnlySqliteDatabase(running.path);
  running.writer.run("INSERT INTO notes (text) VALUES ('two')");
  assert.deepEqual(
    live.database.readAll("SELECT text FROM notes").map((row) => row.text),
    ["one"],
  );
  live.close();
  assert.deepEqual(notes(running.path), ["one", "two"]);
  running.writer.close();

  // Held locked by a writer: tried once more with a busy timeout, then refused as busy.
  const locked = join(root, "locked.sqlite");
  const holder = new Database(locked);
  holder.run("CREATE TABLE notes (text TEXT)");
  holder.run("PRAGMA locking_mode = EXCLUSIVE");
  holder.run("BEGIN EXCLUSIVE");
  holder.run("INSERT INTO notes VALUES ('one')");
  const waited = performance.now();
  assert.throws(() => openReadOnlySqliteDatabase(locked), { code: "SQLITE_BUSY" });
  assert.ok(performance.now() - waited >= 1_900);
  holder.run("COMMIT");
  holder.close();

  // Not a database: refused with the first failure.
  const garbage = join(root, "garbage.sqlite");
  writeFileSync(garbage, "not a database ".repeat(100));
  assert.throws(() => openReadOnlySqliteDatabase(garbage), /not a database/u);

  console.log("readonly-database smoke: ok");
} finally {
  for (const name of ["closed", "running"])
    if (existsSync(join(root, name))) chmodSync(join(root, name), 0o755);
  rmSync(root, { recursive: true, force: true });
}
