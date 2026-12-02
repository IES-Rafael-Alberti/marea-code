import { AIMessage, type BaseMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { expect, it } from "vitest";

import { compactionBudget, SHORTENED_NOTE } from "./compaction-budget.boundary.js";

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

const result = (text: string, id: string, name?: string) =>
  new ToolMessage({ content: text, tool_call_id: id, ...(name === undefined ? {} : { name }) });
const call = (id: string) =>
  new AIMessage({ content: "", tool_calls: [{ id, name: "marea_read_project", args: {} }] });

it("leaves a request that fits untouched, results included", () => {
  // Threshold 50,000; the question and the result take exactly that.
  const messages = [human(10), call("a"), result("x".repeat(3 * 49_990 - 66), "a")];
  const sent = budget(100_000, 50, "", messages).fit(messages);
  expect(sent).toEqual(messages);
  expect(sent.every((message, index) => message === messages[index])).toBe(true);
});

it("shares the room among the turn's results, shortening only the largest ones", () => {
  // Threshold 20,000 less an 18,000-token system prompt and an older 1,000-token result: the
  // turn's 400- and 1,001-token results share what remains.
  const system = "s".repeat(3 * 18_000);
  const small = result("a".repeat(1_200), "a", "marea_read_project");
  const large = result(`${"b".repeat(1_500)}${"c".repeat(1_503)}`, "b");
  const older = result("o".repeat(3_000), "old");
  const messages = [human(1), call("old"), older, human(1), call("a"), small, call("b"), large];
  const shared = budget(100_000, 20, system, messages);
  const sent = shared.fit(messages);
  expect(sent[2]).toBe(older);
  expect(sent[5]).toBe(small);
  expect(sent[7]).not.toBe(large);
});

it("keeps head and tail around the note, with the call identity and name", () => {
  // Threshold 20,000 less an 18,000-token system prompt and the other messages.
  const system = "s".repeat(3 * 18_000);
  const text = `${"h".repeat(4_500)}${"t".repeat(4_500)}`;
  const messages = [human(1), call("r"), result(text, "r", "marea_read_project")];
  const others = 1 + Math.ceil(JSON.stringify(call("r").tool_calls).length / 3);
  const room = 2_000 - others;
  const [, , sent] = budget(100_000, 20, system, messages).fit(messages);
  const kept = Math.floor((9_000 * room) / 3_000) - SHORTENED_NOTE.length;
  expect(sent?.text).toBe(
    `${"h".repeat(Math.ceil(kept / 2))}${SHORTENED_NOTE}${"t".repeat(Math.floor(kept / 2))}`,
  );
  expect(ToolMessage.isInstance(sent) && [sent.tool_call_id, sent.name]).toEqual([
    "r",
    "marea_read_project",
  ]);
  const anonymous = [human(1), call("r"), result(text, "r")];
  const [, , bare] = budget(100_000, 20, system, anonymous).fit(anonymous);
  expect(ToolMessage.isInstance(bare) && bare.name).toBeUndefined();
});

it("keeps a result exactly at the shared cap whole", () => {
  // Two results of 400 and 401 tokens share 800: the first fits its cap of 400 exactly.
  const system = "s".repeat(3 * 19_000);
  const first = result("a".repeat(1_200), "a");
  const second = result("b".repeat(1_203), "b");
  const messages = [human(1), call("a"), first, call("b"), second];
  const others = 1 + 2 * Math.ceil(JSON.stringify(call("a").tool_calls).length / 3);
  const room = 1_000 - others;
  const sent = budget(100_000, 20, system, messages).fit(messages);
  expect(room).toBeGreaterThan(800);
  expect(sent[2]).toBe(first);
});

it("sizes summary requests and checks the materials against a reported window only", () => {
  expect(budget(16_000, 60, "", []).summaryTokens).toBe(16_000 - 12_288);
  // Materials plus the 4,096 framing tokens every request takes, output aside.
  const materials = "s".repeat(3 * (16_000 - 4_096));
  expect(budget(16_000, 60, materials, []).materialsExceed).toBe(false);
  expect(budget(16_000, 60, `${materials}sss`, []).materialsExceed).toBe(true);
  // The default window is only an assumption: it never establishes oversized materials.
  const assumed = compactionBudget({}, "s".repeat(3 * 300_000), []);
  expect(assumed.materialsExceed).toBe(false);
  // A window learned from a refusal replaces the reported one for sizing, not for materials.
  const learned = compactionBudget({ contextWindowTokens: () => 256_000 }, materials, [], 20_000);
  expect(learned.summaryTokens).toBe(20_000 - 12_288);
  expect(learned.materialsExceed).toBe(false);
  expect(learned.estimate([human(10), human(5)])).toBe(15 + 11_904 + 12_288);
});

it("keeps the newest messages up to exactly the room", () => {
  // Threshold 50,000, system 100: the room is 24,950.
  const system = "s".repeat(300);
  const messages = [human(100), human(14_950), human(10_000)];
  expect(budget(100_000, 50, system, messages).keep(messages, false)).toBe(1);
});

/** A turn of results only, leaving exactly `room` tokens to share (threshold 20,000). */
function shareTurn(room: number, ...results: ToolMessage[]) {
  const messages = [human(1), ...results];
  return budget(100_000, 20, "s".repeat(3 * (20_000 - 1 - room)), messages).fit(messages);
}

it("gives the last share of the room to the largest results, smallest first", () => {
  const small = result("a".repeat(1_200), "a");
  const large = result("b".repeat(1_350), "b");
  // 400 tokens fit half of 801; the 450-token result gets the remaining 401.
  const sent = shareTurn(801, large, small);
  expect(sent[2]).toBe(small);
  expect(sent[1]?.text).toHaveLength(Math.floor((1_350 * 401) / 450));
});

it("keeps a result exactly at its share and shortens every result over it", () => {
  const atShare = result("b".repeat(1_203), "b");
  const exact = shareTurn(801, result("a".repeat(1_200), "a"), atShare);
  expect(exact[2]).toBe(atShare);
  const both = shareTurn(800, result("a".repeat(3_000), "a"), result("b".repeat(3_000), "b"));
  for (const sent of both.slice(1)) expect(sent.text).toHaveLength(1_200);
  const three = shareTurn(
    900,
    result("a".repeat(300), "a"),
    result("b".repeat(3_000), "b"),
    result("c".repeat(3_000), "c"),
  );
  expect(three.map((sent) => sent.text.length)).toEqual([3, 300, 1_200, 1_200]);
});
