import { HumanMessage } from "@langchain/core/messages";
import { estimateTokens } from "@marea/plugin-api";
import type { ModelGatewayRequest } from "@marea/protocol";
import { describe, expect, it } from "vitest";

import { collect, signal, unusedTool } from "./adapter.fixture.js";
import { createInMemoryCheckpointForTest } from "./checkpoint.boundary.js";
import { MareaGatewayChatModel } from "./gateway-model.boundary.js";
import {
  gatewayChunk,
  requestIds,
  ScriptedGateway,
  streamOf,
  textResponse,
  type GatewayScript,
} from "./gateway-model.fixture.js";
import { createAgentRuntime, createMareaGatewayModel } from "./upstream.boundary.js";

/** The OpenRouter admission rule: shared estimate, framing and the default output reserve. */
function admitted(request: ModelGatewayRequest, window: number): boolean {
  const input = estimateTokens(
    JSON.stringify({ messages: request.messages, tools: request.tools }),
  );
  return input + 4096 + 8192 <= window;
}

/** A ~20 KB Python file with Spanish comments; accents take two UTF-8 bytes. */
const FILE = "# Función que calcula el área\nprint('año')\n".repeat(450);

/** One read of the student's file per question, then an answer, on a `window`-token model. */
function tutor(window: number, reportWindow: boolean): ScriptedGateway {
  let call = 0;
  const usage = {
    inputTokens: 4,
    outputTokens: 1,
    ...(reportWindow ? { contextWindowTokens: window } : {}),
  };
  const step: GatewayScript = (request, streamSignal) => {
    if (!admitted(request, window))
      return streamOf([
        gatewayChunk(request, 0, "started"),
        gatewayChunk(request, 1, "failed", {
          code: "context-exceeded",
          message: "The complete session exceeds the model context.",
          retryable: false,
        }),
      ]);
    if (request.tools.length === 0) return textResponse("Resumen.")(request, streamSignal);
    const answering = request.messages.at(-1)?.role === "tool";
    call += 1;
    return streamOf([
      gatewayChunk(request, 0, "started"),
      answering
        ? gatewayChunk(request, 1, "text-delta", { delta: "Mira la línea 12." })
        : gatewayChunk(request, 1, "tool-call", {
            callId: `read-${String(call)}`,
            tool: "marea_read_project",
            arguments: { path: "src/app.py" },
          }),
      gatewayChunk(request, 2, "completed", {
        finishReason: answering ? "stop" : "tool-call",
        usage,
      }),
    ]);
  };
  return new ScriptedGateway(...Array.from({ length: 200 }, () => step));
}

function runtime(gateway: ScriptedGateway, compactionPercent?: number) {
  return createAgentRuntime({
    model: createMareaGatewayModel({ gateway, nextRequestId: requestIds() }),
    checkpoint: createInMemoryCheckpointForTest(),
    approvalTool: unusedTool,
    systemPrompt: "Teach clearly. ".repeat(600),
    ...(compactionPercent === undefined ? {} : { compactionPercent }),
    readOnlyTools: [
      {
        name: "marea_read_project",
        description: "Read a project file.",
        execute: () => Promise.resolve(FILE),
      },
    ],
  });
}

async function ask(agent: ReturnType<typeof runtime>, turns: number): Promise<void> {
  for (let n = 1; n <= turns; n += 1) {
    const events = await collect(
      agent.streamMessage(
        { sessionId: "s", messageId: `m-${String(n)}`, text: `Pregunta ${String(n)}` },
        signal(),
      ),
    );
    expect(events.at(-1)).toEqual({ type: "turn-completed" });
  }
}

const summaries = (gateway: ScriptedGateway) =>
  gateway.requests.filter((request) => request.tools.length === 0).length;

describe("sessions bounded by the model context", { timeout: 120_000 }, () => {
  it("compacts by size before the reported window fills, far below 160 messages", async () => {
    const gateway = tutor(48_000, true);
    await ask(runtime(gateway), 12);
    expect(summaries(gateway)).toBeGreaterThan(0);
    const turns = gateway.requests.filter((request) => request.tools.length > 0);
    expect(turns.every((request) => request.messages.length < 40)).toBe(true);
    expect(turns.every((request) => admitted(request, 48_000))).toBe(true);
  });

  it("compacts earlier with a lower teacher percentage", async () => {
    const early = tutor(48_000, true);
    await ask(runtime(early, 20), 4);
    const late = tutor(48_000, true);
    await ask(runtime(late, 90), 4);
    expect(summaries(early)).toBeGreaterThan(summaries(late));
  });

  it("compacts and retries when the server refuses the context it did not report", async () => {
    // The server never reports the window: the default 256,000 tokens hides the real 40,000.
    const gateway = tutor(40_000, false);
    await ask(runtime(gateway), 8);
    expect(summaries(gateway)).toBeGreaterThan(0);
  });
});

/** A long answer (~80,000 characters) in deltas, as the server splits it. */
const longAnswer: GatewayScript = (request) =>
  streamOf([
    gatewayChunk(request, 0, "started"),
    ...[1, 2, 3, 4, 5].map((n) =>
      gatewayChunk(request, n, "text-delta", { delta: "Explicación detallada. ".repeat(700) }),
    ),
    gatewayChunk(request, 6, "completed", {
      finishReason: "stop",
      usage: { inputTokens: 10, outputTokens: 20_000 },
    }),
  ]);

it("keeps a session usable after an answer longer than 65,536 characters", async () => {
  const gateway = new ScriptedGateway(longAnswer, textResponse("Vale."));
  const agent = createAgentRuntime({
    model: createMareaGatewayModel({ gateway, nextRequestId: requestIds() }),
    checkpoint: createInMemoryCheckpointForTest(),
    approvalTool: unusedTool,
    systemPrompt: "Teach clearly.",
  });
  for (const [index, text] of ["Explícamelo todo", "Gracias"].entries()) {
    const events = await collect(
      agent.streamMessage({ sessionId: "s", messageId: `m-${String(index)}`, text }, signal()),
    );
    expect(events.at(-1)).toEqual({ type: "turn-completed" });
  }
  expect(gateway.requests[1]?.messages.some((message) => message.content.length > 65_536)).toBe(
    true,
  );
});

it("remembers the context window the server last reported", async () => {
  const reported = (contextWindowTokens?: number) => (request: ModelGatewayRequest) =>
    streamOf([
      gatewayChunk(request, 0, "started"),
      gatewayChunk(request, 1, "text-delta", { delta: "ok" }),
      gatewayChunk(request, 2, "completed", {
        finishReason: "stop",
        usage: {
          inputTokens: 1,
          outputTokens: 1,
          ...(contextWindowTokens === undefined ? {} : { contextWindowTokens }),
        },
      }),
    ]);
  const gateway = new ScriptedGateway(reported(), reported(128_000), reported());
  const model = new MareaGatewayChatModel({ gateway, nextRequestId: requestIds() });
  await model.invoke([new HumanMessage("hello")]);
  expect(model.contextWindowTokens).toBeUndefined();
  await model.invoke([new HumanMessage("hello")]);
  expect(model.contextWindowTokens).toBe(128_000);
  await model.invoke([new HumanMessage("hello")]);
  expect(model.contextWindowTokens).toBe(128_000);
});
