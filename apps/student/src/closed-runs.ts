import type { RunId } from "@marea/protocol";

import type { AgentRuntime, StudentState } from "./contracts.js";
import type { StudentHttpError } from "./http-error.js";
import type { LocalSession } from "./local-session.js";

/** Runs whose closure is waiting to be cleaned up; a few are enough to retry. */
const MAX_CLOSED_RUNS = 64;

/**
 * Records a run the server confirmed closed, whose tutor memory is still to be forgotten. The
 * field is left out while nothing is waiting, so the state file keeps its usual shape.
 */
export function withClosedRun(state: StudentState, runId: RunId): StudentState {
  const waiting = (state.closedRuns ?? []).filter((candidate) => candidate !== runId);
  return { ...state, closedRuns: [...waiting, runId].slice(-MAX_CLOSED_RUNS) };
}

/** Drops a run whose tutor memory was forgotten. */
export function withoutClosedRun(state: StudentState, runId: RunId): StudentState {
  const { closedRuns = [], ...rest } = state;
  const waiting = closedRuns.filter((candidate) => candidate !== runId);
  return waiting.length === 0 ? rest : { ...rest, closedRuns: waiting };
}

/** A refusal that names why the server closed the run confirms that it is closed. */
export function closedByServer(error: StudentHttpError): boolean {
  return error.runClosedReason !== undefined;
}

/** Queues the cleanup of a refused run when the refusal says the server closed it. */
export async function rememberIfClosed(
  local: Pick<LocalSession, "rememberClosedRun">,
  error: StudentHttpError,
  runId: RunId | null,
): Promise<void> {
  if (closedByServer(error)) await local.rememberClosedRun(runId);
}

/** Forgets the tutor's memory of every run the server confirmed closed, as far as it can. */
export async function forgetClosedRuns(
  local: Pick<LocalSession, "closedRuns" | "forgotRun">,
  agent: Pick<AgentRuntime, "forgetRun">,
): Promise<void> {
  for (const runId of await local.closedRuns()) {
    try {
      await agent.forgetRun?.(runId);
      await local.forgotRun(runId);
    } catch {
      // The conversation merely stays on disk until a later start retries.
    }
  }
}
