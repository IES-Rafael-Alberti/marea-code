import { RequiredSkillsError } from "./required-skill-context.js";
import {
  AgentAdapterError,
  ModelStreamError,
  normalizeDiagnosticCause,
} from "@marea/deepagents-adapter";

import {
  NoActiveRunError,
  StoredTurnFailure,
  TurnAttemptFailed,
  type TurnFailureInfo,
  type TurnFailureKind,
} from "./contracts.js";
import { StudentHttpError } from "./http-client.boundary.js";
import { sanitizeContextField } from "./session-context.js";
import { diagnosticCodeFor } from "./startup-failure.boundary.js";

/**
 * Classifies typed failures without parsing prose. The server's retry flag
 * remains authoritative even when output has been saved. Transport errors
 * are classified at the HTTP boundary; unexpected failures are not retried.
 * Cancellation is presented separately by the executor.
 */

const MAX_DETAIL_LENGTH = 1_024;
const DETERMINISTIC_REFUSAL_CODES: ReadonlySet<string> = new Set([
  "invalid-replay-prefix",
  "approval-not-pending",
  "approval-review-mismatch",
  "approval-message-mismatch",
]);

/** Gateway codes for a request the model or its provider refused, not an interrupted answer. */
const REQUEST_FAILURE_CODES: ReadonlySet<string> = new Set([
  "authentication-failed",
  "usage-invalid",
  "invalid-response",
  "empty-response",
  "context-exceeded",
  "materials-exceed-context",
  "context-unavailable",
  "credit-exhausted",
  "request-rejected",
  "model-unavailable",
]);

/**
 * Wraps a failed stream read with its persisted prefix. The classifier
 * reads the prefix length and the cause; prose is never parsed.
 */
export function attemptFailure(prefix: string, error: unknown): TurnAttemptFailed {
  return new TurnAttemptFailed(
    prefix,
    error instanceof Error ? error : new Error("The agent stream threw an unexpected value."),
  );
}

type RecognizedFailure = ModelStreamError | StudentHttpError | NoActiveRunError;

function isRecognized(error: Error): error is RecognizedFailure {
  return (
    error instanceof ModelStreamError ||
    error instanceof StudentHttpError ||
    error instanceof NoActiveRunError
  );
}

/**
 * The deepest recognized failure on the cause chain, or null. Post-order,
 * so the root cause wins over its wrappers; cycle-safe through `seen`.
 */
function deepestRecognized(
  error: unknown,
  seen: Set<unknown> = new Set<unknown>(),
): RecognizedFailure | null {
  if (!(error instanceof Error) || seen.has(error)) return null;
  seen.add(error);
  const inner = deepestRecognized(error.cause, seen);
  if (inner !== null) return inner;
  return isRecognized(error) ? error : null;
}

function exceptionDetail(error: Error): string {
  return sanitizeContextField(`${error.name}: ${error.message}`, MAX_DETAIL_LENGTH);
}

function classifyRecognized(recognized: RecognizedFailure, prefix: string): TurnFailureInfo {
  const hasPrefix = prefix !== "";
  if (recognized instanceof ModelStreamError) {
    // Persisted output never overrides an explicit server refusal.
    return {
      code: recognized.streamCode,
      detail: sanitizeContextField(recognized.streamMessage, MAX_DETAIL_LENGTH),
      hasPrefix,
      kind:
        recognized.streamCode === "deadline-exceeded" ||
        recognized.streamCode === "budget-exhausted" ||
        recognized.streamCode === "concurrency-limited"
          ? recognized.streamCode
          : REQUEST_FAILURE_CODES.has(recognized.streamCode)
            ? "request-failed"
            : "provider-interrupted",
      recoverable: true,
      // A response the model sent in a shape Marea could not read may be fine on the next try.
      retryable:
        recognized.streamRetryable ||
        recognized.streamCode === "invalid-response" ||
        recognized.streamCode === "empty-response",
    };
  }
  // A run the server refuses (closed by the teacher or its leases revoked) cannot be retried
  // from this process; it is the same unavailable session as having no active run.
  if (
    recognized instanceof StudentHttpError &&
    (recognized.code !== "run.unavailable" || recognized.classConfigurationRequired)
  ) {
    return {
      detail: "",
      hasPrefix,
      kind: hasPrefix ? "provider-interrupted" : "request-failed",
      recoverable: true,
      retryable: recognized.retryable,
    };
  }
  return {
    detail: "",
    hasPrefix,
    kind: unavailableKind(recognized),
    recoverable: false,
    retryable: false,
  };
}

/** Says why the server refused the run when it told us; older servers never do. */
function unavailableKind(recognized: RecognizedFailure): TurnFailureKind {
  if (recognized instanceof StudentHttpError && recognized.continuedElsewhere)
    return "session-continued-elsewhere";
  const reason = recognized instanceof StudentHttpError ? recognized.runClosedReason : undefined;
  if (reason === "session-expired") return "session-expired";
  return reason === undefined ? "session-unavailable" : "session-ended-by-teacher";
}

function classifyTopLevel(error: unknown, prefix: string): TurnFailureInfo {
  const hasPrefix = prefix !== "";
  if (error instanceof AgentAdapterError) {
    if (DETERMINISTIC_REFUSAL_CODES.has(error.code)) {
      return {
        detail: "",
        hasPrefix,
        kind: "request-failed",
        recoverable: true,
        retryable: false,
      };
    }
    if (error.code === "upstream-execution-failed") {
      const diagnostic = normalizeDiagnosticCause(error.cause);
      return {
        detail: sanitizeContextField(
          `${diagnostic.name}: ${diagnostic.message}`,
          MAX_DETAIL_LENGTH,
        ),
        hasPrefix,
        kind: "unexpected",
        recoverable: true,
        retryable: false,
      };
    }
    return {
      // An approval Marea cannot prepare gets its own advice for the student.
      ...(error.code === "upstream-contract-changed" ? { code: error.code } : {}),
      detail: exceptionDetail(error),
      hasPrefix,
      kind: "unexpected",
      recoverable: true,
      retryable: false,
    };
  }
  if (error instanceof Error) {
    return {
      detail: exceptionDetail(error),
      hasPrefix,
      kind: "unexpected",
      recoverable: true,
      retryable: false,
    };
  }
  return {
    detail: typeof error === "string" ? sanitizeContextField(error, MAX_DETAIL_LENGTH) : "",
    hasPrefix,
    kind: "unexpected",
    recoverable: true,
    retryable: false,
  };
}

function withDiagnosticCode(error: unknown, failure: TurnFailureInfo): TurnFailureInfo {
  const diagnosticCode = diagnosticCodeFor(error);
  if (diagnosticCode === null) return failure;
  return {
    ...failure,
    code: failure.code ?? diagnosticCode,
    detail: failure.detail.length === 0 ? diagnosticCode : `${failure.detail}\n${diagnosticCode}`,
  };
}

function classifyAttempt(error: unknown, prefix: string): TurnFailureInfo {
  if (error instanceof RequiredSkillsError) {
    return withDiagnosticCode(error, {
      detail: error.message,
      hasPrefix: prefix !== "",
      kind: "request-failed",
      recoverable: true,
      retryable: true,
    });
  }
  const recognized = deepestRecognized(error);
  return withDiagnosticCode(
    error,
    recognized !== null ? classifyRecognized(recognized, prefix) : classifyTopLevel(error, prefix),
  );
}

export function classifyTurnFailure(error: unknown): TurnFailureInfo {
  if (error instanceof StoredTurnFailure) return error.failure;
  if (error instanceof TurnAttemptFailed) {
    return classifyAttempt(error.cause, error.prefix);
  }
  return classifyAttempt(error, "");
}
