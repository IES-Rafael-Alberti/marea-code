import { isDeepStrictEqual } from "node:util";

import type { CanonicalRunEvent, OpenRunResponse } from "@marea/protocol";

import type { StoredRun, StoredTurn } from "./contracts.js";
import { prepareStoredStartup } from "./local-startup.js";

function isPristineOpening(run: StoredRun): boolean {
  return (
    run.snapshot === null &&
    run.snapshotId === null &&
    run.nextSequence === 1 &&
    run.outbox.length === 0 &&
    run.eventKeys.length === 0 &&
    run.turns.length === 0 &&
    run.approvals.length === 0 &&
    run.effects.length === 0 &&
    (run.pendingApprovals?.length ?? 0) === 0 &&
    run.pendingDelivery === null
  );
}

function assertPendingDeliveryMatchesOutbox(run: StoredRun): void {
  const delivery = run.pendingDelivery?.events;
  if (delivery === undefined) return;
  if (
    delivery.length === 0 ||
    delivery.some((event, index) => !isDeepStrictEqual(event, run.outbox[index]))
  ) {
    throw new Error("The pending delivery is not an exact prefix of the local event outbox.");
  }
}

/** The last event this computer knows the server has, and the last one it created. */
function knownSequences(run: StoredRun) {
  const firstPending = run.outbox[0]?.value.sequence ?? run.nextSequence;
  return { acknowledged: firstPending - 1, created: run.nextSequence - 1 };
}

/** The server has fewer events than this computer delivered, or more than it ever created. */
export function isOutsideServerRange(run: StoredRun, response: OpenRunResponse): boolean {
  const { acknowledged, created } = knownSequences(run);
  return (
    response.highestDurableSequence < acknowledged || response.highestDurableSequence > created
  );
}

/** The session went on elsewhere: the server's events are not the ones this computer created. */
export function divergesFromServer(
  run: StoredRun,
  response: OpenRunResponse,
  serverEvents: readonly CanonicalRunEvent[],
): boolean {
  if (isOutsideServerRange(run, response)) return true;
  const recorded = new Map(serverEvents.map((event) => [event.sequence, event.eventId]));
  return run.outbox.some(
    ({ value }) =>
      value.sequence <= response.highestDurableSequence &&
      recorded.get(value.sequence) !== value.eventId,
  );
}

function withLease(run: StoredRun, response: OpenRunResponse): StoredRun {
  return {
    ...run,
    phase: "active",
    leaseExpiresAt: response.lease.expiresAt,
    leaseIssuedAt: response.lease.issuedAt,
    runId: response.lease.runId,
    runToken: response.lease.token,
    snapshot: response.snapshot,
    snapshotId: response.snapshot.id,
  };
}

/** The run is back on this computer, so a question refused for being elsewhere can be asked. */
function withoutElsewhereFailure(turn: StoredTurn): StoredTurn {
  if (turn.lastFailure?.kind !== "session-continued-elsewhere") return turn;
  const askable = { ...turn };
  delete askable.lastFailure;
  return askable;
}

/** The local copy of the run goes on with a new lease. */
export function activatedRun(run: StoredRun, response: OpenRunResponse): StoredRun {
  assertActivationCompatible(run, response);
  return prepareStoredStartup(
    {
      ...withLease(run, response),
      nextSequence: Math.max(run.nextSequence, response.highestDurableSequence + 1),
      turns: run.turns.map(withoutElsewhereFailure),
    },
    response,
  );
}

/** What the server recorded of a run that this computer takes over. */
export interface RecordedRun {
  /** The question that was still waiting for its answer. */
  readonly unanswered: { readonly messageId: string; readonly text: string } | null;
}

/**
 * The run as the server recorded it, in place of the local copy. The question left without an
 * answer is asked again, without recording it twice.
 */
export function recordedRun(
  run: StoredRun,
  response: OpenRunResponse,
  { unanswered }: RecordedRun,
): StoredRun {
  const prepared = prepareStoredStartup(
    {
      ...withLease(run, response),
      approvals: [],
      effects: [],
      eventKeys: [],
      nextSequence: response.highestDurableSequence + 1,
      outbox: [],
      pendingApprovals: [],
      pendingDelivery: null,
      turns: [],
    },
    response,
  );
  if (unanswered === null) return prepared;
  const { messageId, text } = unanswered;
  return {
    ...prepared,
    eventKeys: [...prepared.eventKeys, `student:${messageId}`],
    turns: [...prepared.turns, { messageId, state: "started", studentText: text }],
  };
}

/** Without the tutor's memory, an answer or an approval that was halfway starts over. */
export function withoutUnfinishedAnswers(run: StoredRun): StoredRun {
  return {
    ...run,
    pendingApprovals: [],
    turns: run.turns.map((turn) => {
      if (turn.state !== "started") return turn;
      const unanswered = { ...turn };
      delete unanswered.text;
      return unanswered;
    }),
  };
}

export function assertActivationCompatible(run: StoredRun, response: OpenRunResponse): void {
  if (run.runId !== null && run.runId !== response.lease.runId) {
    throw new Error("The open response addressed another run.");
  }
  if (
    (run.snapshotId !== null && run.snapshotId !== response.snapshot.id) ||
    (run.snapshot !== null && !isDeepStrictEqual(run.snapshot, response.snapshot))
  ) {
    throw new Error("The open response changed the run's immutable snapshot.");
  }
  assertPendingDeliveryMatchesOutbox(run);
  if (isPristineOpening(run)) return;
  const pendingSequences = run.outbox.map((event) => event.value.sequence);
  const firstPending = pendingSequences[0] ?? run.nextSequence;
  if (
    pendingSequences.some(
      (sequence, index) => sequence !== firstPending + index || sequence >= run.nextSequence,
    )
  ) {
    throw new Error("The local event outbox is inconsistent with its next sequence.");
  }
  if (isOutsideServerRange(run, response)) {
    throw new Error("The open response cannot be reconciled with local durable events.");
  }
}
