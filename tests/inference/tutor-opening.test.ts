import type { InferenceProviderRequest } from "@marea/plugin-api";
import { STARTUP_MESSAGE_ID, type ModelGatewayRequest } from "@marea/protocol";
import { expect, it } from "vitest";

import { ModelGatewayService } from "../../apps/teacher-server/src/model-gateway/model-gateway-service.js";
import { collect, unusedTool } from "../../packages/deepagents-adapter/src/adapter.fixture.js";
import { createInMemoryCheckpointForTest } from "../../packages/deepagents-adapter/src/checkpoint.boundary.js";
import { requestIds } from "../../packages/deepagents-adapter/src/gateway-model.fixture.js";
import {
  createAgentRuntime,
  createMareaGatewayModel,
} from "../../packages/deepagents-adapter/src/upstream.boundary.js";
import {
  httpResponse,
  sse,
} from "../../packages/openai-compatible-inference/src/openai-compatible.fixture.js";
import { createOpenRouterProviderWith } from "../../plugins/inference/openrouter/src/provider.js";

const roles = (request: InferenceProviderRequest | ModelGatewayRequest | undefined) =>
  request?.messages.map(({ content, role }) => `${role}: ${content}`);

it("opens the tutor with a user message that only the provider receives", async () => {
  const fromStudent: ModelGatewayRequest[] = [];
  const toProvider: InferenceProviderRequest[] = [];
  const service = new ModelGatewayService({
    clock: { now: () => "2026-12-03T10:00:00.000Z" },
    retry: { wait: () => Promise.resolve() },
    route: {
      provider: createOpenRouterProviderWith(
        { apiKey: "synthetic-key", endpoint: "https://openrouter.example/api" },
        {
          send: ({ body }) => {
            toProvider.push(body);
            const delta = { content: `Respuesta ${String(toProvider.length)}.` };
            return Promise.resolve(
              httpResponse(
                sse(
                  JSON.stringify({ choices: [{ index: 0, delta, finish_reason: "stop" }] }),
                  JSON.stringify({
                    choices: [],
                    usage: { prompt_tokens: 9, completion_tokens: 2 },
                  }),
                ),
              ),
            );
          },
        },
      ),
      upstreamModel: "synthetic/model",
    },
  });
  const shared = {
    approvalTool: unusedTool,
    checkpoint: createInMemoryCheckpointForTest(),
    model: createMareaGatewayModel({
      gateway: {
        stream: (request, signal) => {
          fromStudent.push(request);
          return service.stream(request, signal);
        },
      },
      nextRequestId: requestIds(),
    }),
    systemPrompt: "Teach clearly.",
  };
  const { signal } = new AbortController();

  // As in the student client: a read-only opening, then the conversation on the same thread.
  await collect(
    createAgentRuntime({ ...shared, readOnly: true }).streamMessage(
      {
        kind: "startup",
        messageId: STARTUP_MESSAGE_ID,
        sessionId: "s",
        text: "Propose an exercise.",
      },
      signal,
    ),
  );
  await collect(
    createAgentRuntime(shared).streamMessage(
      { messageId: "m-1", sessionId: "s", text: "¿Por dónde empiezo?" },
      signal,
    ),
  );

  expect(roles(toProvider[0])?.slice(1)).toEqual(["system: Propose an exercise.", "user: /start"]);
  expect(roles(toProvider[1])?.slice(1)).toEqual([
    "system: Propose an exercise.",
    "user: /start",
    "assistant: Respuesta 1.",
    "user: ¿Por dónde empiezo?",
  ]);
  expect(JSON.stringify(fromStudent)).not.toContain("/start");
});
