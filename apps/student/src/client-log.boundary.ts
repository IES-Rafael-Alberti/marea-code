import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import { createFailureLog } from "./failure-log.boundary.js";
import { writePrivateFileAtomically } from "./filesystem.boundary.js";

/** In the state root, beside the saved server: it outlives every project and server change. */
export const CLIENT_LOG_FILE = "client-log.jsonl";
const CLIENT_LOG_BYTES = 1_048_576;
const MAX_CAUSE_DEPTH = 4;

/**
 * A private record of what happened on this computer that the teacher's server may never see:
 * each start, and every failure with its full detail. Problem reports carry it.
 */
export type ClientLogDetails = Readonly<Record<string, unknown>>;

export interface ClientLog {
  /** Details given as a function are worked out inside the record, where nothing can escape. */
  record(event: string, details?: ClientLogDetails | (() => ClientLogDetails)): Promise<void>;
}

/** What is left of an error whose own properties throw when read. */
export const UNDESCRIBABLE_ERROR = "[an error that cannot be described]";

/** A field that cannot be written as JSON, such as a circular object, is kept as text. */
function serializable(value: unknown): unknown {
  try {
    JSON.stringify(value);
    return value;
  } catch {
    return String(value);
  }
}

/**
 * Everything an error says about itself, including the chain of causes. It never throws, even
 * for an error whose properties do: a description must not hide the failure it describes.
 */
export function describeError(error: unknown, depth = 0): unknown {
  try {
    return describe(error, depth);
  } catch {
    return { value: UNDESCRIBABLE_ERROR };
  }
}

function describe(error: unknown, depth: number): unknown {
  if (!(error instanceof Error)) return { value: serializable(error) };
  const own = Object.fromEntries(
    Object.entries(error)
      .filter(([name, value]) => name !== "cause" && typeof value !== "function")
      .map(([name, value]) => [name, serializable(value)]),
  );
  return {
    ...own,
    name: error.name,
    message: error.message,
    stack: error.stack,
    ...(error.cause !== undefined && depth < MAX_CAUSE_DEPTH
      ? { cause: describeError(error.cause, depth + 1) }
      : {}),
  };
}

export function createClientLog(
  stateRoot: string,
  clock: () => Date = () => new Date(),
): ClientLog {
  const root = resolve(stateRoot);
  const log = createFailureLog(
    join(root, CLIENT_LOG_FILE),
    writePrivateFileAtomically,
    CLIENT_LOG_BYTES,
  );
  return Object.freeze({
    async record(
      event: string,
      details: ClientLogDetails | (() => ClientLogDetails) = {},
    ): Promise<void> {
      try {
        const fields = typeof details === "function" ? details() : details;
        await mkdir(root, { recursive: true, mode: 0o700 });
        await log.append({ at: clock().toISOString(), event, ...fields });
      } catch {
        // A record that cannot be written must never stop Marea or hide the original failure.
      }
    },
  });
}
