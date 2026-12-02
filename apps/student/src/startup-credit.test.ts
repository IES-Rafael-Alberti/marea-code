import { ModelStreamError, type AgentMessageTurn } from "@marea/deepagents-adapter";
import { expect, it } from "vitest";

import type { AgentEvent } from "./contracts.js";
import { createFixtureController } from "./student.fixture.js";
import { StartupFixtureAgent, StartupFixtureServer } from "./startup.fixture.js";

/** The school's provider account has no credit: OpenRouter refuses the startup with HTTP 402. */
class NoCreditStartupAgent extends StartupFixtureAgent {
  // eslint-disable-next-line require-yield -- The refusal comes before any output.
  override async *streamStartup(turn: Omit<AgentMessageTurn, "text">): AsyncIterable<AgentEvent> {
    await Promise.resolve();
    this.startups.push(turn);
    throw new ModelStreamError({
      code: "credit-exhausted",
      message: "The inference provider account has no credit left.",
      retryable: false,
    });
  }
}

it("keeps a startup refused for lack of credit recoverable, without retrying it", async () => {
  const agent = new NoCreditStartupAgent();
  const test = createFixtureController({ agent, server: new StartupFixtureServer() });
  await test.controller.start("Project One");

  await expect(test.controller.sendStartup(new AbortController().signal)).rejects.toThrow();

  expect(agent.startups).toHaveLength(1);
  expect(await test.controller.pendingTurn()).toMatchObject({
    kind: "startup",
    failure: { code: "credit-exhausted", kind: "request-failed", retryable: false },
  });
});
