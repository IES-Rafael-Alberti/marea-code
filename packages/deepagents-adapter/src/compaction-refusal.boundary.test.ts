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
  system = "Teach.",
  summary: () => Promise<string> = () => Promise.resolve("Synthetic summary."),
) {
  const sent: BaseMessage[][] = [];
  const handler = vi.fn((request: { readonly messages: BaseMessage[] }) => {
    sent.push(request.messages);
    const next = answers.shift();
    if (next === undefined) throw new Error("No answer left.");
    return next();
  });
  const invoke = vi.fn(summary);
  summaries.push(invoke);
  const wrap = createCompactionMiddleware(options).wrapModelCall;
  if (wrap === undefined) throw new Error("Compaction must wrap model calls.");
  const request = {
    messages,
    systemMessage: new SystemMessage(system),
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
  const reply = new AIMessage("reply");
  const {
    sent,
    invoke,
    result: answer,
  } = await call(turn, [() => Promise.resolve(reply)], {
    contextWindowTokens: () => 48_000,
  });
  expect(invoke).not.toHaveBeenCalled();
  // Nothing was summarized: the model's answer comes back as it is, with no state update.
  expect(answer).toBe(reply);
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

const fileTurn = () => [
  new HumanMessage("¿Qué hace app.py?"),
  new AIMessage({
    content: "",
    tool_calls: [{ id: "read-1", name: "marea_read_project", args: { path: "app.py" } }],
  }),
  new ToolMessage({ content: "a".repeat(150_000), tool_call_id: "read-1" }),
];

it("gives up after six refusals, each with a smaller request", async () => {
  const failure = refusal();
  const answers = Array.from({ length: 10 }, () => () => Promise.reject(failure));
  const { length } = answers;
  // The assumed 256,000-token window shrinks after every refusal, and so does the request.
  await expect(call(fileTurn(), answers)).rejects.toBe(failure);
  expect(length - answers.length).toBe(7);
});

it("stops without resending a refused request that cannot get smaller", async () => {
  const failure = refusal();
  const answers = [() => Promise.reject(failure), () => Promise.resolve(new AIMessage("never"))];
  await expect(
    call([new HumanMessage("x".repeat(600_000))], answers, { contextWindowTokens: () => 48_000 }),
  ).rejects.toBe(failure);
  expect(answers).toHaveLength(1);
});

it("rethrows another failure during recovery without retrying", async () => {
  const failure = new Error("network down");
  const answers = [() => Promise.reject(refusal()), () => Promise.reject(failure)];
  await expect(
    call(fileTurn(), [...answers, () => Promise.resolve(new AIMessage("never"))], {
      contextWindowTokens: () => 48_000,
    }),
  ).rejects.toBe(failure);
});

it("reports materials that cannot fit the reported window before any paid call", async () => {
  const answers = [() => Promise.resolve(new AIMessage("never"))];
  const outcome = call(
    conversation(),
    answers,
    { contextWindowTokens: () => 32_000 },
    "m".repeat(90_000),
  );
  await expect(outcome).rejects.toMatchObject({
    streamCode: "materials-exceed-context",
    streamRetryable: false,
    streamMessage:
      "The class materials alone exceed the model context. Ask your teacher to reduce them or select a model with a larger context.",
  });
  expect(answers).toHaveLength(1);
  expect(summaries.at(-1)).not.toHaveBeenCalled();
});

it("charges answered and refused summaries alike to one budget of eight calls", async () => {
  // 80 earlier messages, then a question whose turn read 19 files.
  const history = Array.from({ length: 80 }, (_, index) =>
    index % 2 === 0 ? new HumanMessage("q".repeat(2_000)) : new AIMessage("a".repeat(2_000)),
  );
  const reads = Array.from({ length: 19 }, (_, index) => [
    new AIMessage({
      content: "",
      tool_calls: [{ id: `read-${String(index)}`, name: "marea_read_project", args: {} }],
    }),
    new ToolMessage({ content: "f".repeat(6_000), tool_call_id: `read-${String(index)}` }),
  ]).flat();
  let answered = 0;
  const failure = refusal();
  // The first summaries are answered; from the seventh on, the model refuses them too.
  const summary = () => {
    answered += 1;
    return answered <= 6 ? Promise.resolve("Resumen.") : Promise.reject(refusal());
  };
  const answers = Array.from({ length: 10 }, () => () => Promise.reject(failure));
  await expect(
    call(
      [...history, new HumanMessage("¿Y ahora?"), ...reads],
      answers,
      { contextWindowTokens: () => 32_000 },
      "Teach.",
      summary,
    ),
  ).rejects.toBe(failure);
  expect(answered).toBeGreaterThan(6);
  // Answered summaries spend the budget too: refused ones cannot add a ninth call.
  expect(summaries.at(-1)?.mock.calls).toHaveLength(8);
});

it("lets the server decide on first turns whose window it never reported", async () => {
  // 800,000 characters exceed the default 256,000 tokens but fit a 1,000,000-token model.
  const reply = new AIMessage("reply");
  const { result } = await call(
    [new HumanMessage("¿Empezamos?")],
    [() => Promise.resolve(reply)],
    {},
    "m".repeat(800_000),
  );
  expect(result).toBe(reply);
});
