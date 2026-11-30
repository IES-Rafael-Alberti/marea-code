/* eslint-disable @typescript-eslint/require-await -- Fixture streams yield without awaiting. */
// A review text longer than the protocol bound, as an interrupt stored before the adapter gave
// each tool a short one still carries, must not make the turn fail to save or deliver.
import { expect, it } from "vitest";

import type { AgentApprovalTurn, AgentEvent, AgentMessageTurn } from "./contracts.js";
import { BoundedStateStore } from "./bounded-state.fixture.js";
import { APPROVAL_ID, FixtureAgent, createFixtureController } from "./student.fixture.js";

const CONTENT = "console.log('hola');\n".repeat(200);
// The upstream default review text for a write: it embeds the whole file.
const SUMMARY = `Tool execution requires approval\n\nTool: marea_write_file\nArgs: ${JSON.stringify({ path: "main.js", content: CONTENT }, null, 2)}`;

class RealisticWriteAgent extends FixtureAgent {
  override async *streamMessage(turn: AgentMessageTurn): AsyncIterable<AgentEvent> {
    this.messageTurns.push(turn);
    yield { type: "assistant-text-delta", text: "Te propongo este fichero." };
    yield {
      type: "write-approval-required",
      approvalId: APPROVAL_ID,
      path: "main.js",
      content: CONTENT,
      summary: SUMMARY,
    };
  }

  override async *resumeApproval(turn: AgentApprovalTurn): AsyncIterable<AgentEvent> {
    this.approvalTurns.push(turn);
    yield { type: "turn-completed" };
  }
}

it("asks for and applies an ordinary 4 KiB write_file", async () => {
  expect(SUMMARY.length).toBeGreaterThan(2048);
  const state = new BoundedStateStore();
  const agent = new RealisticWriteAgent();
  const fixture = createFixtureController({ agent, state });
  await fixture.controller.start("Project One");
  await fixture.controller.sendMessage("message:w", "Crea main.js", new AbortController().signal);
  expect(fixture.workspace.calls).toMatchObject([{ content: CONTENT }]);
  const events = [...fixture.server.events.values()];
  const requested = events.find((event) => event.eventType === "approval-requested");
  expect(requested).toMatchObject({ summary: SUMMARY.slice(0, 2048) });
  // Recovery compares the stored summary with the recomputed one, so both carry the same bound.
  expect(agent.approvalTurns).toMatchObject([{ summary: SUMMARY.slice(0, 2048) }]);
});
