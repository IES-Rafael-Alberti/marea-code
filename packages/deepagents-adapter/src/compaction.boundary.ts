import { type BaseMessage, HumanMessage } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";
import { createMiddleware } from "langchain";
import * as z from "zod";

import {
  assumedWindow,
  compactionBudget,
  isContextExceeded,
  REQUEST_RESERVE_TOKENS,
  type CompactionOptions,
} from "./compaction-budget.boundary.js";
import { summarize, type SummaryAllowance } from "./compaction-summary.boundary.js";
import { ModelStreamError } from "./contracts.js";

/**
 * The model gateway accepts at most 256 messages per request, the system prompt included.
 * Compaction also starts there, well before that wall, so one model step (an assistant message
 * plus at most 64 tool results) can never push a request over it. Size triggers it earlier.
 */
export const COMPACTION_TRIGGER_MESSAGES = 160;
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

const SUMMARY_PREFIX =
  "Summary of the earlier part of this session. Marea compacted older messages to stay within the model gateway limits; the most recent messages follow verbatim.\n\n";

const CompactionSchema = z.object({
  cutoffIndex: z.number().int().positive(),
  summary: z.string().min(1),
});
type Compaction = z.infer<typeof CompactionSchema>;

/**
 * Replaces DeepAgents' token-based summarization (same middleware name, same stack slot).
 * The durable message history is never rewritten: the summary and its cutoff live in a
 * separate state channel, so recovery and approvals keep reading the full transcript.
 *
 * A session compacts when it reaches the teacher's share of the model context window, the
 * message trigger or the transport bound, and the turn in progress's oversized tool results are
 * shortened in the request. Every request the server refuses for its context, summaries
 * included, lowers the assumed window below that request and is compacted again, within a fixed
 * number of refusals and summary calls, so no session stays blocked by its length.
 */
export function createCompactionMiddleware(options: CompactionOptions = {}) {
  return createMiddleware({
    name: "SummarizationMiddleware",
    stateSchema: z.object({ mareaCompaction: CompactionSchema.optional() }),
    wrapModelCall: async (request, handler) => {
      const system = request.systemMessage.text;
      let compaction = request.state.mareaCompaction;
      let effective = effectiveMessages(request.messages, compaction);
      const recovery = new Recovery(assumedWindow(options));
      const first = compactionBudget(options, system, effective.messages);
      // Only the reported (or default) window establishes it; a learned one is an estimate.
      if (first.materialsExceed) throw materialsExceedContext();
      if (!needsCompaction(first, effective)) {
        try {
          return await handler({ ...request, messages: effective.messages });
        } catch (error) {
          recovery.refused(error, effective.messages, first.estimate(effective.messages));
        }
      }
      for (;;) {
        const budget = compactionBudget(options, system, effective.messages, recovery.window);
        const start = budget.keep(effective.messages, recovery.refusals > 0);
        if (start > effective.lead) {
          const allowance = recovery.allowance(budget.summaryTokens);
          try {
            const summary = await summarize(
              request.model,
              effective.messages.slice(0, start),
              allowance,
            );
            compaction = { cutoffIndex: effective.offset + start, summary };
            effective = effectiveMessages(request.messages, compaction);
          } catch (error) {
            if (recovery.summaryRefused(error, allowance)) continue;
          }
        }
        const messages = budget.fit(effective.messages);
        recovery.assertChanged(messages);
        try {
          const response = await handler({ ...request, messages });
          return compaction === request.state.mareaCompaction
            ? response
            : new Command({ update: { mareaCompaction: compaction } });
        } catch (error) {
          recovery.refused(error, messages, budget.estimate(messages));
        }
      }
    },
  });
}

/**
 * What one model call learned from context refusals: an upper bound on the real window, how many
 * refusals and summary calls it has spent, and the last refused request.
 */
class Recovery {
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

/** The class materials alone exceed the model context: no compaction can help. */
function materialsExceedContext(): ModelStreamError {
  return new ModelStreamError({
    code: "materials-exceed-context",
    message:
      "The class materials alone exceed the model context. Ask your teacher to reduce them or select a model with a larger context.",
    retryable: false,
  });
}

/** What a request sends, to recognize one that would be resent unchanged. */
function signature(messages: readonly BaseMessage[]): string {
  return JSON.stringify(messages.map((message) => message.text));
}

function needsCompaction(
  budget: { readonly exceeded: boolean },
  effective: EffectiveMessages,
): boolean {
  return budget.exceeded || effective.messages.length >= COMPACTION_TRIGGER_MESSAGES;
}

interface EffectiveMessages {
  readonly messages: BaseMessage[];
  /** State index of `messages[1]` when a summary leads, of `messages[0]` otherwise. */
  readonly offset: number;
  /** 1 when an earlier summary leads `messages`: a tail starting there summarizes nothing new. */
  readonly lead: number;
}

function effectiveMessages(
  messages: BaseMessage[],
  previous: Compaction | undefined,
): EffectiveMessages {
  if (previous === undefined || previous.cutoffIndex > messages.length) {
    return { messages, offset: 0, lead: 0 };
  }
  return {
    messages: [summaryMessage(previous.summary), ...messages.slice(previous.cutoffIndex)],
    offset: previous.cutoffIndex - 1,
    lead: 1,
  };
}

function summaryMessage(summary: string): HumanMessage {
  return new HumanMessage({ content: SUMMARY_PREFIX + summary });
}
