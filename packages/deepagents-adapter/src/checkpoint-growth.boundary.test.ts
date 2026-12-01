import { statSync } from "node:fs";
import { join } from "node:path";

import type { ModelGatewayRequest } from "@marea/protocol";
import { expect, it } from "vitest";

import { collect, signal, unusedTool, useTemporaryDirectories } from "./adapter.fixture.js";
import { createLocalCheckpoint } from "./checkpoint.boundary.js";
import {
  gatewayChunk,
  requestIds,
  ScriptedGateway,
  streamOf,
  textResponse,
  type GatewayScript,
} from "./gateway-model.fixture.js";
import { createAgentRuntime, createMareaGatewayModel } from "./upstream.boundary.js";

const temporary = useTemporaryDirectories("marea-checkpoint-growth-");
const FILE = "print('hola')\n".repeat(430);
const ANSWER = "Explicación de unos 600 caracteres. ".repeat(16);

/** Each turn reads a file of about 6 KB, as a student module, and then answers. */
function oneReadPerTurn(): ScriptedGateway {
  let call = 0;
  const step: GatewayScript = (request: ModelGatewayRequest, streamSignal) => {
    if (request.tools.length === 0) return textResponse("Summary.")(request, streamSignal);
    if (request.messages.at(-1)?.role === "tool")
      return textResponse(ANSWER)(request, streamSignal);
    call += 1;
    const read = { path: `module-${String(call)}.py` };
    const usage = { inputTokens: 8, outputTokens: 2 };
    return streamOf([
      gatewayChunk(request, 0, "started"),
      gatewayChunk(request, 1, "tool-call", {
        tool: "marea_read_project",
        callId: `growth-${String(call)}`,
        arguments: read,
      }),
      gatewayChunk(request, 2, "completed", { usage, finishReason: "tool-call" }),
    ]);
  };
  return new ScriptedGateway(...Array.from({ length: 200 }, () => step));
}

// Every step of every turn kept a copy of the whole conversation, so the store grew with the
// square of the session: past 64 MiB it was set aside on the next start and the tutor forgot it.
it(
  "keeps the durable checkpoint proportional to the conversation",
  { timeout: 120_000 },
  async () => {
    const storageDirectory = temporary();
    const projectDirectory = temporary();
    const runtime = createAgentRuntime({
      model: createMareaGatewayModel({ gateway: oneReadPerTurn(), nextRequestId: requestIds() }),
      checkpoint: createLocalCheckpoint({ storageDirectory, projectDirectory }),
      approvalTool: unusedTool,
      systemPrompt: "Teach clearly.",
      readOnlyTools: [
        {
          name: "marea_read_project",
          description: "Read a synthetic project file.",
          execute: () => Promise.resolve(FILE),
        },
      ],
    });
    const turns = 25;
    for (let turn = 1; turn <= turns; turn += 1) {
      const events = await collect(
        runtime.streamMessage(
          {
            sessionId: "class",
            messageId: `turn-${String(turn)}`,
            text: `Pregunta ${String(turn)}`,
          },
          signal(),
        ),
      );
      expect(events.at(-1)).toEqual({ type: "turn-completed" });
    }
    const conversation = turns * (FILE.length + ANSWER.length);
    expect(statSync(join(storageDirectory, "checkpoints.bin")).size).toBeLessThan(4 * conversation);
    // Restarting opens the same session, which still remembers its first turn.
    const reopened = createAgentRuntime({
      model: createMareaGatewayModel({
        gateway: new ScriptedGateway((request, streamSignal) => {
          expect(JSON.stringify(request.messages)).toContain("Pregunta 1");
          return textResponse("Sí.")(request, streamSignal);
        }),
        nextRequestId: requestIds(),
      }),
      checkpoint: createLocalCheckpoint({ storageDirectory, projectDirectory }),
      approvalTool: unusedTool,
      systemPrompt: "Teach clearly.",
    });
    const events = await collect(
      reopened.streamMessage({ sessionId: "class", messageId: "after", text: "¿Y?" }, signal()),
    );
    expect(events.at(-1)).toEqual({ type: "turn-completed" });
  },
);
