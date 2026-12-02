import { type BaseMessage, HumanMessage } from "@langchain/core/messages";
import { expect, it, vi } from "vitest";

import { summarize, type SummaryModel } from "./compaction-summary.boundary.js";

/** A model answering every summary request with `answer(n)` and recording what it was sent. */
function model(answer: (call: number) => string) {
  const sent: string[] = [];
  const invoke = vi.fn((input: BaseMessage[]) => {
    sent.push(input[1]?.text ?? "");
    return Promise.resolve(answer(sent.length));
  });
  return { model: { invoke } as SummaryModel, sent };
}

const turns = (count: number, size: number) =>
  Array.from(
    { length: count },
    (_, index) => new HumanMessage(`${String(index)}${"x".repeat(size)}`),
  );

it("uses one request when the window takes the whole 60,000-character transcript", async () => {
  const { model: one, sent } = model(() => "Resumen.");
  expect(await summarize(one, turns(3, 40_000), 60_000)).toBe("Resumen.");
  expect(sent).toHaveLength(1);
  expect(sent[0]?.length).toBeLessThanOrEqual(60_000);
});

it("splits a small window's transcript into chunks carrying the summary so far", async () => {
  // 1,000 characters per request: chunks of 500 and summaries clipped to 500.
  const { model: small, sent } = model((call) => `R${String(call)}`.padEnd(800, "r"));
  const summary = await summarize(small, turns(2, 600), 1_000);
  expect(sent).toHaveLength(2);
  expect(sent[0]).toMatch(/^Student: 0x+\n\[… \d+ characters omitted …\]$/u);
  expect(sent[1]).toMatch(
    /^Summary of the session before the following transcript:\nR1r{498}\n\[… 300 characters omitted …\]\n\nStudent: 1x+/u,
  );
  expect(summary).toBe(`R2${"r".repeat(498)}\n[… 300 characters omitted …]`);
  for (const text of sent) expect(text.length).toBeLessThanOrEqual(1_100);
});

it("never uses more than four chunks", async () => {
  const { model: small, sent } = model(() => "Resumen.");
  await summarize(small, turns(10, 2_000), 1_000);
  expect(sent).toHaveLength(4);
  expect(sent.slice(1).every((text) => text.startsWith("Summary of the session before"))).toBe(
    true,
  );
});

it("groups consecutive entries of different sizes into balanced chunks", async () => {
  const { model: small, sent } = model(() => "Resumen.");
  const messages = [...turns(1, 900), ...turns(3, 250)];
  await summarize(small, messages, 1_000);
  // About 1,700 characters at 500 per chunk: four chunks, the long entry alone in the first.
  expect(sent).toHaveLength(4);
  expect(sent[0]).toMatch(/^Student: 0x+\n\[…/u);
  expect(sent[1]).toMatch(/\n\nStudent: 0x{250}$/u);
});

it("uses only as many chunks as the transcript needs", async () => {
  const { model: small, sent } = model(() => "Resumen.");
  // Six entries of about 190 characters: 1,140 in chunks of 500 need three requests.
  await summarize(small, turns(6, 180), 1_000);
  expect(sent).toHaveLength(3);
});

it("starts a new chunk as soon as the earlier ones hold their share", async () => {
  const { model: small, sent } = model(() => "Resumen.");
  // Four 110-character entries in chunks of 300: two chunks of exactly two entries.
  await summarize(small, turns(4, 100), 600);
  expect(sent).toHaveLength(2);
  expect(sent[0]).toContain("Student: 1");
  expect(sent[0]).not.toContain("Student: 2");
  expect(sent[1]).toContain("Student: 2");
});
