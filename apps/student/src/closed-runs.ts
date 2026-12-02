import type { RunId } from "@marea/protocol";

import type { StudentState } from "./contracts.js";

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
