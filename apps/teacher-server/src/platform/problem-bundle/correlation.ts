import type { ProviderAttempt } from "../persistence/sqlite-provider-attempts.js";
import type { DatabaseEvidence } from "./database.boundary.js";
import type { BundleDay } from "./day.js";

/** Where in the provider's own logs a call can be found. */
function attemptLink(attempt: ProviderAttempt) {
  return {
    ledger: attempt.ledger,
    runId: attempt.runId,
    requestId: attempt.requestId,
    attempt: attempt.attempt,
    startedAt: attempt.startedAt,
    state: attempt.state,
    outcome: attempt.call?.outcome ?? null,
    failure: attempt.call?.failure ?? null,
    providerReferences:
      attempt.call?.references.map(({ provider, id }) => `${provider}:${id}`) ?? [],
  };
}

/** Every failed provider call the bundle holds, of sessions and of class reports alike. */
export function failedAttempts(database: DatabaseEvidence | null): readonly ProviderAttempt[] {
  return database?.attempts?.filter((attempt) => attempt.call?.outcome === "failed") ?? [];
}

/**
 * Each incident with every identifier that leads to the provider's logs: the day's turn
 * diagnostics with the calls of their request, the day's student reports, and every failed call
 * the bundle holds, one `provider-failure` each, so their number is the README's failed count.
 */
export function correlation(day: BundleDay, database: DatabaseEvidence) {
  const failed = failedAttempts(database);
  const diagnostics = database.turnDiagnostics ?? [];
  return {
    day: day.day,
    zone: day.zone,
    from: day.from,
    to: day.to,
    incidents: [
      ...diagnostics.map((record) => ({
        kind: "turn-diagnostic",
        runId: record.runId,
        occurredAt: record.occurredAt,
        messageId: record.messageId,
        requestId: record.requestId,
        attempts: (
          database.attempts?.filter(
            (attempt) =>
              attempt.ledger === "sessions" &&
              attempt.runId === record.runId &&
              attempt.requestId === record.requestId,
          ) ?? []
        ).map(attemptLink),
      })),
      ...(database.reports ?? []).map((report) => ({
        kind: "student-report",
        reportId: report.reportId,
        receivedAt: report.receivedAt,
        identified: report.identified,
        studentId: report.studentId,
        runId: report.runId,
        turnDiagnostics: diagnostics
          .filter((record) => record.runId === report.runId)
          .map((record) => ({ occurredAt: record.occurredAt, requestId: record.requestId })),
        failedAttempts: failed
          .filter((attempt) => attempt.ledger === "sessions" && attempt.runId === report.runId)
          .map(attemptLink),
      })),
      ...failed.map((attempt) => ({ kind: "provider-failure", ...attemptLink(attempt) })),
    ],
  };
}
