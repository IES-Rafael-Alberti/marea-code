import { expect, it, vi } from "vitest";

import { FixtureAgent, createFixtureController } from "./student.fixture.js";

class ForgettingAgent extends FixtureAgent {
  readonly forgetRun = vi.fn(() => Promise.resolve());
}

it("forgets the tutor's memory of a run once it is closed", async () => {
  const agent = new ForgettingAgent();
  const fixture = createFixtureController({ agent });
  await fixture.controller.start("Project One");
  expect(agent.forgetRun).not.toHaveBeenCalled();
  await fixture.controller.close();
  expect(agent.forgetRun).toHaveBeenCalledExactlyOnceWith("run:1");
  expect(fixture.state.state.run).toBeNull();
});

it("still closes the run when its memory cannot be forgotten", async () => {
  const agent = new ForgettingAgent();
  agent.forgetRun.mockRejectedValue(new Error("disk busy"));
  const fixture = createFixtureController({ agent });
  await fixture.controller.start("Project One");
  await expect(fixture.controller.close()).resolves.toBeUndefined();
  expect(fixture.state.state.run).toBeNull();
});
