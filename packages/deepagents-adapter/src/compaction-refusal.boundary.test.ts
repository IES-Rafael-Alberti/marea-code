import {
  AIMessage,
  type BaseMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from "@langchain/core/messages";
import { Command } from "@langchain/langgraph";
import { expect, it, vi } from "vitest";

import { createCompactionMiddleware } from "./compaction.boundary.js";
import { ModelStreamError } from "./contracts.js";

const refusal = () =>
  new Error("middleware failed", {
    cause: new ModelStreamError({
      code: "context-exceeded",
      message: "The complete session exceeds the model context.",
      retryable: false,
    }),
  });

const summaries: ReturnType<typeof vi.fn>[] = [];

/** Runs the middleware with a handler that answers each call in turn. */
async function call(
  messages: BaseMessage[],
  answers: (() => Promise<AIMessage>)[],
  options: Parameters<typeof createCompactionMiddleware>[0] = {},
) {
  const sent: BaseMessage[][] = [];
  const handler = vi.fn((request: { readonly messages: BaseMessage[] }) => {
    sent.push(request.messages);
    const next = answers.shift();
    if (next === undefined) throw new Error("No answer left.");
    return next();
  });
  const invoke = vi.fn(() => Promise.resolve("Synthetic summary."));
  summaries.push(invoke);
  const wrap = createCompactionMiddleware(options).wrapModelCall;
  if (wrap === undefined) throw new Error("Compaction must wrap model calls.");
  const request = {
    messages,
    systemMessage: new SystemMessage("Teach."),
    model: { invoke },
    state: { messages },
  };
  const result = await wrap(request as never, handler as never);
  return { result, sent, invoke };
}

const conversation = () => [
  new HumanMessage("first question"),
  new AIMessage("first answer"),
  new HumanMessage("second question"),
];

it("compacts keeping only the last message and retries once when the server refuses the context", async () => {
  const { result, sent, invoke } = await call(conversation(), [
    () => Promise.reject(refusal()),
    () => Promise.resolve(new AIMessage("reply")),
  ]);
  expect(invoke).toHaveBeenCalledOnce();
  expect(sent).toHaveLength(2);
  expect(sent[1]?.map((message) => message.text.slice(0, 7))).toEqual(["Summary", "second "]);
  expect(result).toBeInstanceOf(Command);
});

it("rethrows the refusal when nothing older can be summarized", async () => {
  const failure = refusal();
  await expect(
    call([new HumanMessage("only question")], [() => Promise.reject(failure)]),
  ).rejects.toBe(failure);
});

it("rethrows any other failure without compacting", async () => {
  const failure = new Error("network down");
  await expect(call(conversation(), [() => Promise.reject(failure)])).rejects.toBe(failure);
  expect(summaries.at(-1)).not.toHaveBeenCalled();
});

it("shortens a 150,000-character result of the turn in progress on a 48,000-token model", async () => {
  const result = new ToolMessage({
    content: `${"a".repeat(75_000)}${"z".repeat(75_000)}`,
    tool_call_id: "read-1",
    name: "marea_read_project",
  });
  const turn = [
    new HumanMessage("¿Qué hace app.py?"),
    new AIMessage({
      content: "",
      tool_calls: [{ id: "read-1", name: "marea_read_project", args: { path: "app.py" } }],
    }),
    result,
  ];
  const { sent, invoke } = await call(turn, [() => Promise.resolve(new AIMessage("reply"))], {
    contextWindowTokens: () => 48_000,
  });
  expect(invoke).not.toHaveBeenCalled();
  const shortened = sent[0]?.[2];
  expect(ToolMessage.isInstance(shortened) && shortened.tool_call_id).toBe("read-1");
  expect(shortened?.text).toMatch(
    /^a+\n\[recortado: el fichero es demasiado grande para el contexto\]\nz+$/u,
  );
  // 60% of 48,000 tokens, three characters each, less the question and the call.
  expect(shortened?.text.length).toBeGreaterThan(80_000);
  expect(shortened?.text.length).toBeLessThan(86_400);
  expect(result.text).toHaveLength(150_000);
});
