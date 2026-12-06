import {
  InferenceProviderError,
  type InferenceConnectionFailure,
  type InferenceProviderReference,
  type InferenceToolCallRepairCause,
} from "@marea/plugin-api";

/** Safe local gateway failures; these are not provider plugin failures. */
export class InferenceFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable = false,
    readonly connection?: InferenceConnectionFailure,
  ) {
    super(message);
    this.name = "InferenceFailure";
  }
}

export function inferenceFailure(error: unknown): InferenceFailure {
  if (error instanceof InferenceFailure) return error;
  if (error instanceof InferenceProviderError)
    return new InferenceFailure(error.code, error.message, error.retryable, error.connection);
  return new InferenceFailure("inference-failed", "The inference request failed.");
}

/** The provider's identifier of a failed call, when the provider named it before failing. */
export function failureReference(error: unknown): InferenceProviderReference | undefined {
  return error instanceof InferenceProviderError ? error.reference : undefined;
}

export interface InferenceDiagnostic {
  readonly runId: string;
  readonly requestId: string;
  readonly attempt: number;
  readonly startedAt: string;
  readonly endedAt: string;
  readonly durationMs: number;
  readonly limitMs: number | null;
  readonly code: string;
  readonly emitted: boolean;
  readonly settlement: "settled" | "unknown" | "breached" | "not-admitted";
  readonly retryable: boolean;
  readonly retryBlockedBy: string | null;
  /** Malformed tool calls the provider adapter repaired in this attempt: names and causes only. */
  readonly toolCallRepairs?: readonly ToolCallRepairDiagnostic[];
}
export interface ToolCallRepairDiagnostic {
  readonly tool: string;
  readonly causes: readonly InferenceToolCallRepairCause[];
}
export type InferenceDiagnosticSink = (event: InferenceDiagnostic) => void;

export function reportInference(
  sink: InferenceDiagnosticSink | undefined,
  event: InferenceDiagnostic,
): void {
  try {
    sink?.(Object.freeze(event));
  } catch {
    // Diagnostics must not change request or accounting outcomes.
  }
}
