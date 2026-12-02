import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeAgentCheckpoint, createAgentRuntime } from "@marea/deepagents-adapter";
import { createTranslator, type Locale } from "@marea/i18n";
import { expect, it, vi } from "vitest";

import { describeApproval } from "./approval-description.js";
import { BoundedStateStore } from "./bounded-state.fixture.js";
import type { ApprovalDecision } from "./contracts.js";
import { createDeepAgentsStudentRuntime } from "./deepagents-runtime.boundary.js";
import { interruptFixture } from "./interrupt-runtime.fixture.js";
import { createFixtureController, FixtureAgent, FixtureInterface } from "./student.fixture.js";

const UPSTREAM =
  'Tool execution requires approval\n\nTool: marea_write_file\nArgs: {"path":"main.py"}';

/** A student who reads the approval in one language; it records the words shown. */
function reader(locale: Locale, decide: () => Promise<ApprovalDecision>) {
  const shown: string[] = [];
  const studentInterface = new FixtureInterface();
  studentInterface.confirmWrite = (prompt) => {
    shown.push(describeApproval(prompt, createTranslator(locale)));
    return decide();
  };
  return { shown, studentInterface };
}

// `older` is the review text a previous client left in the checkpoint and in its local state.
it.each([
  { older: undefined, before: "Escribir un fichero del proyecto", after: "Write a project file" },
  {
    older: "Escribir un fichero del proyecto",
    before: "Escribir un fichero del proyecto",
    after: "Escribir un fichero del proyecto",
  },
  { older: UPSTREAM, before: UPSTREAM, after: UPSTREAM },
])(
  "resumes a write left pending as $older after restarting in another language",
  async ({ older, before, after }) => {
    const directory = await mkdtemp(join(tmpdir(), "marea-pending-restart-"));
    const write = { path: "main.py", content: "print(1)" };
    const { requests, open, model } = await interruptFixture(
      directory,
      "write_file",
      write,
      "Listo",
    );
    let checkpoint = open();
    const agent = (description?: string) => {
      const runtime = createDeepAgentsStudentRuntime({
        checkpoint,
        model,
        ...(description === undefined
          ? {}
          : {
              createRuntime: (options) =>
                createAgentRuntime({
                  ...options,
                  approvalTool: Object.assign(
                    Object.create(options.approvalTool) as typeof options.approvalTool,
                    { approvalSummary: description },
                  ),
                }),
            }),
      });
      const fixture = new FixtureAgent();
      fixture.streamMessage = (turn, signal) => runtime.streamMessage(turn, signal);
      fixture.resumeApproval = (turn, signal) => runtime.resumeApproval(turn, signal);
      return fixture;
    };
    const send = (controller: ReturnType<typeof createFixtureController>["controller"]) =>
      controller.sendMessage("message:pending", "Escribe", new AbortController().signal);
    try {
      const state = new BoundedStateStore();
      // The student never answers: the application stops with the approval on screen.
      const first = reader("es", () => new Promise(() => undefined));
      const stopped = createFixtureController({
        agent: agent(older),
        state,
        studentInterface: first.studentInterface,
      });
      await stopped.controller.start("Project One");
      void send(stopped.controller);
      await vi.waitFor(() => {
        expect(first.shown).toEqual([before]);
      });
      const stored = older ?? "write-project-file";
      expect(state.state.run?.pendingApprovals).toMatchObject([{ summary: stored }]);
      closeAgentCheckpoint(checkpoint);

      checkpoint = open();
      const second = reader("en", () => Promise.resolve("approved"));
      const restarted = createFixtureController({
        agent: agent(),
        credentials: stopped.credentials,
        server: stopped.server,
        state,
        studentInterface: second.studentInterface,
      });
      await restarted.controller.start("Project One");
      await send(restarted.controller);
      expect(second.shown).toEqual([after]);
      expect(restarted.workspace.calls).toMatchObject([write]);
      expect(requests).toHaveLength(2);
      const events = [...stopped.server.events.values()];
      expect(events.filter((event) => event.eventType === "approval-requested")).toMatchObject([
        { summary: stored },
      ]);
      expect(events).toContainEqual(
        expect.objectContaining({ eventType: "assistant-message", content: "Listo" }),
      );
    } finally {
      closeAgentCheckpoint(checkpoint);
      await rm(directory, { recursive: true, force: true });
    }
  },
);
