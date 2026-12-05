import { STARTUP_MESSAGE_ID } from "@marea/protocol";
import { describe, expect, it } from "vitest";

import { collect, signal, unusedTool } from "./adapter.fixture.js";
import { createInMemoryCheckpointForTest, discardSession } from "./checkpoint.boundary.js";
import type { RestoredTurn } from "./contracts.js";
import {
  partialTextFailureResponse,
  requestIds,
  ScriptedGateway,
  textResponse,
  type GatewayScript,
} from "./gateway-model.fixture.js";
import { restoredMessages } from "./restored-conversation.boundary.js";
import { createAgentRuntime, createMareaGatewayModel } from "./upstream.boundary.js";

const TURNS: readonly RestoredTurn[] = [
  {
    kind: "startup",
    messageId: STARTUP_MESSAGE_ID,
    text: "Introduce yourself.",
    reply: [{ type: "text", text: "Welcome." }],
  },
  {
    messageId: "message:one",
    text: "What does my program do?",
    reply: [
      { type: "text", text: "Let me " },
      { type: "text", text: "look." },
      {
        type: "tool",
        name: "marea_read_project",
        arguments: { path: "main.py" },
        result: "print('hello')",
      },
      { type: "tool", name: "execute", arguments: { command: "python main.py" }, result: "" },
      { type: "text", text: "It greets you." },
    ],
  },
  {
    messageId: "message:two",
    text: "Write a note",
    reply: [
      {
        type: "tool",
        name: "write_file",
        arguments: { path: "note.md", content: "Hello" },
        result: "created",
      },
    ],
  },
  { messageId: "message:failed", text: "Are you there?", reply: [] },
];
const NOTE = /^The conversation above was restored.*read a file again before you rely/u;

function setup(restoredTurns: readonly RestoredTurn[] | undefined, ...scripts: GatewayScript[]) {
  const gateway = new ScriptedGateway(...scripts);
  const checkpoint = createInMemoryCheckpointForTest();
  const runtime = createAgentRuntime({
    model: createMareaGatewayModel({ gateway, nextRequestId: requestIds() }),
    checkpoint,
    approvalTool: unusedTool,
    systemPrompt: "Teach clearly.",
    restoredTurns,
  });
  const ask = (messageId: string, text: string) =>
    collect(runtime.streamMessage({ sessionId: "run", messageId, text }, signal()));
  /** What the model was sent after its own instructions. */
  const sent = (request: number) => gateway.requests[request]?.messages.slice(1);
  return { ask, checkpoint, gateway, runtime, sent };
}

describe("a conversation restored from the session record", () => {
  it("gives the tutor everything that was said and done, and a warning about the files", async () => {
    const { ask, sent } = setup(TURNS, textResponse("Yes."), textResponse("Sure."));
    await ask("message:new", "Can we go on?");
    const restored = [
      { role: "system", content: "Introduce yourself." },
      { role: "assistant", content: "Welcome.", toolCalls: [] },
      { role: "student", content: "What does my program do?" },
      {
        role: "assistant",
        content: "Let me look.",
        toolCalls: [
          { callId: "r00000001", tool: "read_file", arguments: { file_path: "main.py" } },
        ],
      },
      { role: "tool", callId: "r00000001", tool: "read_file", content: "print('hello')" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          { callId: "r00000002", tool: "execute", arguments: { command: "python main.py" } },
        ],
      },
      {
        role: "tool",
        callId: "r00000002",
        tool: "execute",
        content: "(The tool returned no output.)",
      },
      { role: "assistant", content: "It greets you.", toolCalls: [] },
      { role: "student", content: "Write a note" },
      {
        role: "assistant",
        content: "",
        toolCalls: [
          {
            callId: "r00000003",
            tool: "write_file",
            arguments: { file_path: "note.md", content: "Hello" },
          },
        ],
      },
      { role: "tool", callId: "r00000003", tool: "write_file", content: "created" },
      { role: "student", content: "Are you there?" },
      { role: "system", content: expect.stringMatching(NOTE) as string },
      { role: "student", content: "Can we go on?" },
    ];
    expect(sent(0)).toEqual(restored);

    // From now on this computer has the conversation itself, so it is not restored twice.
    await ask("message:later", "And now?");
    expect(sent(1)).toEqual([
      ...restored,
      { role: "assistant", content: "Yes.", toolCalls: [] },
      { role: "student", content: "And now?" },
    ]);
  });

  it("does not repeat the question that is being asked again, nor one that failed here", async () => {
    const { ask, sent } = setup(
      TURNS.slice(3),
      partialTextFailureResponse(),
      textResponse("Here I am."),
    );
    await expect(ask("message:failed", "Are you there?")).rejects.toThrow();
    expect(sent(0)).toEqual([{ role: "student", content: "Are you there?" }]);
    await ask("message:new", "Hello?");
    expect(sent(1)).toEqual([
      { role: "student", content: "Are you there?" },
      { role: "student", content: "Hello?" },
    ]);
  });

  it("asks the question again after the warning, not before", async () => {
    const { ask, sent } = setup(TURNS, textResponse("Here I am."));
    await ask("message:failed", "Are you there?");
    expect(sent(0)?.slice(-3)).toMatchObject([
      { role: "tool", callId: "r00000003" },
      { role: "system", content: expect.stringMatching(NOTE) as string },
      { role: "student", content: "Are you there?" },
    ]);
  });

  it("remembers nothing that the tutor did not say", () => {
    const messages = restoredMessages(TURNS.slice(2), "message:new");
    expect(messages.map((message) => message.type)).toEqual([
      "human",
      "ai",
      "tool",
      "human",
      "system",
    ]);
    expect(messages.at(-1)?.id).toBe("marea:restored");
    expect(messages[1]).toMatchObject({ tool_calls: [{ type: "tool_call", id: "r00000001" }] });
  });

  it("starts empty without a record, and again once the session is discarded", async () => {
    const { ask, checkpoint, sent } = setup(undefined, textResponse("One."), textResponse("Two."));
    await ask("message:one", "First");
    await discardSession(checkpoint, "run");
    await ask("message:two", "Second");
    expect(sent(1)).toEqual([{ role: "student", content: "Second" }]);
    await expect(discardSession({ kind: "marea-agent-checkpoint" }, "run")).rejects.toMatchObject({
      code: "invalid-runtime-dependency",
    });
  });
});
