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
  /** Estimated tokens one summary request may carry: its window less output and framing. */
  readonly summaryTokens: number;
  /**
   * The class materials alone, with the framing every request takes, exceed the window the
   * server reported. Never claimed from the default window, which is only an assumption.
   */
  readonly materialsExceed: boolean;
  /** Estimated tokens a request with these messages takes, framing and output included. */
  estimate(messages: readonly BaseMessage[]): number;
  /**
   * Where the verbatim tail starts: recent messages within half the room the system prompt
   * leaves below the threshold. A turn in progress of up to 40 messages stays verbatim with the
   * student's question. After the server refused the context, only the last message is
   * kept. Never inside a tool batch.
   */
  keep(messages: readonly BaseMessage[], refused: boolean): number;
  /**
   * The messages to send, with the turn in progress's tool results shortened, head and tail
   * kept, until the request fits the threshold. Only this request changes; the transcript and
   * every tool call and its result stay as they are.
   */
  fit(messages: readonly BaseMessage[]): BaseMessage[];
}

/** Framing every request takes in the provider admission, whatever its output. */
const REQUEST_FRAMING_TOKENS = 4096;
/** Framing and default output a request reserves, as the provider admission does. */
export const REQUEST_RESERVE_TOKENS = REQUEST_FRAMING_TOKENS + 8192;
/** Left in a shortened tool result, so the tutor knows to ask for specific parts. */
export const SHORTENED_NOTE = "\n[recortado: el fichero es demasiado grande para el contexto]\n";

/**
 * Half the request body bound, in estimated tokens: the JSON framing and the tool definitions
 * fit in the other half however large the model window is.
 */
function transportTokens(): number {
  return Math.floor(MAX_MODEL_GATEWAY_REQUEST_BYTES / 2 / ESTIMATED_BYTES_PER_TOKEN);
}

/** The window reported for the model, or the default one when none was reported. */
export function assumedWindow(options: CompactionOptions): number {
  return options.contextWindowTokens?.() ?? DEFAULT_CONTEXT_WINDOW_TOKENS;
}

/**
 * `window` is smaller than the assumed one once the server refused a request the estimate
 * admitted: the real window is below that request.
 */
export function compactionBudget(
  options: CompactionOptions,
  systemPrompt: string,
  messages: readonly BaseMessage[],
  window = assumedWindow(options),
): CompactionBudget {
  const reported = options.contextWindowTokens?.();
  const percent = options.percent ?? DEFAULT_COMPACTION_PERCENT;
  // Never above what the provider admits once framing and output are reserved.
  const threshold = Math.min(
    Math.floor((window * percent) / 100),
    window - REQUEST_RESERVE_TOKENS,
    transportTokens(),
  );
  const system = estimateTokens(systemPrompt);
  const used = messages.reduce((total, message) => total + messageTokens(message), system);
  return {
    exceeded: used > threshold,
    summaryTokens: window - REQUEST_RESERVE_TOKENS,
    materialsExceed: system + REQUEST_FRAMING_TOKENS > (reported ?? Number.POSITIVE_INFINITY),
    estimate: (all) =>
      all.reduce((total, message) => total + messageTokens(message), system) +
      REQUEST_RESERVE_TOKENS,
    fit: (all) => fitted(all, threshold - system),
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

/** Tool results of the turn in progress: after the student's latest message. */
function turnResults(messages: readonly BaseMessage[]): readonly ToolMessage[] {
  return messages
    .slice(latestQuestion(messages))
    .filter((message): message is ToolMessage => ToolMessage.isInstance(message));
}

/**
 * Shares what `available` leaves after every other message among the turn's tool results,
 * shortening only the largest ones.
 */
function fitted(messages: readonly BaseMessage[], available: number): BaseMessage[] {
  const results = new Map<BaseMessage, ToolMessage>(
    turnResults(messages).map((result) => [result, result]),
  );
  const sizes = [...results.values()].map(messageTokens);
  const others = messages
    .filter((message) => !results.has(message))
    .reduce((total, message) => total + messageTokens(message), 0);
  const cap = shareOf(sizes, Math.max(0, available - others));
  return messages.map((message) => {
    const result = results.get(message);
    return result === undefined ? message : shortened(result, cap);
  });
}

/** Largest per-result size within `room`, leaving smaller results whole. */
function shareOf(sizes: readonly number[], room: number): number {
  const ascending = [...sizes].sort((left, right) => left - right);
  let remaining = room;
  let share = 0;
  // When every result fits, the last share is at least the largest result: nothing shortens.
  for (const [index, size] of ascending.entries()) {
    share = Math.floor(remaining / (ascending.length - index));
    if (size > share) break;
    remaining -= size;
  }
  return share;
}

function shortened(message: ToolMessage, cap: number): ToolMessage {
  const tokens = messageTokens(message);
  if (tokens <= cap) return message;
  const text = message.text;
  const kept = Math.max(0, Math.floor((text.length * cap) / tokens) - SHORTENED_NOTE.length);
  const head = Math.ceil(kept / 2);
  return new ToolMessage({
    content: text.slice(0, head) + SHORTENED_NOTE + text.slice(text.length - (kept - head)),
    tool_call_id: message.tool_call_id,
    // Stryker disable next-line ConditionalExpression: an undefined name is the same as none.
    ...(message.name === undefined ? {} : { name: message.name }),
  });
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
