import { AIMessage, type BaseMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { expect, it } from "vitest";

import { compactionBudget } from "./compaction-budget.boundary.js";

/** A student message of exactly `tokens` estimated tokens (three ASCII bytes each). */
const human = (tokens: number) => new HumanMessage("h".repeat(tokens * 3));
const budget = (
  window: number,
  percent: number,
  system: string,
  messages: readonly BaseMessage[],
) => compactionBudget({ percent, contextWindowTokens: () => window }, system, messages);

it("caps the threshold at half the request body bound however large the window is", () => {
  // 2 MiB / 2 / 3 bytes per token = 349,525 tokens.
  expect(budget(10_000_000, 90, "", [human(349_525)]).exceeded).toBe(false);
  expect(budget(10_000_000, 90, "", [human(349_526)]).exceeded).toBe(true);
});

it("counts the system prompt and every message against the teacher's share of the window", () => {
  // 20% of 100,000 tokens; the system prompt takes 19 of them.
  const system = "s".repeat(57);
  expect(budget(100_000, 20, system, [human(19_981)]).exceeded).toBe(false);
  expect(budget(100_000, 20, system, [human(19_982)]).exceeded).toBe(true);
  const abc = [human(19_980), new HumanMessage("abc")];
  expect(budget(100_000, 20, system, abc).exceeded).toBe(false);
  const bare = new AIMessage("");
  Reflect.deleteProperty(bare, "tool_calls");
  // A message without tool metadata counts as its text and an empty call list.
  expect(budget(100_000, 20, system, [human(19_980), bare]).exceeded).toBe(false);
});

it("never sets the threshold above what the provider admits after framing and output", () => {
  // 90% of 16,000 tokens would leave no room for the 12,288 reserved tokens.
  expect(budget(16_000, 90, "", [human(3_712)]).exceeded).toBe(false);
  expect(budget(16_000, 90, "", [human(3_713)]).exceeded).toBe(true);
});

it("keeps the newest messages within half the room the system prompt leaves", () => {
  // Threshold 50,000, system 100: the tail may take 24,950 tokens.
  const system = "s".repeat(300);
  const messages = [human(30_000), human(10_000), human(10_000), human(10_000)];
  expect(budget(100_000, 50, system, messages).keep(messages, false)).toBe(2);
  const uneven = [human(15_000), human(30_000), human(1_000), human(1_000)];
  expect(budget(100_000, 50, system, uneven).keep(uneven, false)).toBe(2);
});

it("keeps a turn of up to 40 messages verbatim from the student's question", () => {
  const steps = Array.from({ length: 39 }, () => new AIMessage("a".repeat(30)));
  const turn = [human(1), human(1), ...steps];
  expect(budget(100, 20, "", turn).keep(turn, false)).toBe(1);
  const longer = [...turn, new AIMessage("a".repeat(30))];
  expect(budget(100, 20, "", longer).keep(longer, false)).toBe(41);
  expect(budget(100, 20, "", turn).keep(turn, true)).toBe(40);
});

it("never starts the tail inside a tool batch, nor before the first message", () => {
  const results = [
    new ToolMessage({ content: "first", tool_call_id: "a" }),
    new ToolMessage({ content: "second", tool_call_id: "b" }),
  ];
  expect(budget(100, 20, "", results).keep(results, true)).toBe(0);
});
