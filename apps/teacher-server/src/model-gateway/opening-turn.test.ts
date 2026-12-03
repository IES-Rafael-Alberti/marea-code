import type { InferenceMessage } from "@marea/plugin-api";
import { expect, it } from "vitest";

import { withOpeningTurn } from "./opening-turn.js";

const system = (content: string): InferenceMessage => ({ content, role: "system" });
const prompt = system("Teach.");
const startup = system("Open the session.");
const opening: InferenceMessage = { content: "/start", role: "user" };
const call: InferenceMessage = {
  content: "",
  role: "assistant",
  toolCalls: [{ arguments: { file_path: "/a.kt" }, callId: "call:1", name: "read_file" }],
};
const result: InferenceMessage = { content: "fun main()", role: "tool", toolCallId: "call:1" };
const question: InferenceMessage = { content: "¿Qué hago?", role: "user" };

it("ends a tutor opening with a user message", () => {
  expect(withOpeningTurn([prompt, startup])).toEqual([prompt, startup, opening]);
});

it("keeps the user message in the same place while the opening and the session continue", () => {
  expect(withOpeningTurn([prompt, startup, call, result])).toEqual([
    prompt,
    startup,
    opening,
    call,
    result,
  ]);
  expect(withOpeningTurn([prompt, startup, call, result, question])).toEqual([
    prompt,
    startup,
    opening,
    call,
    result,
    question,
  ]);
});

it("leaves a conversation the student started as it is", () => {
  expect(withOpeningTurn([prompt, question, call, result])).toEqual([
    prompt,
    question,
    call,
    result,
  ]);
  expect(withOpeningTurn([question])).toEqual([question]);
});
