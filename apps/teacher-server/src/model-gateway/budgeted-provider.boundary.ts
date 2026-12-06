import {
  InferenceProviderError,
  type InferenceCancellation,
  type InferenceProvider,
  type InferenceProviderEvent,
  type InferenceProviderReference,
  type InferenceProviderRequest,
} from "@marea/plugin-api";
import * as z from "zod";

import {
  failureReference,
  inferenceFailure,
  InferenceFailure,
  reportInference,
  type InferenceDiagnosticSink,
  type InferenceDiagnostic,
  type ToolCallRepairDiagnostic,
} from "./inference-failure.boundary.js";
import { AnswerRecord } from "./answer-record.js";
import { ProviderCallRecord } from "./provider-call.js";
import type { ModelGatewayClock } from "./contracts.js";
import { streamWithinDeadline } from "./inference-deadline.boundary.js";
import type {
  UsageAccount,
  UsageLedger,
  UsageReservation,
  UsageSettlement,
} from "./usage-ledger.js";
import {
  admissionDenial,
  TokenUsageSchema,
  type TokenUsage,
  type UsagePolicy,
} from "./usage-policy.js";

export interface BudgetedProviderOptions {
  readonly diagnostic?: InferenceDiagnosticSink | undefined;
  readonly account: UsageAccount;
  readonly ledger: UsageLedger;
  readonly provider: InferenceProvider;
  /** The provider plugin the calls go to, recorded with each attempt. */
  readonly providerId: string;
  readonly clock: ModelGatewayClock;
  readonly createReservationId: () => string;
  readonly requestId: string;
  /** Attempts already recorded for this request, when it resumes in a new process. */
  readonly previousAttempts?: number;
  /** Operator-declared full input ceiling of this captured upstream model route. */
  readonly providerInputTokenCeiling: number;
}

function limitFailure(): InferenceFailure {
  return new InferenceFailure("budget-exhausted", "The session has insufficient inference budget.");
}

function invalidUsage(): InferenceFailure {
  return new InferenceFailure("usage-invalid", "The provider did not report valid final usage.");
}

function nextUsage(
  previous: TokenUsage | null,
  event: Extract<InferenceProviderEvent, { type: "usage" }>,
): TokenUsage {
  const parsed = TokenUsageSchema.safeParse({
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
  });
  if (!parsed.success) throw invalidUsage();
  if (
    previous !== null &&
    (parsed.data.inputTokens < previous.inputTokens ||
      parsed.data.outputTokens < previous.outputTokens)
  )
    throw invalidUsage();
  return parsed.data;
}

function requestDuration(policy: UsagePolicy): number | null {
  return policy.unlimited === true ? null : policy.maxRequestDurationMs;
}

/**
 * A failed attempt is settled with the usage the provider already reported, so a response that
 * fails after it was charged is still accounted for; usage the provider itself got wrong stays
 * uncertain. Without usage, only an admission rejection is known to have cost nothing.
 */
function failureUsage(code: string, emitted: boolean, usage: TokenUsage | null): TokenUsage | null {
  if (usage !== null) return code === "usage-invalid" ? null : usage;
  const rejected = !emitted && (code === "context-exceeded" || code === "context-unavailable");
  return rejected ? { inputTokens: 0, outputTokens: 0 } : null;
}

/** A limited budget decides the output room itself, so the request's own preference is dropped. */
function limitedRequest(
  request: InferenceProviderRequest,
  maxOutputTokens: number,
): InferenceProviderRequest {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- omitted on purpose
  const { preferModelMaxOutput: _dropped, ...rest } = request;
  return { ...rest, maxOutputTokens };
}

export class BudgetedInferenceProvider implements InferenceProvider {
  private attempt: number;

  public constructor(private readonly options: BudgetedProviderOptions) {
    z.number().int().positive().parse(options.providerInputTokenCeiling);
    this.attempt = options.previousAttempts ?? 0;
  }

  public async *stream(
    request: InferenceProviderRequest,
    cancellation: InferenceCancellation,
  ): AsyncIterable<InferenceProviderEvent> {
    if (request.requestId !== this.options.requestId) throw limitFailure();
    if (cancellation.aborted)
      throw new InferenceProviderError({
        code: "aborted",
        message: "The inference request was cancelled.",
        retryable: false,
      });
    this.attempt += 1;
    const startedAt = this.options.clock.now();
    const reservation = this.options.ledger.reserve({
      ...this.options.account,
      reservationId: this.options.createReservationId(),
      requestId: request.requestId,
      attempt: this.attempt,
      now: startedAt,
    });
    if (!reservation.admitted) this.rejectAdmission(reservation, startedAt);
    // Every path that reports has durably settled; a failed settlement exits before reporting.
    let outcome!: UsageSettlement;
    let code = "completed";
    let emitted = false;
    let retryable = false;
    let retryBlockedBy: string | null = null;
    // This local flag is only read through negation; an absent property is also falsy.
    // Stryker disable next-line ObjectLiteral
    const settlement = { done: false };
    const settle = (usage: TokenUsage | null) => {
      outcome = this.options.ledger.settle(
        reservation.reservationId,
        usage,
        this.options.clock.now(),
      );
      settlement.done = true;
    };
    let usage: TokenUsage | null = null;
    const answer = new AnswerRecord();
    const repairs: ToolCallRepairDiagnostic[] = [];
    const call = new ProviderCallRecord(this.options.ledger, reservation.reservationId, {
      providerId: this.options.providerId,
      model: request.upstreamModel,
    });
    // How the attempt ended, for its provider call; a consumer that stops early cancelled it.
    let ended: {
      readonly message: string;
      readonly reference: InferenceProviderReference | undefined;
    } = { message: "The inference request was cancelled.", reference: undefined };
    try {
      if (
        reservation.policy.unlimited !== true &&
        this.options.providerInputTokenCeiling > reservation.policy.maxInputTokens
      ) {
        settle({ inputTokens: 0, outputTokens: 0 });
        throw limitFailure();
      }
      for await (const event of call.recorded(
        streamWithinDeadline(
          this.options.provider,
          {
            ...(reservation.policy.unlimited === true
              ? request
              : limitedRequest(request, reservation.policy.maxOutputTokens)),
            onOrigin: answer.from,
            onDispatch: call.dispatched,
          },
          cancellation,
          requestDuration(reservation.policy),
        ),
      )) {
        if (event.type === "usage") {
          usage = this.observeUsage(usage, event, reservation.policy, settle);
        }
        this.checkTool(event, reservation.reservationId, repairs);
        if (event.type === "completed") {
          answer.finishReason = event.finishReason;
          settle(this.finalUsage(usage));
          yield event;
          return;
        }
        if (event.type !== "usage") emitted = true;
        yield event;
      }
      throw invalidUsage();
    } catch (error) {
      const failure = inferenceFailure(error);
      ended = { message: failure.message, reference: failureReference(error) };
      if (!settlement.done) {
        settle(failureUsage(failure.code, emitted, usage));
      }
      code = failure.code;
      retryBlockedBy = admissionDenial(
        reservation.policy,
        this.options.ledger.totals(this.options.account),
      );
      retryable = failure.retryable && retryBlockedBy === null;
      if (failure.retryable && !retryable)
        throw new InferenceFailure(failure.code, failure.message, false, failure.connection);
      throw error;
    } finally {
      if (!settlement.done) {
        settle(null);
        code = "aborted";
      }
      answer.save(this.options.ledger, reservation.reservationId);
      call.finish(code, ended.message, ended.reference);
      this.report(
        startedAt,
        requestDuration(reservation.policy),
        code,
        emitted,
        outcome,
        retryable,
        retryBlockedBy,
        repairs,
      );
    }
  }
  private rejectAdmission(
    reservation: Extract<UsageReservation, { admitted: false }>,
    startedAt: string,
  ): never {
    const concurrency = reservation.reason === "concurrency";
    const failure = concurrency
      ? new InferenceFailure(
          "concurrency-limited",
          "Another inference request is in progress.",
          true,
        )
      : limitFailure();
    this.report(
      startedAt,
      null,
      failure.code,
      false,
      "not-admitted",
      failure.retryable,
      reservation.reason,
    );
    throw failure;
  }

  private checkTool(
    event: InferenceProviderEvent,
    reservationId: string,
    repairs: ToolCallRepairDiagnostic[],
  ): void {
    if (event.type !== "tool-call") return;
    if (!this.options.ledger.consumeToolCall(reservationId, event.callId)) throw limitFailure();
    if (event.repair !== undefined) repairs.push({ tool: event.name, causes: event.repair.causes });
  }

  private finalUsage(usage: TokenUsage | null): TokenUsage {
    if (usage === null) throw invalidUsage();
    return usage;
  }

  private observeUsage(
    previous: TokenUsage | null,
    event: Extract<InferenceProviderEvent, { type: "usage" }>,
    policy: UsagePolicy,
    settle: (usage: TokenUsage) => void,
  ): TokenUsage {
    const usage = nextUsage(previous, event);
    if (
      policy.unlimited !== true &&
      (usage.inputTokens > policy.maxInputTokens || usage.outputTokens > policy.maxOutputTokens)
    ) {
      settle(usage);
      throw limitFailure();
    }
    return usage;
  }

  private report(
    startedAt: string,
    limitMs: number | null,
    code: string,
    emitted: boolean,
    settlement: InferenceDiagnostic["settlement"],
    retryable: boolean,
    retryBlockedBy: string | null,
    repairs: readonly ToolCallRepairDiagnostic[] = [],
  ): void {
    const endedAt = this.options.clock.now();
    reportInference(this.options.diagnostic, {
      ...(repairs.length === 0 ? {} : { toolCallRepairs: Object.freeze([...repairs]) }),
      runId: this.options.account.runId,
      requestId: this.options.requestId,
      attempt: this.attempt,
      startedAt,
      endedAt,
      durationMs: Date.parse(endedAt) - Date.parse(startedAt),
      limitMs,
      code,
      emitted,
      settlement,
      retryable,
      retryBlockedBy,
    });
  }
}
