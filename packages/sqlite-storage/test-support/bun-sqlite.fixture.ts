import { DatabaseSync, type SQLInputValue } from "node:sqlite";

interface OpenOptions {
  readonly readonly?: boolean;
  readonly safeIntegers?: boolean;
  readonly strict?: boolean;
}
interface OpenRecord {
  path: string;
  options: OpenOptions;
  closed: boolean;
}

/** Every native open, so tests can prove which sources were read and that each was closed. */
export const nativeOpens: OpenRecord[] = [];
/** How many prepared statements were finalized, so tests can prove none is left open. */
export const finalizedStatements = { count: 0 };

/** The part of `bun:sqlite` the read-only opener uses, on Node's SQLite engine. */
export class Database {
  readonly #engine: DatabaseSync;
  readonly #opened: OpenRecord;

  constructor(path: string, options: OpenOptions = {}) {
    const { readonly = false, safeIntegers = false } = options;
    this.#engine = new DatabaseSync(path, { readOnly: readonly, readBigInts: safeIntegers });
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
