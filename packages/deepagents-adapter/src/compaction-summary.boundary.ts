import {
  AIMessage,
  type BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";

import { ESTIMATED_BYTES_PER_TOKEN, estimateRequestTokens } from "@marea/plugin-api";

import { ModelStreamError } from "./contracts.js";

/** The summary request carries the transcript as one message, within every server's limit. */
export const SUMMARY_TRANSCRIPT_CHARACTERS = 60_000;
/** A summary longer than this is clipped, with a notice, before it enters the prompt. */
export const SUMMARY_CHARACTERS = 16_000;
/** At most this many summary calls compact one stretch of a small-window session. */
const MAX_SUMMARY_CHUNKS = 4;
/** Room each kept entry reserves for its omission notice and separator. */
const OMISSION_RESERVE = 64;
/** Below this many characters per entry, the oldest entries collapse into one notice. */
const MIN_ENTRY_CHARACTERS = 96;

export const SUMMARY_INSTRUCTIONS =
  "You compact an earlier part of a tutoring session between a student and Marea, a programming tutor. Write a faithful summary that lets the tutor continue without the original messages: the student's goals and questions, what was explained, decisions taken, files and commands involved with their relevant results, errors still open and the next pending step. Keep the language the student uses. Do not invent facts and do not address the student. Answer with the summary only.";
const EARLIER_SUMMARY = "Summary of the session before the following transcript:\n";

export interface SummaryModel {
  invoke(
    input: BaseMessage[],
    options: { readonly tags: string[]; readonly metadata: Record<string, string> },
  ): Promise<string | { readonly text: string }>;
}

/** Summary calls one recovery may spend, shared by every summary it makes. */
export interface SummaryLedger {
  /** Calls left; every call sent counts, answered or refused. */
  calls: number;
  /** Estimated tokens of the request awaiting the model's answer, 0 when none is. */
  pending: number;
}

/** What one summary may spend: the size of each request, and the recovery's shared ledger. */
export interface SummaryAllowance {
  /** Estimated tokens one summary request may carry, as the provider serializes it. */
  readonly tokens: number;
  readonly ledger: SummaryLedger;
}

/**
 * Summarizes `messages` with requests whose estimated size never exceeds the allowance. A window
 * that takes the whole 60,000-character transcript gets one request; a smaller one gets up to
 * four, each carrying the summary so far within half the request.
 */
export async function summarize(
  model: SummaryModel,
  messages: readonly BaseMessage[],
  allowance: SummaryAllowance,
): Promise<string> {
  const entries = messages.map(entry);
  // Three characters per token is the most ASCII text takes; multibyte text is shrunk below.
  const characters = Math.min(
    SUMMARY_TRANSCRIPT_CHARACTERS,
    (allowance.tokens - requestTokens("")) * ESTIMATED_BYTES_PER_TOKEN,
  );
  if (characters >= SUMMARY_TRANSCRIPT_CHARACTERS) {
    const text = fitting((size) => transcript(entries, size), characters, allowance);
    return ask(model, text, SUMMARY_CHARACTERS, allowance);
  }
  // Half for the transcript, half for the summary so far with its heading and notice.
  const half = Math.max(1, Math.floor(characters / 2));
  const carried = half - EARLIER_SUMMARY.length - OMISSION_RESERVE;
  let summary = "";
  for (const chunk of chunks(entries, half)) {
    const earlier = summary;
    const text = fitting(
      (size) =>
        (earlier === "" ? "" : `${EARLIER_SUMMARY}${clip(earlier, size)}\n\n`) +
        transcript(chunk, size),
      half,
      allowance,
    );
    summary = await ask(model, text, carried, allowance);
  }
  return summary;
}

/**
 * The largest text, shrinking its character budget by half, that the shared estimator admits
 * within the allowance together with the instructions. Fails as a context refusal when even an
 * empty transcript does not fit.
 */
function fitting(
  build: (characters: number) => string,
  characters: number,
  allowance: SummaryAllowance,
): string {
  for (let size = characters; ; size = Math.floor(size / 2)) {
    const text = build(size);
    if (requestTokens(text) <= allowance.tokens) return text;
    if (size === 0) throw unfit();
  }
}

/** The summary request as the provider admits it: both messages serialized, escaping included. */
export function requestTokens(text: string): number {
  return estimateRequestTokens({
    messages: [
      { content: SUMMARY_INSTRUCTIONS, role: "system" },
      { content: text, role: "user" },
    ],
    tools: [],
  });
}

function unfit(): ModelStreamError {
  return new ModelStreamError({
    code: "context-exceeded",
    message: "Not even a minimal summary request fits the model context.",
    retryable: false,
  });
}

async function ask(
  model: SummaryModel,
  text: string,
  limit: number,
  allowance: SummaryAllowance,
): Promise<string> {
  const ledger = allowance.ledger;
  if (ledger.calls <= 0) throw unfit();
  ledger.calls -= 1;
  ledger.pending = requestTokens(text);
  const response = await model.invoke(
    [new SystemMessage(SUMMARY_INSTRUCTIONS), new HumanMessage(text)],
    // Internal call: its tokens must never reach the student's stream or journal.
    { tags: ["nostream"], metadata: { lc_source: "summarization" } },
  );
  ledger.pending = 0;
  return summaryText(typeof response === "string" ? response : response.text, limit);
}

/** Consecutive groups of entries, each about `size` characters, at most four of them. */
function chunks(entries: readonly string[], size: number): readonly (readonly string[])[] {
  const total = entries.reduce((sum, text) => sum + text.length, 0);
  const count = Math.min(MAX_SUMMARY_CHUNKS, Math.ceil(total / size));
  const target = total / count;
  let current: string[] = [];
  // Stryker disable next-line ArrayDeclaration: an empty list gets its first group from the first entry.
  const groups = [current];
  let filled = 0;
  for (const text of entries) {
    // A new group starts once the earlier ones hold their share.
    if (filled >= target * groups.length) {
      current = [];
      groups.push(current);
    }
    current.push(text);
    filled += text.length;
  }
  return groups;
}

function summaryText(text: string, limit: number): string {
  const summary = text.trim();
  if (summary.length === 0) {
    throw new ModelStreamError({
      code: "invalid-response",
      message: "The model returned an empty summary while compacting the session. Try again.",
      retryable: true,
    });
  }
  return clip(summary, limit);
}

/**
 * The entries within `characters`: each clipped to a fair share after reserving its omission
 * notice and separator. When not every entry can keep even its notice, the oldest ones collapse
 * into a single notice.
 */
function transcript(entries: readonly string[], characters: number): string {
  const kept = Math.min(entries.length, Math.floor(characters / MIN_ENTRY_CHARACTERS));
  const dropped = entries.length - kept;
  const notice = dropped === 0 ? [] : [`[… ${String(dropped)} earlier messages omitted …]`];
  const parts = entries.slice(dropped);
  const cap = fairShare(
    parts.map((text) => text.length),
    characters - parts.length * OMISSION_RESERVE - (notice[0]?.length ?? 0),
  );
  return [...notice, ...parts.map((text) => clip(text, cap))].join("\n\n");
}

function entry(message: BaseMessage): string {
  if (AIMessage.isInstance(message)) {
    const calls = (message.tool_calls ?? []).map(
      (call) => `[tool call ${call.name} ${JSON.stringify(call.args)}]`,
    );
    return ["Tutor:", message.text, ...calls].filter((part) => part.length > 0).join(" ");
  }
  if (ToolMessage.isInstance(message))
    return `Tool result (${message.name ?? "tool"}): ${message.text}`;
  return `Student: ${message.text}`;
}

/** Largest per-entry length that fits the budget, shortening only the longest entries. */
function fairShare(lengths: readonly number[], budget: number): number {
  const sorted = [...lengths].sort((left, right) => left - right);
  let remaining = budget;
  for (const [index, length] of sorted.entries()) {
    const share = Math.floor(remaining / (sorted.length - index));
    if (length > share) return share;
    remaining -= length;
  }
  return Number.POSITIVE_INFINITY;
}

function clip(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit))}\n[… ${String(text.length - limit)} characters omitted …]`;
}
