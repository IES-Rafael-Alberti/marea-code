import type { ModelAnswer } from "@marea/protocol";

import type { ProviderCallLedger } from "./provider-call.js";
import type { AdmissionDenial, TokenUsage, UsagePolicy, UsageTotals } from "./usage-policy.js";

export interface UsageAccount {
  readonly runId: string;
  readonly purpose: "tutoring" | "evaluation";
}

export interface ReserveUsageInput extends UsageAccount {
  readonly reservationId: string;
  readonly requestId: string;
  readonly attempt: number;
  readonly now: string;
}

export type UsageReservation =
  | { readonly admitted: true; readonly reservationId: string; readonly policy: UsagePolicy }
  | { readonly admitted: false; readonly reason: AdmissionDenial | "unconfigured" | "breached" };

export type UsageSettlement = "settled" | "unknown" | "breached";

export interface UsageLedger extends ProviderCallLedger {
  configure(account: UsageAccount, policy: UsagePolicy, now: string): void;
  reserve(input: ReserveUsageInput): UsageReservation;
  settle(reservationId: string, usage: TokenUsage | null, now: string): UsageSettlement;
  /** Highest attempt number already recorded for a request; zero when it was never sent. */
  lastAttempt(account: UsageAccount, requestId: string): number;
  /** Forgets an attempt that never reached the provider, so waiting for a connection is free. */
  discardUnsent(reservationId: string): void;
  /** Keeps who answered a call; informative, so it changes neither its state nor its charge. */
  recordAnswer(reservationId: string, answer: ModelAnswer): void;
  consumeToolCall(reservationId: string, callId: string): boolean;
  recoverUnfinished(now: string): void;
  totals(account: UsageAccount): UsageTotals;
}
