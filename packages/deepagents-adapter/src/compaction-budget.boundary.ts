import { AIMessage, type BaseMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import {
  DEFAULT_CONTEXT_WINDOW_TOKENS,
  ESTIMATED_BYTES_PER_TOKEN,
  estimateTokens,
} from "@marea/plugin-api";
import { DEFAULT_COMPACTION_PERCENT, MAX_MODEL_GATEWAY_REQUEST_BYTES } from "@marea/protocol";

import { ModelStreamError } from "./contracts.js";
import { deepestCause } from "./error-chain.boundary.js";

/** Most recent messages kept verbatim after compaction; the rest becomes one summary. */
export const COMPACTION_KEEP_MESSAGES = 40;

export interface CompactionOptions {
  /** The teacher's share of the context window that triggers compaction; 60 when absent. */
  readonly percent?: number | undefined;
  /** The model's context window once the server reported it; 256,000 tokens until then. */
  readonly contextWindowTokens?: () => number | undefined;
}

export interface CompactionBudget {
  /** The request reaches the compaction threshold. */
  readonly exceeded: boolean;
  /**
   * Where the verbatim tail starts: recent messages within half the room the system prompt
   * leaves below the threshold. A turn in progress of up to 40 messages stays verbatim with the
   * student's question. After the server refused the context, only the last message is
   * kept. Never inside a tool batch.
   */
  keep(messages: readonly BaseMessage[], refused: boolean): number;
}

/**
 * Half the request body bound, in estimated tokens: the JSON framing and the tool definitions
 * fit in the other half however large the model window is.
 */
function transportTokens(): number {
  return Math.floor(MAX_MODEL_GATEWAY_REQUEST_BYTES / 2 / ESTIMATED_BYTES_PER_TOKEN);
}

export function compactionBudget(
  options: CompactionOptions,
  systemPrompt: string,
  messages: readonly BaseMessage[],
): CompactionBudget {
  const window = options.contextWindowTokens?.() ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
  const percent = options.percent ?? DEFAULT_COMPACTION_PERCENT;
  const threshold = Math.min(Math.floor((window * percent) / 100), transportTokens());
  const system = estimateTokens(systemPrompt);
  const used = messages.reduce((total, message) => total + messageTokens(message), system);
  return {
    exceeded: used > threshold,
    keep: (all, refused) => {
      const room = refused ? 0 : (threshold - system) / 2;
      let start = all.length;
      let kept = 0;
      for (const message of all.slice(-COMPACTION_KEEP_MESSAGES).reverse()) {
        kept += messageTokens(message);
        if (kept > room && start < all.length) break;
        start -= 1;
      }
      const question = latestQuestion(all);
      if (!refused && all.length - question <= COMPACTION_KEEP_MESSAGES)
        start = Math.min(start, question);
      while (start > 0 && ToolMessage.isInstance(all[start])) start -= 1;
      return start;
    },
  };
}

/** Index of the student's latest message; the whole list counts as one turn without one. */
function latestQuestion(messages: readonly BaseMessage[]): number {
  return Math.max(
    0,
    messages.findLastIndex((message) => HumanMessage.isInstance(message)),
  );
}

function messageTokens(message: BaseMessage): number {
  const calls = AIMessage.isInstance(message) ? JSON.stringify(message.tool_calls ?? []) : "";
  return estimateTokens(message.text + calls);
}

/** The server refused the request because it exceeds the model context window. */
export function isContextExceeded(error: unknown): error is Error {
  const cause = deepestCause(error);
  return cause instanceof ModelStreamError && cause.streamCode === "context-exceeded";
}
