import { appendFileSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";

import { localDay, shiftDay } from "./day.js";
import { redactJson, redactText } from "./redaction.js";

/** The server's own log, under the data installation. */
export const SERVER_LOG_DIRECTORY = "logs";

export interface ServerLogLimits {
  /** A day's file is moved aside (replacing the previous one) before it grows past this. */
  readonly fileBytes: number;
  /** The oldest files are deleted while all of them together exceed this. */
  readonly totalBytes: number;
  /** Files of days older than this are deleted. */
  readonly retentionDays: number;
  /** A longer line is cut to this many characters. */
  readonly lineCharacters: number;
}

/** At most two files of 8 MiB a day, 30 days and 256 MiB in all. */
export const SERVER_LOG_LIMITS: ServerLogLimits = {
  fileBytes: 8 * 1_048_576,
  totalBytes: 256 * 1_048_576,
  retentionDays: 30,
  lineCharacters: 65_536,
};

/** `server-<day>.jsonl`, and `server-<day>.1.jsonl` for what was moved aside earlier that day. */
export function serverLogFile(day: string, earlier = false): string {
  return `server-${day}${earlier ? ".1" : ""}.jsonl`;
}

const LOG_FILE = /^server-(\d{4}-\d{2}-\d{2})(?:\.1)?\.jsonl$/u;

/**
 * The day files among `names`, oldest first. Their names sort that way: by day, and within a day
 * the file moved aside (`.1.jsonl`) before the current one.
 */
export function oldestLogsFirst(
  names: readonly string[],
): readonly { name: string; day: string }[] {
  return [...names].sort().flatMap((name) => {
    const match = LOG_FILE.exec(name);
    return match === null ? [] : [{ name, day: String(match[1]) }];
  });
}

/**
 * One persisted line: when it was written and either the JSON record the server wrote or its text,
 * without secrets. Records keep their own fields under `record`, so nothing can overwrite `at`.
 */
export function logEntry(line: string, at: Date, maximum: number): string {
  const cut = line.length > maximum;
  const text = cut ? line.slice(0, maximum) : line;
  let record: unknown;
  try {
    record = cut ? undefined : JSON.parse(text);
  } catch {
    // Plain text, such as a startup message.
  }
  const body =
    typeof record === "object" && record !== null && !Array.isArray(record)
      ? { record: redactJson(record) }
      : { text: redactText(text), ...(cut ? { truncated: true } : {}) };
  return `${JSON.stringify({ at: at.toISOString(), ...body })}\n`;
}

function sizeOf(path: string): number {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

/**
 * Appends the server's standard error to a private daily file under the installation. Writing is
 * best effort: no failure (a full disk, a missing directory) ever reaches the server.
 */
export class ServerLog {
  private pending = "";
  private prunedFor: string | undefined;
  /** The current day's file once its directory exists, with its size as last written. */
  private file: { day: string; size: number } | undefined;

  public constructor(
    private readonly directory: string,
    private readonly now: () => Date = () => new Date(),
    private readonly limits: ServerLogLimits = SERVER_LOG_LIMITS,
  ) {}

  /** Takes any chunk the server writes; complete lines are persisted at once. */
  public write(chunk: string): void {
    const lines = `${this.pending}${chunk}`.split("\n");
    const rest = String(lines.pop());
    this.pending = rest.slice(0, this.limits.lineCharacters + 1);
    for (const line of lines) if (line.trim() !== "") this.append(line);
  }

  /** Persists a last line that never got its line break, as when the server stops. */
  public flush(): void {
    const rest = this.pending;
    this.pending = "";
    if (rest.trim() !== "") this.append(rest);
  }

  private append(line: string): void {
    try {
      const at = this.now();
      const day = localDay(at);
      const path = join(this.directory, serverLogFile(day));
      if (this.file?.day !== day) {
        mkdirSync(this.directory, { recursive: true, mode: 0o700 });
        if (this.prunedFor !== day) {
          this.prunedFor = day;
          this.prune(day);
        }
        this.file = { day, size: sizeOf(path) };
      }
      const entry = logEntry(line, at, this.limits.lineCharacters);
      const bytes = Buffer.byteLength(entry);
      if (this.file.size > 0 && this.file.size + bytes > this.limits.fileBytes) {
        renameSync(path, join(this.directory, serverLogFile(day, true)));
        this.file.size = 0;
      }
      appendFileSync(path, entry, { mode: 0o600 });
      this.file.size += bytes;
    } catch {
      // Logging never breaks the server; the next line checks the directory and file again.
      this.file = undefined;
    }
  }

  /** Deletes days past retention, then the oldest files while the total is over its limit. */
  private prune(today: string): void {
    const oldest = shiftDay(today, -this.limits.retentionDays);
    const files = oldestLogsFirst(readdirSync(this.directory));
    let total = 0;
    const kept: { readonly path: string; readonly size: number }[] = [];
    for (const file of files) {
      const path = join(this.directory, file.name);
      if (file.day < oldest) rmSync(path);
      else {
        const size = sizeOf(path);
        total += size;
        kept.push({ path, size });
      }
    }
    for (const file of kept) {
      if (total <= this.limits.totalBytes) break;
      rmSync(file.path);
      total -= file.size;
    }
  }
}

/** A writable stream such as `process.stderr`. */
export interface WritableText {
  write: (chunk: string | Uint8Array, ...rest: never[]) => boolean;
}

/**
 * Copies everything later written to `stream` into `log`, without changing what is written or
 * how. Returns a function that stops copying and keeps a last unfinished line.
 */
export function persistWrites(
  stream: WritableText,
  log: Pick<ServerLog, "write" | "flush">,
): () => void {
  const original = stream.write;
  const decoder = new TextDecoder();
  stream.write = function (this: unknown, chunk: string | Uint8Array, ...rest: never[]) {
    try {
      log.write(typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }));
    } catch {
      // The copy is best effort.
    }
    return original.call(this, chunk, ...rest);
  };
  return () => {
    stream.write = original;
    log.write(decoder.decode());
    log.flush();
  };
}
