import { type BaseMessage, HumanMessage } from "@langchain/core/messages";
import { estimateTokens } from "@marea/plugin-api";
import { expect, it, vi } from "vitest";

import {
  SUMMARY_INSTRUCTIONS,
  summarize,
  type SummaryAllowance,
  type SummaryModel,
} from "./compaction-summary.boundary.js";

const INSTRUCTIONS = estimateTokens(SUMMARY_INSTRUCTIONS);
/** An allowance leaving `characters` of ASCII transcript after the instructions. */
const room = (characters: number, calls = 6): SummaryAllowance => ({
  tokens: INSTRUCTIONS + Math.ceil(characters / 3),
  calls,
  lastRequestTokens: 0,
});
const requestTokens = (text: string) => INSTRUCTIONS + estimateTokens(text);

/** A model answering every summary request with `answer(n)` and recording what it was sent. */
function model(answer: (call: number) => string) {
  const sent: string[] = [];
  const invoke = vi.fn((input: BaseMessage[]) => {
    sent.push(input[1]?.text ?? "");
    return Promise.resolve(answer(sent.length));
  });
  return { model: { invoke } as SummaryModel, sent };
}

const turns = (count: number, size: number, letter = "x") =>
  Array.from(
    { length: count },
    (_, index) => new HumanMessage(`${String(index)}${letter.repeat(size)}`),
  );

it("uses one request when the window takes the whole 60,000-character transcript", async () => {
  const { model: one, sent } = model(() => "Resumen.");
  const allowance = room(100_000);
  expect(await summarize(one, turns(3, 40_000), allowance)).toBe("Resumen.");
  expect(sent).toHaveLength(1);
  expect(sent[0]?.length).toBeLessThanOrEqual(60_000);
  expect(allowance).toMatchObject({ calls: 5, lastRequestTokens: requestTokens(sent[0] ?? "") });
});

it("splits a small window's transcript into chunks carrying the summary so far", async () => {
  const { model: small, sent } = model((call) => `R${String(call)}`.padEnd(800, "r"));
  const allowance = room(1_000);
  await summarize(small, turns(2, 600), allowance);
  expect(sent).toHaveLength(2);
  expect(sent[0]).not.toContain("Summary of the session before");
  expect(sent[1]).toMatch(/^Summary of the session before the following transcript:\nR1r+\n\[…/u);
  for (const text of sent) expect(requestTokens(text)).toBeLessThanOrEqual(allowance.tokens);
});

it("never uses more than four chunks, nor more than needed", async () => {
  const many = model(() => "Resumen.");
  await summarize(many.model, turns(10, 2_000), room(1_000));
  expect(many.sent).toHaveLength(4);
  const few = model(() => "Resumen.");
  // Six entries of about 190 characters: 1,140 in chunks of 500 need three requests.
  await summarize(few.model, turns(6, 180), room(1_000));
  expect(few.sent).toHaveLength(3);
});

it("starts a new chunk as soon as the earlier ones hold their share", async () => {
  const { model: small, sent } = model(() => "R");
  // Four 110-character entries in chunks of 300: two chunks of exactly two entries.
  await summarize(small, turns(4, 100), room(600));
  expect(sent).toHaveLength(2);
  expect(sent[0]).toContain("Student: 1");
  expect(sent[0]).not.toContain("Student: 2");
  expect(sent[1]).toContain("Student: 2");
});

it("fits every request of a long history into a small window", async () => {
  // A 14,000-token window less 12,288 reserved: 160 messages of 1,000 characters.
  const { model: small, sent } = model(() => "s".repeat(5_000));
  const allowance: SummaryAllowance = { tokens: 14_000 - 12_288, calls: 6, lastRequestTokens: 0 };
  await summarize(small, turns(160, 1_000), allowance);
  expect(sent).toHaveLength(4);
  for (const text of sent) expect(requestTokens(text)).toBeLessThanOrEqual(allowance.tokens);
  expect(sent[0]).toMatch(/^\[… \d+ earlier messages omitted …\]\n\nStudent: /u);
});

it("shrinks multibyte text until the estimator admits it", async () => {
  const { model: small, sent } = model(() => "Resumen.");
  // Four bytes per character: the character budget alone would overflow fourfold.
  const allowance = room(3_000);
  await summarize(small, turns(3, 2_000, "🧪"), allowance);
  for (const text of sent) expect(requestTokens(text)).toBeLessThanOrEqual(allowance.tokens);
  expect(sent.length).toBeGreaterThan(0);
});

it("refuses as a context failure when not even an empty request fits, sending nothing", async () => {
  const { model: none, sent } = model(() => "Resumen.");
  const allowance: SummaryAllowance = { tokens: INSTRUCTIONS, calls: 6, lastRequestTokens: 0 };
  await expect(summarize(none, turns(2, 100), allowance)).rejects.toMatchObject({
    streamCode: "context-exceeded",
    streamRetryable: false,
  });
  expect(sent).toHaveLength(0);
});

it("stops when the recovery has no summary calls left", async () => {
  const { model: spent, sent } = model(() => "Resumen.");
  const allowance = room(1_000, 1);
  await expect(summarize(spent, turns(4, 600), allowance)).rejects.toMatchObject({
    streamCode: "context-exceeded",
  });
  expect(sent).toHaveLength(1);
  expect(allowance.calls).toBe(0);
});
