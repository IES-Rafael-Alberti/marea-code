import { EventIdSchema, MessageIdSchema, RunHistoryResponseSchema } from "@marea/protocol";
import { describe, expect, it, vi } from "vitest";

import { StudentHttpError } from "./http-error.js";
import { snapshot } from "./student-snapshot.fixture.js";
import {
  FixtureInterface,
  MemoryStateStore,
  SESSION_TOKEN,
  createFixtureController,
} from "./student.fixture.js";

const OPENED = "2026-09-03T08:15:00.000Z";

function historyOf(state: "active" | "closed" = "active", events = 1) {
  return {
    readRun: vi.fn(
      (_token: string, query: { readonly runId: string; readonly requestId: string }) =>
        Promise.resolve(
          RunHistoryResponseSchema.parse({
            kind: "run-history-response",
            protocolVersion: "0.1",
            requestId: query.requestId,
            runId: query.runId,
            snapshot,
            state,
            afterSequence: 0,
            throughSequence: events,
            nextSequence: null,
            events: [
              { eventId: "event:1", eventType: "run-activated", occurredAt: OPENED, sequence: 1 },
            ].slice(0, events),
          }),
        ),
    ),
  };
}

/** A student who left a session open and starts Marea again, here or on another computer. */
async function returning(
  options: {
    readonly history?: NonNullable<Parameters<typeof createFixtureController>[0]>["history"];
    readonly choice?: "continue" | "new";
    readonly elsewhere?: boolean;
  } = {},
) {
  const first = createFixtureController();
  await first.controller.start("Project One");
  const studentInterface = new FixtureInterface();
  studentInterface.sessionChoice = options.choice ?? "continue";
  const again = createFixtureController({
    credentials: first.credentials,
    server: first.server,
    state: options.elsewhere === true ? new MemoryStateStore() : first.state,
    studentInterface,
    ...(options.history === undefined ? {} : { history: options.history }),
  });
  // Real identifiers never repeat after a restart.
  again.ids.count = 100;
  return { ...again, first };
}

describe("a session left open", () => {
  it("asks about it once and goes on with it", async () => {
    const history = historyOf();
    const f = await returning({ history });
    await f.controller.start("Project One");
    expect(f.studentInterface.sessionQuestions).toEqual([
      { projectDisplayName: "Project One", openedAt: OPENED },
    ]);
    expect(history.readRun.mock.calls).toEqual([
      [
        SESSION_TOKEN,
        {
          kind: "run-history-query",
          protocolVersion: "0.1",
          requestId: expect.any(String) as string,
          runId: "run:1",
          afterSequence: 0,
          limit: 1,
        },
      ],
    ]);
    expect(f.server.openRequests.at(-1)).toMatchObject({
      intent: { kind: "resume" },
      runId: "run:1",
    });
    expect(f.server.closeCalls).toBe(0);
  });

  it("delivers and closes it as if the student had left, then opens a new one", async () => {
    const f = await returning({ history: historyOf(), choice: "new" });
    await f.localSession.appendEvent("local:last", (sequence, occurredAt) => ({
      content: "Not delivered yet",
      eventId: EventIdSchema.parse("event:last"),
      eventType: "student-message",
      messageId: MessageIdSchema.parse("message:last"),
      occurredAt,
      sequence,
    }));
    const closed = vi.spyOn(f.server, "closeRunAuthenticated");
    const order: string[] = [];
    const append = f.server.appendRunEvents.bind(f.server);
    f.server.appendRunEvents = (token, request) => {
      order.push(...request.events.map((event) => event.eventId));
      return append(token, request);
    };
    await f.controller.start("Project One");
    expect(order).toEqual(["event:last"]);
    expect(closed.mock.calls.map(([, request]) => request)).toMatchObject([
      { reason: "student-exit", runId: "run:1" },
      { reason: "student-exit", runId: "run:1" },
    ]);
    // The second one is for a session that the student went on with at another computer.
    expect(closed).toHaveBeenLastCalledWith(SESSION_TOKEN, expect.anything(), true);
    expect(f.server.openRequests.at(-1)).toMatchObject({ intent: { kind: "new" } });
    expect(f.server.openRequests.at(-1)).not.toHaveProperty("runId");
    expect(f.studentInterface.sessionQuestions).toHaveLength(1);
    expect((await f.localSession.load()).run).toMatchObject({ phase: "active", outbox: [] });
  });

  it("closes a session of another computer by its identifier before opening a new one", async () => {
    const f = await returning({ history: historyOf(), choice: "new", elsewhere: true });
    const closed = vi.spyOn(f.server, "closeRunAuthenticated");
    await f.controller.start("Project One");
    expect(closed.mock.calls).toEqual([
      [
        SESSION_TOKEN,
        {
          protocolVersion: "0.1",
          requestId: expect.any(String) as string,
          reason: "student-exit",
          runId: "run:1",
        },
        true,
      ],
    ]);
    expect(f.server.openRequests.at(-1)).toMatchObject({ intent: { kind: "new" } });
  });

  it("does not ask after a session that was closed, nor about another project", async () => {
    const history = historyOf();
    const f = await returning({ history });
    await f.first.controller.close();
    await f.controller.start("Project One");
    expect(history.readRun).not.toHaveBeenCalled();
    const other = await returning({ history });
    await other.controller.start("Project Two");
    expect(history.readRun).not.toHaveBeenCalled();
  });

  it.each([
    ["it is no longer open", historyOf("closed")],
    ["it has no beginning", historyOf("active", 0)],
    [
      "the server cannot say",
      { readRun: () => Promise.reject(new StudentHttpError(409, "run.unavailable", false)) },
    ],
    ["there is no history", undefined],
  ])("goes on as before when %s", async (_reason, history) => {
    const f = await returning({ choice: "new", ...(history === undefined ? {} : { history }) });
    await f.controller.start("Project One");
    expect(f.studentInterface.sessionQuestions).toEqual([]);
    expect(f.server.openRequests.at(-1)).toMatchObject({ intent: { kind: "resume" } });
  });

  it("goes on with it when the interface cannot ask", async () => {
    const history = historyOf();
    const f = await returning({ history, choice: "new" });
    Object.assign(f.studentInterface, { chooseSession: undefined });
    await f.controller.start("Project One");
    expect(history.readRun).not.toHaveBeenCalled();
    expect(f.server.openRequests.at(-1)).toMatchObject({ intent: { kind: "resume" } });
  });
});
