import type { InferenceProviderRequest } from "@marea/plugin-api";
import { describe, expect, it } from "vitest";

import { ModelGatewayService } from "../../apps/teacher-server/src/model-gateway/model-gateway-service.js";
import { collect, unusedTool } from "../../packages/deepagents-adapter/src/adapter.fixture.js";
import { createInMemoryCheckpointForTest } from "../../packages/deepagents-adapter/src/checkpoint.boundary.js";
import { requestIds } from "../../packages/deepagents-adapter/src/gateway-model.fixture.js";
import {
  createAgentRuntime,
  createMareaGatewayModel,
} from "../../packages/deepagents-adapter/src/upstream.boundary.js";
import type {
  ChatCompletionsHttpPort,
  ChatCompletionsHttpRequest,
  ChatCompletionsHttpResponse,
} from "../../packages/openai-compatible-inference/src/contracts.js";
import {
  httpResponse,
  sse,
} from "../../packages/openai-compatible-inference/src/openai-compatible.fixture.js";
import { createOpenRouterProviderWith } from "../../plugins/inference/openrouter/src/provider.js";

/** OpenRouter answering each HTTP request with the next scripted response. */
class ScriptedOpenRouter implements ChatCompletionsHttpPort {
  readonly bodies: InferenceProviderRequest[] = [];

  constructor(private readonly responses: (() => ChatCompletionsHttpResponse)[]) {}

  send(request: ChatCompletionsHttpRequest): Promise<ChatCompletionsHttpResponse> {
    this.bodies.push(request.body);
    const next = this.responses.shift();
    if (next === undefined) throw new Error("No scripted OpenRouter response remains.");
    return Promise.resolve(next());
  }
}

const answer = (text: string) => () =>
  httpResponse(
    sse(
      JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: "stop" }] }),
      JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } }),
    ),
  );

/** OpenRouter's structured HTTP 400, with the typed reason in the error metadata. */
const refusal = (errorType: string) => () =>
  httpResponse(
    JSON.stringify({
      error: { code: 400, message: "Refused.", metadata: { error_type: errorType } },
    }),
    { status: 400 },
  );

/** The real provider behind the real gateway service, driving the client adapter. */
function session(http: ScriptedOpenRouter) {
  const service = new ModelGatewayService({
    clock: { now: () => "2026-12-02T10:00:00.000Z" },
    retry: { wait: () => Promise.resolve() },
    route: {
      provider: createOpenRouterProviderWith(
        { apiKey: "synthetic-key", endpoint: "https://openrouter.example/api" },
        http,
      ),
      upstreamModel: "synthetic/model",
    },
  });
  const agent = createAgentRuntime({
    model: createMareaGatewayModel({
      gateway: { stream: (request, signal) => service.stream(request, signal) },
      nextRequestId: requestIds(),
    }),
    checkpoint: createInMemoryCheckpointForTest(),
    approvalTool: unusedTool,
    systemPrompt: "Teach clearly.",
  });
  return (messageId: string, text: string) =>
    collect(agent.streamMessage({ sessionId: "s", messageId, text }, new AbortController().signal));
}

const lastUser = (body: InferenceProviderRequest | undefined) =>
  body?.messages.filter((message) => message.role === "user").at(-1)?.content;

describe("an OpenRouter context refusal reaching the student's agent", () => {
  it("compacts once and retries with the student's current question intact", async () => {
    const http = new ScriptedOpenRouter([
      answer("Respuesta uno."),
      refusal("context_length_exceeded"),
      answer("Resumen de la primera pregunta."),
      answer("Respuesta dos."),
    ]);
    const ask = session(http);
    await ask("m-1", "Primera pregunta");
    const events = await ask("m-2", "Segunda pregunta, con todo su detalle");

    expect(events.at(-1)).toEqual({ type: "turn-completed" });
    expect(events).toContainEqual({ type: "assistant-text-delta", text: "Respuesta dos." });
    const [, refused, summary, retried] = http.bodies;
    expect(lastUser(refused)).toBe("Segunda pregunta, con todo su detalle");
    // One summary request, without tools, then the retry.
    expect(summary?.tools).toEqual([]);
    expect(http.bodies.filter((body) => body.tools.length === 0)).toHaveLength(1);
    expect(lastUser(retried)).toBe("Segunda pregunta, con todo su detalle");
    expect(retried?.messages.some((message) => message.content.includes("Resumen de la"))).toBe(
      true,
    );
    expect(http.bodies).toHaveLength(4);
  });

  it("neither compacts nor retries another HTTP 400", async () => {
    const http = new ScriptedOpenRouter([answer("Respuesta uno."), refusal("invalid_request")]);
    const ask = session(http);
    await ask("m-1", "Primera pregunta");
    await expect(ask("m-2", "Segunda pregunta")).rejects.toThrow();
    expect(http.bodies).toHaveLength(2);
  });
});
