import { STARTUP_MESSAGE_ID, type OpenRunResponse } from "@marea/protocol";

import type { Clock, IdSource, StoredRun } from "./contracts.js";
import { appendKeyedEvent } from "./outbox-append.js";

export function prepareStoredStartup(run: StoredRun, response: OpenRunResponse): StoredRun {
  if (response.snapshot.agentMode !== "tutoring" || response.snapshot.startup === undefined)
    return run;
  const progress = response.startupState;
  if (progress === undefined) throw new Error("The server omitted durable tutor startup progress.");
  const existing = run.turns.find((turn) => turn.messageId === STARTUP_MESSAGE_ID);
  if (existing !== undefined) {
    if (existing.kind !== "startup") throw new Error("The tutor startup identity is reserved.");
    if ((progress === "completed" || progress === "cancelled") && existing.state !== progress) {
      throw new Error("Local tutor startup disagrees with the server's completed state.");
    }
    return run;
  }
  // Without its local copy, a startup the server saw begin starts over; its start is not repeated.
  const started = progress === "started";
  return {
    ...run,
    ...(started ? { eventKeys: [...run.eventKeys, "startup:started"] } : {}),
    turns: [
      ...run.turns,
      {
        kind: "startup",
        messageId: STARTUP_MESSAGE_ID,
        state: progress === "pending" || started ? "started" : progress,
      },
    ],
  };
}

/** Refuses workspace changes while the tutor prepares its read-only introduction. */
export class StartupReadOnlyError extends Error {
  readonly diagnosticCode = "startup.read-only";

  constructor() {
    super("Tutor startup can only read the project.");
    this.name = "StartupReadOnlyError";
  }
}

export function recordStartupProgress(
  run: StoredRun,
  state: "started" | "completed" | "cancelled",
  ids: IdSource,
  clock: Clock,
): StoredRun {
  return appendKeyedEvent(run, `startup:${state}`, (sequence) => ({
    eventType: "tutor-startup",
    state,
    eventId: ids.event(),
    sequence,
    occurredAt: clock.now(),
  }));
}
