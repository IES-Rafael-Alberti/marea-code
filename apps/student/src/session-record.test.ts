import { STARTUP_MESSAGE_ID, type CanonicalRunEvent } from "@marea/protocol";
import { describe, expect, it, vi } from "vitest";

import type { StoredRun } from "./contracts.js";
import { answered, asked, ended, recordedEvents } from "./recorded-events.fixture.js";
import { recordedHistory } from "./recorded-history.fixture.js";
import { resumeRecordedRun } from "./session-record.js";
import { replaceFixtureRun } from "./session-test.fixture.js";
import { StartupFixtureServer } from "./startup.fixture.js";
import {
  FixtureAgent,
  FixtureServer,
  MemoryStateStore,
  SESSION_TOKEN,
  createFixtureController,
} from "./student.fixture.js";

const M1 = "message:1";
const M2 = "message:2";
const CONVERSATION = recordedEvents(
  asked(M1, "First"),
  answered(M1, "One"),
  ended(M1, "completed"),
  asked(M2, "Second"),
);
const SHOWN = [
  { author: "student", text: "First" },
  { author: "marea", text: "One" },
];
const MEMORY = [
  { messageId: M1, text: "First", reply: [{ type: "text", text: "One" }] },
  { messageId: M2, text: "Second", reply: [] },
];

class RememberingAgent extends FixtureAgent {
  readonly restoreRun = vi.fn();
  readonly order: string[] = [];
  readonly discardRun = vi.fn((runId: string) => {
    this.order.push(`discard ${runId}`);
    return Promise.resolve();
  });
}

function record(server: FixtureServer, events: readonly CanonicalRunEvent[]): void {
  for (const event of events) server.events.set(event.sequence, event);
}

/** A computer of a student whose session the server already holds. */
async function computer(
  options: {
    readonly events?: readonly CanonicalRunEvent[];
    readonly server?: FixtureServer;
    readonly state?: MemoryStateStore;
    readonly page?: number;
    readonly tutorMemoryLost?: boolean;
  } = {},
) {
  const server = options.server ?? new FixtureServer();
  if (options.server === undefined) {
    await createFixtureController({ server }).controller.start("Project One");
    record(server, options.events ?? CONVERSATION);
  }
  const agent = new RememberingAgent();
  const history = recordedHistory(server, options.page);
  const f = createFixtureController({
    agent,
    server,
    history,
    ...(options.state === undefined ? {} : { state: options.state }),
    ...(options.tutorMemoryLost === undefined ? {} : { tutorMemoryLost: options.tutorMemoryLost }),
  });
  f.ids.count = 100;
  return { ...f, agent, history };
}

async function storedRun(f: Awaited<ReturnType<typeof computer>>): Promise<StoredRun> {
  const { run } = await f.localSession.load();
  if (run === null) throw new Error("Expected a stored run.");
  return run;
}

describe("a session recovered from the teacher server", () => {
  it("is brought back whole on a computer that has nothing of it", async () => {
    const f = await computer({ page: 2 });
    const activate = f.localSession.activate.bind(f.localSession);
    f.localSession.activate = (...parameters) => {
      f.agent.order.push("activate");
      return activate(...parameters);
    };
    const opened = vi.spyOn(f.server, "openRun");
    await f.controller.start("Project One");
    expect(f.agent.order).toEqual(["discard run:1", "activate"]);
    expect(f.agent.restoreRun.mock.calls).toEqual([["run:1", MEMORY]]);
    expect(f.controller.conversation(M2)).toEqual(SHOWN);
    expect(f.controller.conversation()).toEqual([...SHOWN, { author: "student", text: "Second" }]);
    expect(await f.controller.pendingTurn()).toMatchObject({ messageId: M2, text: "Second" });
    expect(await storedRun(f)).toMatchObject({
      phase: "active",
      nextSequence: 6,
      outbox: [],
      approvals: [],
      effects: [],
      pendingApprovals: [],
      turns: [{ messageId: M2, state: "started", studentText: "Second" }],
      eventKeys: [`student:${M2}`],
    });
    expect(await storedRun(f)).not.toHaveProperty("abandoned");
    expect(opened).toHaveBeenCalledExactlyOnceWith(SESSION_TOKEN, expect.anything(), true);
    expect(
      f.history.readRun.mock.calls.slice(-3).map(([token, query]) => ({ token, ...query })),
    ).toEqual(
      [0, 2, 4].map((afterSequence) => ({
        token: SESSION_TOKEN,
        kind: "run-history-query",
        protocolVersion: "0.1",
        requestId: expect.any(String) as string,
        runId: "run:1",
        afterSequence,
        throughSequence: 5,
        limit: 32,
      })),
    );
  });

  it("goes on with the question left unanswered without recording it twice", async () => {
    const f = await computer();
    await f.controller.start("Project One");
    await f.controller.sendMessage(M2, "Second", new AbortController().signal);
    expect(f.agent.messageTurns).toMatchObject([{ messageId: M2, text: "Second" }]);
    const questions = [...f.server.events.values()].filter(
      (event) => event.eventType === "student-message",
    );
    expect(questions.map((event) => event.content)).toEqual(["First", "Second"]);
    expect([...f.server.events.keys()]).toEqual(
      [...f.server.events.keys()].map((_, index) => index + 1),
    );
  });

  it("is not asked to remember anything while it has just begun", async () => {
    const f = await computer({ events: [] });
    await f.controller.start("Project One");
    expect(f.agent.discardRun).not.toHaveBeenCalled();
    expect(f.agent.restoreRun).not.toHaveBeenCalled();
    expect(f.controller.conversation()).toEqual([]);
  });

  it("stops when there is nothing here to go on with and the server cannot send it", async () => {
    const f = await computer();
    f.history.readRun.mockRejectedValue(new Error("offline"));
    await expect(f.controller.start("Project One")).rejects.toThrow("offline");
    expect((await storedRun(f)).phase).toBe("opening");
  });

  it("brings back the tutor startup with its own instructions", async () => {
    const server = new StartupFixtureServer();
    await createFixtureController({ server }).controller.start("Project One");
    record(
      server,
      recordedEvents(
        { eventType: "tutor-startup", state: "started" },
        answered(STARTUP_MESSAGE_ID, "Welcome"),
        { eventType: "tutor-startup", state: "completed" },
      ),
    );
    const f = await computer({ server });
    await f.controller.start("Project One");
    expect(f.agent.restoreRun).toHaveBeenCalledExactlyOnceWith("run:1", [
      {
        kind: "startup",
        messageId: STARTUP_MESSAGE_ID,
        text: "Read the project and propose one exercise.",
        reply: [{ type: "text", text: "Welcome" }],
      },
    ]);
    expect((await storedRun(f)).turns).toEqual([
      { kind: "startup", messageId: STARTUP_MESSAGE_ID, state: "completed" },
    ]);
  });

  it("recovers a free session, which has no startup", async () => {
    const server = new StartupFixtureServer();
    server.free = true;
    await createFixtureController({ server }).controller.start("Project One");
    record(server, CONVERSATION);
    const f = await computer({ server });
    await f.controller.start("Project One");
    expect(f.agent.restoreRun).toHaveBeenCalledExactlyOnceWith("run:1", MEMORY);
  });
});

describe("a session that this computer already has", () => {
  async function known(changes: Partial<StoredRun> = {}, tutorMemoryLost?: boolean) {
    const first = await computer();
    await first.controller.start("Project One");
    replaceFixtureRun(first.state, { turns: [], eventKeys: [], ...changes });
    return computer({
      server: first.server,
      state: first.state,
      ...(tutorMemoryLost === undefined ? {} : { tutorMemoryLost }),
    });
  }

  it("keeps its local copy and shows the conversation again", async () => {
    const f = await known({
      turns: [{ messageId: M1, state: "completed", studentText: "First" }],
      eventKeys: ["student:message:1"],
    });
    await f.controller.start("Project One");
    expect(f.agent.discardRun).not.toHaveBeenCalled();
    expect(f.agent.restoreRun).toHaveBeenCalledExactlyOnceWith("run:1", MEMORY);
    expect(f.controller.conversation(M2)).toEqual(SHOWN);
    expect(await storedRun(f)).toMatchObject({
      turns: [{ messageId: M1, state: "completed" }],
      eventKeys: ["student:message:1"],
    });
  });

  it("adds what the server does not have yet, and only that", async () => {
    const f = await known();
    const later = recordedEvents(
      asked(M1, "First"),
      answered(M1, "One"),
      ended(M1, "completed"),
      asked(M2, "Second"),
      answered(M2, "Two"),
      ended(M2, "completed"),
    );
    replaceFixtureRun(f.state, {
      nextSequence: 8,
      outbox: later.slice(4).map((value) => ({ key: value.eventId, value })),
      pendingDelivery: null,
    });
    await f.controller.start("Project One");
    expect(f.agent.discardRun).not.toHaveBeenCalled();
    expect(f.agent.restoreRun.mock.calls[0]?.[1]).toEqual([
      MEMORY[0],
      { messageId: M2, text: "Second", reply: [{ type: "text", text: "Two" }] },
    ]);
    expect(f.server.events.size).toBe(7);
  });

  it("goes on without the earlier conversation when the server cannot send it", async () => {
    const f = await known();
    f.history.readRun.mockRejectedValue(new Error("offline"));
    await f.controller.start("Project One");
    expect(f.agent.restoreRun).not.toHaveBeenCalled();
    expect(f.controller.conversation(M2)).toEqual([]);
    expect((await storedRun(f)).phase).toBe("active");
  });

  it("starts a halfway answer over only when the tutor's memory was lost", async () => {
    const turns = [
      { messageId: M1, state: "completed", text: "One" },
      { messageId: M2, state: "started", studentText: "Second", text: "Half" },
    ] as const;
    const healthy = await known({ turns });
    await healthy.controller.start("Project One");
    expect((await storedRun(healthy)).turns).toEqual(turns);
    const damaged = await known({ turns }, true);
    await damaged.controller.start("Project One");
    expect((await storedRun(damaged)).turns).toEqual([
      turns[0],
      { messageId: M2, state: "started", studentText: "Second" },
    ]);
    expect(damaged.agent.restoreRun).toHaveBeenCalledExactlyOnceWith("run:1", MEMORY);
  });

  it("asks again a question refused only because the session was elsewhere", async () => {
    const failure = (kind: "session-continued-elsewhere" | "unexpected") => ({
      detail: "",
      hasPrefix: false,
      kind,
      recoverable: false,
      retryable: false,
    });
    const turns = [
      { messageId: M1, state: "completed", lastFailure: failure("unexpected") },
      { messageId: M2, state: "started", studentText: "Second" },
    ] as const;
    const f = await known({
      turns: [turns[0], { ...turns[1], lastFailure: failure("session-continued-elsewhere") }],
    });
    await f.controller.start("Project One");
    expect((await storedRun(f)).turns).toEqual(turns);
  });

  it("is replaced when the student went on with it elsewhere, keeping what was not sent", async () => {
    const f = await known();
    const mine = recordedEvents(asked(M1, "x"), asked(M1, "x"), asked(M1, "x"), asked(M1, "x"));
    const unsent = mine.slice(4).map((value) => ({
      key: "student:message:here",
      value: { ...value, eventId: mine[0]?.eventId ?? value.eventId },
    }));
    replaceFixtureRun(f.state, {
      nextSequence: 6,
      outbox: unsent,
      pendingDelivery: null,
      turns: [{ messageId: "message:here", state: "started", studentText: "Only here" }],
    });
    await f.controller.start("Project One");
    expect(f.agent.discardRun).toHaveBeenCalledOnce();
    const run = await storedRun(f);
    expect(run).toMatchObject({ outbox: [], turns: [{ messageId: M2 }] });
    expect(run).toHaveProperty("abandoned", [expect.objectContaining({ outbox: unsent })]);
  });

  it("needs no tutor that can forget or remember", async () => {
    const first = await computer();
    const f = createFixtureController({
      server: first.server,
      history: first.history,
      agent: new FixtureAgent(),
    });
    f.ids.count = 100;
    await f.controller.start("Project One");
    expect(f.controller.conversation(M2)).toEqual(SHOWN);
  });

  it("goes on as before without a history to read", async () => {
    const f = await known();
    const run = await storedRun(f);
    const opened = await f.server.openRun(SESSION_TOKEN, {
      ...(f.server.openRequests[0] ?? expect.fail("The run was never opened.")),
    });
    await expect(
      resumeRecordedRun(
        { agent: f.agent, ids: f.ids, localSession: f.localSession },
        SESSION_TOKEN,
        run,
        opened,
      ),
    ).resolves.toEqual([]);
    expect(f.agent.restoreRun).not.toHaveBeenCalled();
  });
});
