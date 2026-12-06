import { readFile } from "node:fs/promises";
import { join } from "node:path";

import * as z from "zod";

import type { Pause } from "./cooperative.js";
import type { BundleDay } from "./day.js";
import { shiftDay } from "./day.js";
import { redactJson } from "./redaction.js";
import { serverLogFile } from "./server-log.boundary.js";

/** The server's log lines of one day, newest kept when they do not all fit. */
export interface DayLog {
  /** JSON lines, oldest first. */
  readonly text: string;
  readonly lines: number;
  /** Older lines of the day left out to stay within the size limit. */
  readonly omittedLines: number;
  /** Lines that are not log entries, such as a line cut by a full disk. */
  readonly unreadableLines: number;
  /** The day's server-side errors, newest kept. */
  readonly errors: readonly object[];
  /** Whether the log directory had no file for the day at all. */
  readonly missing: boolean;
}

const Entry = z
  .object({
    at: z.iso.datetime(),
    record: z.looseObject({}).optional(),
    text: z.string().optional(),
  })
  .loose();

/** Events and text that describe a failure rather than ordinary progress. */
const FAILURE = /error|fail|reject|refus|unavailable|abandon|uncertain|stall|not start/iu;
/** Outcomes of a step that did not happen, such as a schema migration refused or failed. */
const FAILED_OUTCOME = /error|fail|newer-schema/iu;
/** Diagnostics written only when something failed, named by their `kind`. */
const FAILURE_KINDS: ReadonlySet<unknown> = new Set(["dashboard-release"]);

/**
 * Whether a log entry reports a failure: a failed outcome, a failure event or text, a startup
 * diagnostic such as a rejected dashboard release, a model call diagnostic (written only for a
 * failed or abandoned call, with `code` and `settlement` but no event) or an evaluation
 * diagnostic (a draft the model got wrong).
 */
export function isServerFailure(entry: z.infer<typeof Entry>): boolean {
  const record = entry.record;
  if (record === undefined) return FAILURE.test(String(entry.text));
  if (typeof record.outcome === "string" && FAILED_OUTCOME.test(record.outcome)) return true;
  if (typeof record.event === "string") return FAILURE.test(record.event);
  if (FAILURE_KINDS.has(record.kind)) return true;
  if (typeof record.code === "string" && typeof record.settlement === "string") return true;
  return record.component === "evaluation";
}

const MAX_ERRORS = 1_000;

/** The file's lines, or null when it cannot be read. */
async function readLines(path: string): Promise<readonly string[] | null> {
  try {
    return (await readFile(path, "utf8")).split("\n");
  } catch {
    return null;
  }
}

/** The log entry, or null for a line that is not one. */
function parseEntry(line: string): z.infer<typeof Entry> | null {
  try {
    return Entry.parse(JSON.parse(line));
  } catch {
    return null;
  }
}

interface Collected {
  readonly kept: string[];
  readonly errors: object[];
  unreadable: number;
}

/** Adds the lines of one file that fall within the day. */
async function collect(
  lines: readonly string[],
  day: BundleDay,
  into: Collected,
  pause: Pause,
): Promise<void> {
  for (const line of lines) {
    if (line === "") continue;
    await pause();
    const entry = parseEntry(line);
    if (entry === null) into.unreadable++;
    else if (entry.at >= day.from && entry.at < day.to) {
      // A line written by an older server may still hold what is now removed.
      const redacted = redactJson(entry) as object;
      into.kept.push(JSON.stringify(redacted));
      if (isServerFailure(entry)) into.errors.push(redacted);
    }
  }
}

/**
 * Reads the day's entries from the files of the day and its neighbours, so a server running in
 * another time zone than this command still contributes every line of the interval. Files are
 * read without blocking and each line is a step separated by `pause`.
 */
export async function readDayLog(
  directory: string,
  day: BundleDay,
  maxBytes: number,
  pause: Pause,
): Promise<DayLog> {
  const collected: Collected = { kept: [], errors: [], unreadable: 0 };
  let found = false;
  for (const offset of [-1, 0, 1])
    for (const earlier of [true, false]) {
      const lines = await readLines(
        join(directory, serverLogFile(shiftDay(day.day, offset), earlier)),
      );
      if (lines === null) continue;
      found = true;
      await collect(lines, day, collected, pause);
    }
  const { kept, errors, unreadable } = collected;
  let start = kept.length;
  let bytes = 0;
  while (start > 0) {
    const size = Buffer.byteLength(String(kept[start - 1])) + 1;
    if (bytes + size > maxBytes) break;
    bytes += size;
    start--;
  }
  const text = kept.slice(start).join("\n");
  return {
    text: text === "" ? "" : `${text}\n`,
    lines: kept.length - start,
    omittedLines: start,
    unreadableLines: unreadable,
    errors: errors.slice(-MAX_ERRORS),
    missing: !found,
  };
}
