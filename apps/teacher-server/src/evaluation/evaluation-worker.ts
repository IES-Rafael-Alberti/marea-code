import type { EvaluationDraft, EvaluationFailure } from "@marea/protocol";

import type { Clock, IdGenerator } from "../identity/contracts.js";
import type { EvaluationClaim, EvaluationRepository } from "./contracts.js";
import { EvaluationConnectionError, EvaluationGenerationError } from "./generation-error.js";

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

  /**
   * Claims and evaluates one queued evaluation. Every claim is one atomic repository statement,
   * so two slots never receive the same evaluation. There is no time limit.
   *
   * Stopping the server or failing to reach the provider is not an evaluation failure: the
   * evaluation returns to its place in the queue. A connection that breaks after the request was
   * sent may have been charged, so that repeats only once.
   *
   * Answers whether another evaluation may start at once. Without one to claim, or without a
   * connection, the slot waits for the next tick instead of working through the whole queue.
   */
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
    const result = await this.outcome(claim, stopped);
    // Evaluation ids are unique, so a stale entry would only be memory, never consulted again.
    // Stryker disable next-line CallExpression: releasing memory is not observable.
    this.running.delete(claim.evaluationId);
    // The teacher's cancellation is already recorded and frees the slot for the next evaluation.
    if (cancellation.signal.aborted) return true;
    const { repository, clock } = this.options;
    if (result === "stopped" || result === "unreachable") {
      repository.requeue(claim, "waiting", clock.now());
      return false;
    }
    if (result === "connection-lost") {
      if (claim.resumed) repository.finish(claim, "inference-failed", clock.now());
      else repository.requeue(claim, "cut", clock.now());
      return false;
    }
    repository.finish(claim, result, clock.now());
    return true;
  }

  private async outcome(
    claim: EvaluationClaim,
    stopped: AbortSignal,
  ): Promise<EvaluationDraft | EvaluationFailure | Unfinished> {
    try {
      return await Promise.race([
        this.options.generator.generate(claim, stopped),
        abortion(stopped),
      ]);
    } catch (error) {
      if (stopped.aborted) return "stopped";
      if (error instanceof EvaluationConnectionError)
        return error.connection === "none" ? "unreachable" : "connection-lost";
      return error instanceof EvaluationGenerationError ? error.code : "inference-failed";
    }
  }
}

/** Why a claimed evaluation ended without an outcome of its own. */
type Unfinished = "stopped" | "unreachable" | "connection-lost";

/** Settles as soon as the signal aborts, without waiting for a provider that ignores it. The
 * signal is private to one claim, so its listener is released with it. */
function abortion(signal: AbortSignal): Promise<Unfinished> {
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => {
      resolve("stopped");
    });
  });
}
