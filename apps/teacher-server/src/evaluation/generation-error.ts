import type { InferenceConnectionFailure } from "@marea/plugin-api";
import type { EvaluationFailure } from "@marea/protocol";

/** The connection with the provider failed; the evaluation itself is not to blame. */
export class EvaluationConnectionError extends Error {
  public constructor(public readonly connection: InferenceConnectionFailure) {
    super("The evaluation could not keep a connection with the provider.");
    this.name = "EvaluationConnectionError";
  }
}

export class EvaluationGenerationError extends Error {
  public constructor(public readonly code: EvaluationFailure) {
    super("The evaluation could not produce a reviewable draft.");
    this.name = "EvaluationGenerationError";
  }
}

/** Why a model answer was not a reviewable draft. Internal diagnostics only, never its content. */
export type InvalidDraftReason =
  "tool-call" | "oversized" | "truncated" | "unfinished" | "malformed" | "schema" | "criteria";

export interface EvaluationDraftDiagnostic {
  readonly runId: string;
  readonly evaluationId: string;
  readonly reason: InvalidDraftReason;
  readonly outputBytes: number;
}
