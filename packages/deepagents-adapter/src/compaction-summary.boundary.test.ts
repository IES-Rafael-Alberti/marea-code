import { type BaseMessage, HumanMessage } from "@langchain/core/messages";
import { estimateRequestTokens } from "@marea/plugin-api";
import { expect, it, vi } from "vitest";

import {
  requestTokens,
  SUMMARY_INSTRUCTIONS,
  summarize,
  type SummaryAllowance,
  type SummaryModel,
} from "./compaction-summary.boundary.js";

/** The serialized summary request with no transcript at all. */
const EMPTY = requestTokens("");
const ledger = (calls = 6) => ({ calls, pending: 0 });
/** An allowance leaving `characters` of ASCII transcript after the instructions. */
const room = (characters: number, calls = 6): SummaryAllowance => ({
  tokens: EMPTY + Math.ceil(characters / 3),
  ledger: ledger(calls),
});
const EARLIER = "Summary of the session before the following transcript:\n";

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
  expect(allowance.ledger).toEqual({ calls: 5, pending: 0 });
});

it("splits a small window's transcript into chunks carrying the summary so far", async () => {
  const { model: small, sent } = model((call) => `R${String(call)}`.padEnd(800, "r"));
  const allowance = room(1_000);
  await summarize(small, turns(2, 600), allowance);
  expect(sent).toHaveLength(2);
  expect(sent[0]).not.toContain("Summary of the session before");
  // Half of the 1,002 characters, less the heading and a notice's reserve.
  const carried = 501 - EARLIER.length - 64;
  expect(sent[1]).toMatch(
    new RegExp(
      `^${EARLIER}R1r{${String(carried - 2)}}\n\\[… \\d+ characters omitted …\\]\n\n`,
      "u",
    ),
  );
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
  // Each chunk holds its own two entries, starting with the first of them.
  expect(sent[0]?.startsWith("Student: 0")).toBe(true);
  expect(sent[0]?.match(/Student: /gu)).toHaveLength(2);
  expect(
    sent[1]
      ?.split("\n\n")
      .slice(1)
      .map((part) => part.slice(0, 10)),
  ).toEqual(["Student: 2", "Student: 3"]);
});

it("fits every request of a long history into a small window", async () => {
  // A 14,000-token window less 12,288 reserved: 160 messages of 1,000 characters.
  const { model: small, sent } = model(() => "s".repeat(5_000));
  const allowance: SummaryAllowance = { tokens: 14_000 - 12_288, ledger: ledger() };
  await summarize(small, turns(160, 1_000), allowance);
  expect(sent).toHaveLength(4);
  for (const text of sent) expect(requestTokens(text)).toBeLessThanOrEqual(allowance.tokens);
  // Each chunk keeps as many entries as fit 96 characters each; the rest collapse into a notice.
  const half = Math.floor(((allowance.tokens - EMPTY) * 3) / 2);
  const kept = Math.floor(half / 96);
  const dropped = Number(/^\[… (\d+) earlier messages omitted …\]/u.exec(sent[0] ?? "")?.[1]);
  const notice = `[… ${String(dropped)} earlier messages omitted …]`;
  const cap = Math.floor((half - kept * 64 - notice.length) / kept);
  const first = `Student: ${String(dropped)}${"x".repeat(1_000)}`;
  expect(sent[0]).toContain(
    `${notice}\n\n${first.slice(0, cap)}\n[… ${String(first.length - cap)} characters omitted …]\n\n`,
  );
});

it("shrinks multibyte text until the estimator admits it", async () => {
  const { model: small, sent } = model(() => "Resumen.");
  // Three bytes per character: the character budget alone would overflow threefold.
  const allowance = room(3_000);
  await summarize(small, turns(3, 2_000, "€"), allowance);
  for (const text of sent) expect(requestTokens(text)).toBeLessThanOrEqual(allowance.tokens);
  expect(sent.length).toBeGreaterThan(0);
});

it("refuses as a context failure when not even an empty request fits, sending nothing", async () => {
  const { model: none, sent } = model(() => "Resumen.");
  const allowance: SummaryAllowance = { tokens: EMPTY, ledger: ledger() };
  await expect(summarize(none, turns(2, 100), allowance)).rejects.toMatchObject({
    streamCode: "context-exceeded",
    streamRetryable: false,
    streamMessage: "Not even a minimal summary request fits the model context.",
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
  expect(allowance.ledger.calls).toBe(0);
});

it("admits a request estimated at exactly the allowance", async () => {
  const { model: exact, sent } = model(() => "Resumen.");
  // "Student: 0" and 300 three-byte characters fit unclipped when the allowance is their size.
  const text = `Student: 0${"€".repeat(300)}`;
  const allowance = { tokens: requestTokens(text), ledger: ledger() };
  await summarize(exact, turns(1, 300, "€"), allowance);
  expect(sent).toEqual([text]);
});

it("estimates a summary request as the provider receives it after the gateway", () => {
  const text = 'Tool result: "a\\b"\n';
  expect(requestTokens(text)).toBe(
    estimateRequestTokens({
      messages: [
        { content: SUMMARY_INSTRUCTIONS, role: "system" },
        { content: text, role: "user" },
      ],
      tools: [],
    }),
  );
});
