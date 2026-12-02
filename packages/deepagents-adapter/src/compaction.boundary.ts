import { type BaseMessage, HumanMessage } from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";
import { createMiddleware } from "langchain";
import * as z from "zod";

import {
  compactionBudget,
  isContextExceeded,
  type CompactionOptions,
} from "./compaction-budget.boundary.js";
import { summarize } from "./compaction-summary.boundary.js";

/**
 * The model gateway accepts at most 256 messages per request, the system prompt included.
 * Compaction also starts there, well before that wall, so one model step (an assistant message
 * plus at most 64 tool results) can never push a request over it. Size triggers it earlier.
 */
export const COMPACTION_TRIGGER_MESSAGES = 160;
/** A refused request is retried this many times, each time with half the assumed window. */
export const CONTEXT_RECOVERY_ROUNDS = 3;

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
 * shortened in the request. Every request the server refuses for its context is compacted again
 * with half the assumed window, up to three times, so no session stays blocked by its length.
 */
export function createCompactionMiddleware(options: CompactionOptions = {}) {
  return createMiddleware({
    name: "SummarizationMiddleware",
    stateSchema: z.object({ mareaCompaction: CompactionSchema.optional() }),
    wrapModelCall: async (request, handler) => {
      const system = request.systemMessage.text;
      let compaction = request.state.mareaCompaction;
      let effective = effectiveMessages(request.messages, compaction);
      let refusals = 0;
      // The last request the server refused: resending it unchanged cannot succeed.
      let refused: { readonly sent: string; readonly error: Error } | undefined;
      if (!needsCompaction(compactionBudget(options, system, effective.messages), effective)) {
        try {
          return await handler({ ...request, messages: effective.messages });
        } catch (error) {
          if (!isContextExceeded(error)) throw error;
          refusals = 1;
          refused = { sent: signature(effective.messages), error };
        }
      }
      for (;;) {
        const budget = compactionBudget(options, system, effective.messages, 0.5 ** refusals);
        const start = budget.keep(effective.messages, refusals > 0);
        if (start > effective.lead) {
          compaction = {
            cutoffIndex: effective.offset + start,
            summary: await summarize(
              request.model,
              effective.messages.slice(0, start),
              budget.summaryCharacters,
            ),
          };
          effective = effectiveMessages(request.messages, compaction);
        }
        const messages = budget.fit(effective.messages);
        if (refused?.sent === signature(messages)) throw refused.error;
        try {
          const response = await handler({ ...request, messages });
          return compaction === request.state.mareaCompaction
            ? response
            : new Command({ update: { mareaCompaction: compaction } });
        } catch (error) {
          if (!isContextExceeded(error) || refusals === CONTEXT_RECOVERY_ROUNDS) throw error;
          refusals += 1;
          refused = { sent: signature(messages), error };
        }
      }
    },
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
