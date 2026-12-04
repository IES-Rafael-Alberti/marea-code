import {
  ClassSessionsResponseSchema,
  type ClassSessionItem,
  type ClassSessionsQuery,
  type ClassSessionsResponse,
  type CanonicalRunEvent,
  CURRENT_PROTOCOL_VERSION,
  RunHistoryResponseSchema,
  SessionHistoryResponseSchema,
  type RunHistoryQuery,
  type RunHistoryResponse,
  type SessionHistoryQuery,
  type SessionHistoryResponse,
} from "@marea/protocol";

import type { AuthenticatedIdentity } from "../identity/contracts.js";

export type RunHistoryPage = Omit<RunHistoryResponse, "kind" | "protocolVersion" | "requestId">;
export type ClassSessionsPage = Pick<ClassSessionsResponse, "runs" | "nextBeforeRunId">;
export interface SessionHistoryPage {
  readonly runs: readonly Omit<ClassSessionItem, "review">[];
  readonly nextBeforeRunId: ClassSessionsPage["nextBeforeRunId"];
}

export interface HistoryRepository {
  readRun(identity: AuthenticatedIdentity, query: RunHistoryQuery): RunHistoryPage;
  /** The tool calls of a run that did not read a teaching skill. */
  callsWithoutSkills(runId: string): ReadonlySet<string>;
  listSessions(identity: AuthenticatedIdentity, query: SessionHistoryQuery): SessionHistoryPage;
  listClassSessions(identity: AuthenticatedIdentity, query: ClassSessionsQuery): ClassSessionsPage;
}

/**
 * A student gets their own session back, so that they can go on with it at another computer. What
 * the tutor read from a teaching skill and the technical diagnostics stay with the teacher.
 */
function studentHistoryEvent(
  event: CanonicalRunEvent,
  ownCalls: ReadonlySet<string>,
): CanonicalRunEvent {
  const isPrivate =
    // The final answer holds the same text, and there are many of these.
    event.eventType === "assistant-progress" ||
    event.eventType === "model-diagnostic" ||
    event.eventType === "turn-diagnostic" ||
    ((event.eventType === "tool-started" || event.eventType === "tool-finished") &&
      !ownCalls.has(event.callId));
  if (!isPrivate) return event;
  return {
    eventId: event.eventId,
    sequence: event.sequence,
    occurredAt: event.occurredAt,
    eventType: "internal-activity",
  };
}

export class HistoryService {
  readonly #repository: HistoryRepository;

  public constructor(repository: HistoryRepository) {
    this.#repository = repository;
  }

  public readRun(identity: AuthenticatedIdentity, query: RunHistoryQuery): RunHistoryResponse {
    const page = this.#repository.readRun(identity, query);
    return RunHistoryResponseSchema.parse({
      ...page,
      events: identity.role === "student" ? this.studentEvents(page) : page.events,
      kind: "run-history-response",
      protocolVersion: CURRENT_PROTOCOL_VERSION,
      requestId: query.requestId,
    });
  }

  private studentEvents(page: RunHistoryPage): readonly CanonicalRunEvent[] {
    const ownCalls = this.#repository.callsWithoutSkills(page.runId);
    return page.events.map((event) => studentHistoryEvent(event, ownCalls));
  }

  public listSessions(
    identity: AuthenticatedIdentity,
    query: SessionHistoryQuery,
  ): SessionHistoryResponse {
    const page = this.#repository.listSessions(identity, query);
    return SessionHistoryResponseSchema.parse({
      ...page,
      runs: page.runs.map((run) => ({
        runId: run.runId,
        studentDisplayName: run.studentDisplayName,
        classDisplayName: run.classDisplayName,
        projectDisplayName: run.projectDisplayName,
        state: run.state,
        openedAt: run.openedAt,
        closedAt: run.closedAt,
      })),
      kind: "session-history-response",
      protocolVersion: CURRENT_PROTOCOL_VERSION,
      requestId: query.requestId,
    });
  }
  public listClassSessions(
    identity: AuthenticatedIdentity,
    query: ClassSessionsQuery,
  ): ClassSessionsResponse {
    return ClassSessionsResponseSchema.parse({
      ...this.#repository.listClassSessions(identity, query),
      kind: "class-sessions-response",
      protocolVersion: CURRENT_PROTOCOL_VERSION,
      requestId: query.requestId,
    });
  }
}
