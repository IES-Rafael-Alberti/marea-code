import type { BaseMessage } from "@langchain/core/messages";

import { isContextExceeded, REQUEST_RESERVE_TOKENS } from "./compaction-budget.boundary.js";
import type { SummaryAllowance } from "./compaction-summary.boundary.js";

/** Context refusals one model call learns from before it gives up. */
const MAX_REFUSALS = 6;
/** Summary calls, refused ones included, one model call may spend on recovering its context. */
const MAX_SUMMARY_CALLS = 8;
/** Each refusal shrinks the assumed window to at most this share of the previous one. */
const REFUSAL_SHRINK = 0.75;
/**
 * A refused request bounds the real window, but the estimate leaves out tool definitions: the
 * learned window keeps room for a small summary request so recovery can still try one.
 */
const MIN_LEARNED_WINDOW = REQUEST_RESERVE_TOKENS + 4096;

/**
 * What one model call learned from context refusals: an upper bound on the real window, how many
 * refusals and summary calls it has spent, and the last refused request.
 */
export class Recovery {
  refusals = 0;
  private summaryCalls = MAX_SUMMARY_CALLS;
  private last: { readonly sent: string; readonly error: Error } | undefined;

  constructor(public window: number) {}

  /** A refusal of a request estimated at `estimate` tokens; any other failure stays final. */
  refused(error: unknown, messages: readonly BaseMessage[], estimate: number): void {
    if (!isContextExceeded(error)) throw error;
    this.learn(error, estimate);
    this.last = { sent: signature(messages), error };
  }

  allowance(tokens: number): SummaryAllowance {
    return { tokens, calls: this.summaryCalls, lastRequestTokens: 0 };
  }

  /**
   * A refused summary teaches like any refusal, and the summary is tried again. One that could
   * not be sent at all is skipped: the request is still shortened without it.
   */
  summaryRefused(error: unknown, allowance: SummaryAllowance): boolean {
    if (!isContextExceeded(error)) throw error;
    const sent = allowance.calls < this.summaryCalls;
    this.summaryCalls = allowance.calls;
    if (sent) this.learn(error, allowance.lastRequestTokens + REQUEST_RESERVE_TOKENS);
    return sent;
  }

  /** Resending a refused request unchanged cannot succeed. */
  assertChanged(messages: readonly BaseMessage[]): void {
    if (this.last?.sent === signature(messages)) throw this.last.error;
  }

  private learn(error: Error, estimate: number): void {
    if (this.refusals === MAX_REFUSALS) throw error;
    this.refusals += 1;
    this.window = Math.min(
      Math.floor(this.window * REFUSAL_SHRINK),
      Math.max(estimate - 1, MIN_LEARNED_WINDOW),
    );
  }
}

/** What a request sends, to recognize one that would be resent unchanged. */
function signature(messages: readonly BaseMessage[]): string {
  return JSON.stringify(messages.map((message) => message.text));
}
