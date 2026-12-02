import { STARTUP_MESSAGE_ID, type CanonicalRunEvent } from "@marea/protocol";
import { describe, expect, it } from "vitest";

import { classifyTurnFailure } from "./turn-failure.boundary.js";
import { createFixtureController } from "./student.fixture.js";
import { StartupFixtureAgent, StartupFixtureServer } from "./startup.fixture.js";

const signal = () => new AbortController().signal;

/** The model tries to change the project during the read-only startup: a failure for good. */
async function failedStartup() {
  const agent = new StartupFixtureAgent();
  agent.write = true;
  const server = new StartupFixtureServer();
  const test = createFixtureController({ agent, server });
  await test.controller.start("Project One");
  let failure: Error | null = null;
  try {
    await test.controller.sendStartup(signal());
  } catch (error) {
    if (error instanceof Error) failure = error;
  }
  agent.write = false;
  return { ...test, agent, failure, server };
}

function startupStates(
  server: StartupFixtureServer,
  outbox: readonly { readonly value: CanonicalRunEvent }[] = [],
) {
  return [...server.events.values(), ...outbox.map((event) => event.value)].flatMap((event) =>
    event.eventType === "tutor-startup" ? [event.state] : [],
  );
}

describe("a tutor startup that failed for good", () => {
  it("explains that the tutor may only read the project", async () => {
    const { failure, controller } = await failedStartup();

    expect(classifyTurnFailure(failure)).toMatchObject({
      code: "startup.read-only",
      kind: "unexpected",
      retryable: false,
    });
    expect(await controller.pendingTurn()).toMatchObject({
      failure: { code: "startup.read-only", retryable: false },
      kind: "startup",
    });
  });

  it("lets the student's question start the conversation instead", async () => {
    const test = await failedStartup();

    await expect(
      test.controller.sendMessage("message:first", "¿Por dónde empiezo?", signal()),
    ).resolves.toBeUndefined();

    expect(test.state.state.run?.turns).toMatchObject([
      { kind: "startup", messageId: STARTUP_MESSAGE_ID, state: "cancelled" },
      { messageId: "message:first", state: "completed", studentText: "¿Por dónde empiezo?" },
    ]);
    expect(startupStates(test.server, test.state.state.run?.outbox)).toEqual([
      "started",
      "cancelled",
    ]);
    expect(await test.controller.pendingTurn()).toBeNull();
  });

  it("lets the student retry it", async () => {
    const test = await failedStartup();

    await expect(test.controller.sendStartup(signal())).resolves.toBeUndefined();

    expect(test.state.state.run?.turns).toMatchObject([
      { kind: "startup", messageId: STARTUP_MESSAGE_ID, state: "completed" },
    ]);
    expect(test.state.state.run?.turns[0]?.lastFailure).toBeUndefined();
    expect(startupStates(test.server, test.state.state.run?.outbox)).toEqual([
      "started",
      "completed",
    ]);
  });

  it("still holds student messages while a startup that has not failed is open", async () => {
    const agent = new StartupFixtureAgent();
    const test = createFixtureController({ agent, server: new StartupFixtureServer() });
    await test.controller.start("Project One");

    await expect(test.controller.sendMessage("message:early", "Hola", signal())).rejects.toThrow(
      "Tutor startup must finish before student messages.",
    );
  });
});

describe("a startup the server saw begin, resumed without local state", () => {
  it("starts and runs the startup again without repeating its start", async () => {
    const server = new StartupFixtureServer();
    const agent = new StartupFixtureAgent();
    agent.fail = true;
    const first = createFixtureController({ agent, server });
    await first.controller.start("Project One");
    await expect(first.controller.sendStartup(signal())).rejects.toBeDefined();
    expect(startupStates(server)).toEqual(["started"]);

    // Same account and project, no local state: quarantined session.json, another folder or PC.
    const second = createFixtureController({
      agent: new StartupFixtureAgent(),
      server,
      credentials: first.credentials,
    });
    await expect(second.controller.start("Project One")).resolves.toMatchObject({
      projectDisplayName: "Project One",
    });
    expect(await second.controller.pendingTurn()).toEqual({
      assistantText: "",
      kind: "startup",
      messageId: STARTUP_MESSAGE_ID,
      text: "",
    });

    await expect(second.controller.sendStartup(signal())).resolves.toBeUndefined();
    expect(startupStates(server, second.state.state.run?.outbox)).toEqual(["started", "completed"]);
  });
});
