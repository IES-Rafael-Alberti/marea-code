import type { OpenRunResponse } from "@marea/protocol";

import { StudentHttpError } from "./http-error.js";

/** The server refused the run itself, not the class configuration it needs. */
export function isRunUnavailable(error: StudentHttpError): boolean {
  return error.code === "run.unavailable" && !error.classConfigurationRequired;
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
