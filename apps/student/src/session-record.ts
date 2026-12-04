import {
  CURRENT_PROTOCOL_VERSION,
  type CanonicalRunEvent,
  type OpenRunResponse,
  type SessionToken,
} from "@marea/protocol";

import type { AgentRuntime, IdSource, StoredRun } from "./contracts.js";
import type { StudentHistoryServer } from "./http-history.boundary.js";
import type { LocalSession } from "./local-session.js";
import { divergesFromServer, isOutsideServerRange } from "./local-session-recovery.js";
import {
  sessionTranscript,
  tutorMemory,
  unansweredTurn,
  type TranscriptTurn,
} from "./session-transcript.js";

/** The most events the protocol serves in one answer. */
const PAGE_EVENTS = 32;

export interface SessionRecordOptions {
  readonly agent: AgentRuntime;
  readonly history?: Pick<StudentHistoryServer, "readRun"> | undefined;
  readonly ids: IdSource;
  readonly localSession: LocalSession;
  /** The tutor's local memory was damaged and set aside at startup. */
  readonly tutorMemoryLost?: boolean | undefined;
}

/** Everything the teacher server recorded of the run, up to what it had when it was opened. */
async function downloadRun(
  readRun: StudentHistoryServer["readRun"],
  ids: IdSource,
  token: SessionToken,
  opened: OpenRunResponse,
): Promise<readonly CanonicalRunEvent[]> {
  const events: CanonicalRunEvent[] = [];
  let afterSequence: number | null = 0;
  while (afterSequence !== null) {
    const page = await readRun(token, {
      kind: "run-history-query",
      protocolVersion: CURRENT_PROTOCOL_VERSION,
      requestId: ids.request(),
      runId: opened.lease.runId,
      afterSequence,
      throughSequence: opened.highestDurableSequence,
      limit: PAGE_EVENTS,
    });
    events.push(...page.events);
    afterSequence = page.nextSequence;
  }
  return events;
}

/** With what this computer has not delivered yet, or does not know that it was. */
function withUndelivered(
  events: readonly CanonicalRunEvent[],
  run: StoredRun,
): readonly CanonicalRunEvent[] {
  const all = [...events, ...run.outbox.map((event) => event.value)];
  return [...new Map(all.map((event) => [event.sequence, event])).values()];
}

/**
 * Goes on with an opened run. The teacher server holds the whole session, so when this computer
 * has nothing of it, or the student worked on it elsewhere since, the local copy is replaced by
 * what the server recorded. The student sees the conversation so far in every case.
 */
export async function resumeRecordedRun(
  options: SessionRecordOptions,
  token: SessionToken,
  run: StoredRun,
  opened: OpenRunResponse,
): Promise<readonly TranscriptTurn[]> {
  const { agent, ids, localSession } = options;
  const readRun = options.history?.readRun.bind(options.history);
  // A run that has just begun has no conversation to bring back.
  if (readRun === undefined || opened.highestDurableSequence <= 1) {
    await localSession.activate(opened);
    return [];
  }
  let events: readonly CanonicalRunEvent[];
  try {
    events = await downloadRun(readRun, ids, token, opened);
  } catch (error) {
    if (isOutsideServerRange(run, opened)) throw error;
    // The copy on this computer is enough to go on; only the earlier conversation is not shown.
    await localSession.activate(opened);
    return [];
  }
  const { runId } = opened.lease;
  const diverged = divergesFromServer(run, opened, events);
  const turns = sessionTranscript(diverged ? events : withUndelivered(events, run));
  if (diverged) {
    // First the tutor forgets: if this stops halfway, the next start finds the same difference.
    await agent.discardRun?.(runId);
    await localSession.activate(opened, { unanswered: unansweredTurn(turns) });
  } else {
    await localSession.activate(opened);
    if (options.tutorMemoryLost === true) await localSession.forgetUnfinishedAnswers();
  }
  agent.restoreRun?.(runId, tutorMemory(turns, startupInstructions(opened)));
  return turns;
}

function startupInstructions(opened: OpenRunResponse): string | undefined {
  // Free sessions have no startup.
  const { startup }: { readonly startup?: { readonly content: string } | undefined } =
    opened.snapshot;
  return startup?.content;
}
