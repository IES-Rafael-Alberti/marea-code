import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { ModelStreamError } from "@marea/deepagents-adapter";
import { afterEach, expect, it, vi } from "vitest";

import type { AgentEvent } from "./contracts.js";
import { createProductionStudentApplication } from "./composition.js";
import * as runtime from "./deepagents-runtime.boundary.js";
import { TemporaryDirectories } from "./filesystem-test.fixture.js";
import * as http from "./http-client.boundary.js";
import * as httpHistory from "./http-history.boundary.js";
import { recordedHistory } from "./recorded-history.fixture.js";
import { StartupFixtureAgent } from "./startup.fixture.js";
import { FixtureInterface, FixtureServer } from "./student.fixture.js";

const temporaryDirectories = new TemporaryDirectories();

afterEach(async () => {
  vi.restoreAllMocks();
  await temporaryDirectories.removeAll();
});

class InterruptedAgent extends StartupFixtureAgent {
  resumeQuestions(): AsyncIterable<AgentEvent> {
    throw new Error("No questions in this fixture.");
  }

  override async *streamMessage() {
    await Promise.resolve();
    yield { type: "assistant-text-delta" as const, text: "Half" };
    throw new ModelStreamError({ code: "unavailable", message: "interrupted", retryable: true });
  }
}

it("rebuilds a damaged tutor memory from the server and names this computer to it", async () => {
  const root = await temporaryDirectories.create("composition-recovered");
  const projectRoot = join(root, "project");
  const stateDirectory = join(root, "state");
  await mkdir(projectRoot);
  const server = new FixtureServer();
  const connection = vi.spyOn(http, "createHttpStudentServer").mockReturnValue(server);
  vi.spyOn(runtime, "createDeepAgentsStudentRuntime").mockReturnValue(new InterruptedAgent());
  const history = httpHistory.createHttpStudentHistory({ baseUrl: "https://teacher.example" });
  vi.spyOn(httpHistory, "createHttpStudentHistory").mockReturnValue({
    ...history,
    ...recordedHistory(server),
  });
  const start = async () => {
    const application = await createProductionStudentApplication({
      clientVersion: "1.0.0",
      projectRoot,
      serverUrl: "https://teacher.example",
      stateDirectory,
      studentInterface: new FixtureInterface(),
    });
    await application.controller.start("Project One");
    return application;
  };

  const first = await start();
  await expect(
    first.controller.sendMessage("message:1", "Help", new AbortController().signal),
  ).rejects.toThrow();
  first.dispose();

  const healthy = await start();
  expect(await healthy.controller.pendingTurn()).toMatchObject({ assistantText: "Half" });
  healthy.dispose();

  // Other damaged files do not touch what the tutor remembers.
  await writeFile(join(stateDirectory, "credential.json"), "{");
  const signedOut = await start();
  expect(await signedOut.controller.pendingTurn()).toMatchObject({ assistantText: "Half" });
  signedOut.dispose();

  await writeFile(join(stateDirectory, "agent", "checkpoints.bin"), new Uint8Array([1, 2, 3]));
  const damaged = await start();
  const pending = await damaged.controller.pendingTurn();
  expect(pending).toMatchObject({ messageId: "message:1", text: "Help" });
  expect(pending?.assistantText ?? "").toBe("");
  damaged.dispose();

  const device = JSON.stringify({ id: connection.mock.calls[0]?.[0].device });
  expect(await readFile(join(stateDirectory, "device.json"), "utf8")).toBe(device);
  expect(new Set(connection.mock.calls.map(([options]) => options.device)).size).toBe(1);
});
