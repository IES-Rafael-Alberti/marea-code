import {
  AIMessage,
  type BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";

import { ModelStreamError } from "./contracts.js";

/** The summary request carries the transcript as one message, within every server's limit. */
export const SUMMARY_TRANSCRIPT_CHARACTERS = 60_000;
/** A summary longer than this is clipped, with a notice, before it enters the prompt. */
export const SUMMARY_CHARACTERS = 16_000;
/** At most this many summary calls compact one stretch of a small-window session. */
export const MAX_SUMMARY_CHUNKS = 4;
const OMISSION_RESERVE = 64;

export const SUMMARY_INSTRUCTIONS =
  "You compact an earlier part of a tutoring session between a student and Marea, a programming tutor. Write a faithful summary that lets the tutor continue without the original messages: the student's goals and questions, what was explained, decisions taken, files and commands involved with their relevant results, errors still open and the next pending step. Keep the language the student uses. Do not invent facts and do not address the student. Answer with the summary only.";
const EARLIER_SUMMARY = "Summary of the session before the following transcript:\n";

export interface SummaryModel {
  invoke(
    input: BaseMessage[],
    options: { readonly tags: string[]; readonly metadata: Record<string, string> },
  ): Promise<string | { readonly text: string }>;
}

/**
 * Summarizes `messages` with requests of at most `characters` of transcript. A window that takes
 * the whole 60,000-character transcript gets one request; a smaller one gets up to four, each
 * carrying the summary so far, which is kept to half the request.
 */
export async function summarize(
  model: SummaryModel,
  messages: readonly BaseMessage[],
  characters: number,
): Promise<string> {
  const entries = messages.map(entry);
  if (characters >= SUMMARY_TRANSCRIPT_CHARACTERS)
    return ask(model, transcript(entries, SUMMARY_TRANSCRIPT_CHARACTERS), SUMMARY_CHARACTERS);
  const half = Math.floor(characters / 2);
  let summary = "";
  for (const chunk of chunks(entries, half)) {
    const earlier = summary === "" ? "" : `${EARLIER_SUMMARY}${summary}\n\n`;
    summary = await ask(model, earlier + transcript(chunk, half), half);
  }
  return summary;
}

async function ask(model: SummaryModel, text: string, limit: number): Promise<string> {
  const response = await model.invoke(
    [new SystemMessage(SUMMARY_INSTRUCTIONS), new HumanMessage(text)],
    // Internal call: its tokens must never reach the student's stream or journal.
    { tags: ["nostream"], metadata: { lc_source: "summarization" } },
  );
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

function transcript(entries: readonly string[], characters: number): string {
  const cap = fairShare(
    entries.map((text) => text.length),
    characters - entries.length * OMISSION_RESERVE,
  );
  return entries.map((text) => clip(text, cap)).join("\n\n");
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
  return `${text.slice(0, limit)}\n[… ${String(text.length - limit)} characters omitted …]`;
}
