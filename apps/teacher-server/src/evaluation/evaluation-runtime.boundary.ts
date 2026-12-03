import { EVALUATION_CONCURRENCY, type EvaluationWorker } from "./evaluation-worker.js";

export interface EvaluationRuntimeOptions {
  readonly worker: Pick<EvaluationWorker, "discoverClosedRuns" | "runNext">;
  /** Runs first in every tick, so runs it closes are discovered by the same tick. */
  readonly beforeTick?: () => void;
  readonly intervalMs: number;
  /** Report only a safe operational status, never frozen evidence or provider errors. */
  readonly onError: () => void;
}

/** One scheduler per host. Stop and await it before closing the database.
 * Every tick runs housekeeping and discovery, then fills each free evaluation slot. A slot
 * goes on with the next evaluation as soon as one ends, until the worker has no more to start.
 * Slots are independent and have no time limit: a generation that never ends only occupies its own slot,
 * and never delays housekeeping, discovery or the other slots.
 * Recovery of abandoned claims belongs to exclusive server bootstrap, not each worker start.
 */
export class EvaluationRuntime {
  private controller: AbortController | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly slots = new Set<Promise<void>>();

  public constructor(private readonly options: EvaluationRuntimeOptions) {
    if (
      !Number.isSafeInteger(options.intervalMs) ||
      options.intervalMs < 1 ||
      options.intervalMs > 2_147_483_647
    )
      throw new TypeError(
        "The evaluation worker interval must be an integer from 1 to 2147483647.",
      );
  }

  public start(): void {
    if (this.controller !== undefined) return;
    this.controller = new AbortController();
    this.schedule(this.controller);
  }

  public async stop(): Promise<void> {
    const controller = this.controller;
    if (controller === undefined) return;
    controller.abort();
    clearTimeout(this.timer);
    await Promise.all(this.slots);
    this.controller = undefined;
  }

  private schedule(controller: AbortController): void {
    this.timer = setTimeout(() => {
      // Stopping clears this timer, so a tick never runs after its controller aborted.
      this.tick(controller.signal);
      this.schedule(controller);
    }, this.options.intervalMs);
  }

  private tick(signal: AbortSignal): void {
    // A failed housekeeping or discovery step never prevents queued evaluations from progressing.
    this.guard(() => this.options.beforeTick?.());
    this.guard(() => this.options.worker.discoverClosedRuns());
    while (this.slots.size < EVALUATION_CONCURRENCY) {
      const slot: Promise<void> = this.work(signal)
        .catch(() => {
          this.options.onError();
        })
        .finally(() => this.slots.delete(slot));
      this.slots.add(slot);
    }
  }

  private async work(signal: AbortSignal): Promise<void> {
    let more = true;
    while (more) more = await this.options.worker.runNext(signal);
  }

  private guard(step: () => unknown): void {
    try {
      step();
    } catch {
      this.options.onError();
    }
  }
}
