import { AIMessage, type BaseMessage, HumanMessage, SystemMessage } from "@langchain/core/messages";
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

/** Runs the middleware with a handler that answers each call in turn. */
async function call(messages: BaseMessage[], answers: (() => Promise<AIMessage>)[]) {
  const sent: BaseMessage[][] = [];
  const handler = vi.fn((request: { readonly messages: BaseMessage[] }) => {
    sent.push(request.messages);
    const next = answers.shift();
    if (next === undefined) throw new Error("No answer left.");
    return next();
  });
  const invoke = vi.fn(() => Promise.resolve("Synthetic summary."));
  const wrap = createCompactionMiddleware().wrapModelCall;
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
  const { invoke } = await call(conversation(), [() => Promise.reject(failure)]).catch(
    (error: unknown) => {
      expect(error).toBe(failure);
      return { invoke: undefined };
    },
  );
  expect(invoke).toBeUndefined();
});
