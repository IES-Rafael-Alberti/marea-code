import type {
  ApproveEvaluationRequest,
  CancelEvaluationRequest,
  EvaluationDraft,
  EvaluationFailure,
  GenerateEvaluationRequest,
  ManualLevel,
  TeacherEvaluation,
} from "@marea/protocol";

import type { AuthenticatedIdentity } from "../identity/contracts.js";
import type { EvaluationInput } from "./evaluation-input.js";

export interface EvaluationClaim {
  readonly evaluationId: string;
  readonly workerToken: string;
  readonly input: EvaluationInput;
  /** It already went back to the queue once after a cut, so the next cut is final. */
  readonly resumed: boolean;
}

export interface QueueEvaluationInput {
  readonly identity: AuthenticatedIdentity;
  readonly request: GenerateEvaluationRequest;
  readonly evaluationId: string;
  readonly now: string;
}

export interface ReviewEvaluationInput {
  readonly identity: AuthenticatedIdentity;
  readonly request: ApproveEvaluationRequest;
  readonly noticeId: string;
  readonly now: string;
}

export interface CancelEvaluationInput {
  readonly identity: AuthenticatedIdentity;
  readonly request: CancelEvaluationRequest;
  readonly now: string;
}

/** The student's learning progress, as far as reviewing an evaluation concerns it. */
export interface EvaluatedProgress {
  apply(input: EvaluationInput, draft: EvaluationDraft, actor: string, now: string): void;
  /** Levels the teacher set by hand since the session opened, which approving it will keep. */
  manualLevels(input: EvaluationInput): readonly ManualLevel[];
}

export interface EvaluationRepository {
  automaticCandidates(): readonly string[];
  queueAutomatic(runId: string, evaluationId: string, now: string): TeacherEvaluation | null;
  latest(identity: AuthenticatedIdentity, runId: string): TeacherEvaluation | null;
  queue(input: QueueEvaluationInput): TeacherEvaluation;
  approve(input: ReviewEvaluationInput): TeacherEvaluation;
  /** Records a queued or running evaluation as failed (interrupted) so it can be regenerated. */
  cancel(input: CancelEvaluationInput): TeacherEvaluation;
  claim(workerToken: string, now: string): EvaluationClaim | null;
  finish(claim: EvaluationClaim, result: EvaluationDraft | EvaluationFailure, now: string): void;
  /**
   * Returns a claimed evaluation to its place in the queue. A cut the server did not choose is
   * remembered, because an evaluation resumes after one of those only once.
   */
  requeue(claim: EvaluationClaim, cause: "waiting" | "cut", now: string): void;
  /** Evaluations that were running when the server ended abruptly resume once, then fail. */
  recoverInterrupted(now: string): void;
}
