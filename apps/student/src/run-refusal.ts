import type { OpenRunResponse } from "@marea/protocol";

import { StudentHttpError } from "./http-error.js";

/** The server refused the run itself, not the class configuration it needs. */
export function isRunUnavailable(error: StudentHttpError): boolean {
  return error.code === "run.unavailable" && !error.classConfigurationRequired;
}

/** The server will refuse this event every time; retrying it can only block the ones after it. */
export function isPermanentRejection(error: StudentHttpError): boolean {
  return error.code === "request.invalid" && !error.retryable;
}

export function isRejectedPendingClose(error: StudentHttpError): boolean {
  return isRunUnavailable(error) || (error.status === 401 && error.code === "auth.invalid");
}

/**
 * Opens again the run of a pending close whose open answer was lost. Null when the server has
 * closed that run since: nothing is left to close, and `drop` forgets it locally.
 */
export async function openForClose(
  open: () => Promise<OpenRunResponse>,
  drop: () => Promise<null>,
): Promise<OpenRunResponse | null> {
  try {
    return await open();
  } catch (error) {
    if (!(error instanceof StudentHttpError) || !isRunUnavailable(error)) throw error;
    return drop();
  }
}
