import { DatabaseSync, type SQLInputValue } from "node:sqlite";

interface OpenOptions {
  readonly readonly?: boolean;
  readonly safeIntegers?: boolean;
  readonly strict?: boolean;
}
interface OpenRecord {
  path: string;
  /** The options object, or the `constants` flags, the open was given. */
  options: OpenOptions | number;
  closed: boolean;
}

/** The flags of `sqlite3.h` that `bun:sqlite` publishes, with their real values. */
export const constants = { SQLITE_OPEN_READONLY: 0x01, SQLITE_OPEN_URI: 0x40 } as const;

/** Every native open, so tests can prove which sources were read and that each was closed. */
export const nativeOpens: OpenRecord[] = [];
/** How many prepared statements were finalized, so tests can prove none is left open. */
export const finalizedStatements = { count: 0 };

/** What an open asks for, from Bun's options or from its flags, which never read big integers. */
function opening(options: OpenOptions | number): { readOnly: boolean; readBigInts: boolean } {
  if (typeof options === "number")
    return { readOnly: options % 2 === constants.SQLITE_OPEN_READONLY, readBigInts: false };
  return { readOnly: options.readonly === true, readBigInts: options.safeIntegers === true };
}

/** The part of `bun:sqlite` the read-only opener uses, on Node's SQLite engine. */
export class Database {
  readonly #engine: DatabaseSync;
  readonly #opened: OpenRecord;

  constructor(path: string, options: OpenOptions | number = {}) {
    this.#engine = new DatabaseSync(path, opening(options));
    this.#opened = { path, options, closed: false };
    nativeOpens.push(this.#opened);
  }

  run(sql: string): void {
    this.#engine.exec(sql);
  }

  prepare(sql: string) {
    const statement = this.#engine.prepare(sql);
    return {
      all: (...parameters: SQLInputValue[]) => statement.all(...parameters),
      // Bun reads a missing row as null.
      get: (...parameters: SQLInputValue[]) => statement.get(...parameters) ?? null,
      safeIntegers: (enabled: boolean) => {
        statement.setReadBigInts(enabled);
      },
      finalize: () => {
        finalizedStatements.count += 1;
      },
    };
  }

  close(): void {
    this.#opened.closed = true;
    this.#engine.close();
  }
}
