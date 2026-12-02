import type { EvaluationDraft, EvaluationFailure } from "@marea/protocol";

import type { Clock, IdGenerator } from "../identity/contracts.js";
import type { EvaluationClaim, EvaluationRepository } from "./contracts.js";
import { EvaluationGenerationError } from "./generation-error.js";

export interface EvaluationWorkerOptions {
  readonly repository: EvaluationRepository;
  readonly generator: {
    generate(claim: EvaluationClaim, signal: AbortSignal): Promise<EvaluationDraft>;
  };
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** Independent evaluation slots. Each evaluation keeps its own per-run budget. */
export const EVALUATION_CONCURRENCY = 4;

/** The host schedules bounded ticks; generation never runs in the session-close request. */
export class EvaluationWorker {
  private readonly running = new Map<string, AbortController>();

  public constructor(private readonly options: EvaluationWorkerOptions) {}

  public discoverClosedRuns(): number {
    let queued = 0;
    for (const runId of this.options.repository.automaticCandidates()) {
      const result = this.options.repository.queueAutomatic(
        runId,
        this.options.ids.createId("event"),
        this.options.clock.now(),
      );
      if (result !== null) queued += 1;
    }
    return queued;
  }

  /**
   * Stops waiting for a running evaluation that the teacher cancelled. Its slot is released at
   * once, even when the provider never honours the cancellation; the repository already recorded
   * the outcome, so the worker writes nothing more for it.
   */
  public cancel(evaluationId: string): void {
    this.running.get(evaluationId)?.abort();
  }

  /** Claims and evaluates one queued evaluation. Every claim is one atomic repository
   * statement, so two slots never receive the same evaluation. There is no time limit. */
  public async runNext(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) return false;
    const claim = this.options.repository.claim(
      this.options.ids.createId("event"),
      this.options.clock.now(),
    );
    if (claim === null) return false;
    const cancellation = new AbortController();
    this.running.set(claim.evaluationId, cancellation);
    const stopped = AbortSignal.any([signal, cancellation.signal]);
    let result: EvaluationDraft | EvaluationFailure;
    try {
      const settled = await Promise.race([
        this.options.generator.generate(claim, stopped),
        abortion(stopped),
      ]);
      result = stopped.aborted ? "interrupted" : settled;
    } catch (error) {
      result = stopped.aborted
        ? "interrupted"
        : error instanceof EvaluationGenerationError
          ? error.code
          : "inference-failed";
    }
    // Evaluation ids are unique, so a stale entry would only be memory, never consulted again.
    // Stryker disable next-line CallExpression: releasing memory is not observable.
    this.running.delete(claim.evaluationId);
    if (!cancellation.signal.aborted)
      this.options.repository.finish(claim, result, this.options.clock.now());
    return true;
  }
}

/** Settles as soon as the signal aborts, without waiting for a provider that ignores it. The
 * signal is private to one claim, so its listener is released with it. */
function abortion(signal: AbortSignal): Promise<EvaluationFailure> {
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => {
      // Stryker disable next-line StringLiteral: the caller records every aborted run as interrupted.
      resolve("interrupted");
    });
  });
}
