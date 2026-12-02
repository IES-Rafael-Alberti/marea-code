import { EventIdSchema, MessageIdSchema, RunIdSchema } from "@marea/protocol";
import { expect, it, vi } from "vitest";

import { StudentHttpError } from "./http-error.js";
import { LocalSession } from "./local-session.js";
import {
  FIXTURE_CLOCK,
  FixtureAgent,
  FixtureIds,
  createFixtureController,
} from "./student.fixture.js";

class ForgettingAgent extends FixtureAgent {
  readonly forgetRun = vi.fn(() => Promise.resolve());
}

type Fixture = ReturnType<typeof createFixtureController>;
const RUN = RunIdSchema.parse("run:1");

/** The same folder started again, with an agent that can forget runs. */
function restart(fixture: Fixture, agent = new ForgettingAgent()) {
  const restarted = createFixtureController({
    agent,
    credentials: fixture.credentials,
    server: fixture.server,
    state: fixture.state,
  });
  return { agent, start: () => restarted.controller.start("Project One") };
}

it("forgets the tutor's memory of a run once the server confirms its close", async () => {
  const agent = new ForgettingAgent();
  const fixture = createFixtureController({ agent });
  await fixture.controller.start("Project One");
  expect(agent.forgetRun).not.toHaveBeenCalled();
  await fixture.controller.close();
  expect(agent.forgetRun).toHaveBeenCalledExactlyOnceWith(RUN);
  expect(fixture.state.state).toEqual({ run: null, version: fixture.state.state.version });
});

it("keeps the cleanup of a closed run and finishes it on a later start", async () => {
  const agent = new ForgettingAgent();
  agent.forgetRun.mockRejectedValue(new Error("disk busy"));
  const fixture = createFixtureController({ agent });
  await fixture.controller.start("Project One");
  await expect(fixture.controller.close()).resolves.toBeUndefined();
  expect(fixture.state.state.run).toBeNull();
  expect(fixture.state.state.closedRuns).toEqual([RUN]);

  const later = restart(fixture);
  await later.start();
  expect(later.agent.forgetRun).toHaveBeenCalledExactlyOnceWith(RUN);
  expect(fixture.state.state.closedRuns).toBeUndefined();
});

/** A close stored before a restart, refused by the server when it is retried. */
async function rejectedPendingClose(error: StudentHttpError) {
  const fixture = createFixtureController();
  await fixture.controller.start("Project One");
  await new LocalSession(fixture.state, new FixtureIds(), FIXTURE_CLOCK).beginClose("student-exit");
  fixture.server.closeRunAuthenticated = () => Promise.reject(error);
  fixture.server.active = false;
  fixture.server.rejectStored = true;
  const later = restart(fixture);
  await expect(later.start()).resolves.toBeDefined();
  return { fixture, agent: later.agent };
}

it.each([
  new StudentHttpError(401, "auth.invalid", false),
  new StudentHttpError(409, "run.unavailable", false),
])("keeps the memory of a run whose close was refused with $code", async (error) => {
  const { fixture, agent } = await rejectedPendingClose(error);
  expect(agent.forgetRun).not.toHaveBeenCalled();
  expect(fixture.state.state.closedRuns).toBeUndefined();
});

it("forgets a run whose close the server refused because it had already closed it", async () => {
  const { agent } = await rejectedPendingClose(
    new StudentHttpError(409, "run.unavailable", false, false, "teacher-ended"),
  );
  expect(agent.forgetRun).toHaveBeenCalledExactlyOnceWith(RUN);
});

// A run the teacher closed while the student was away is set aside when its resume is refused;
// its memory is forgotten on a later start, and only when the server said it closed the run.
it.each([
  [new StudentHttpError(409, "run.unavailable", false, false, "teacher-ended"), [RUN]],
  [new StudentHttpError(409, "run.unavailable", false), undefined],
])(
  "queues the cleanup of a refused resume only when the server closed it",
  async (error, queued) => {
    const fixture = createFixtureController();
    await fixture.controller.start("Project One");
    const open = fixture.server.openRun.bind(fixture.server);
    fixture.server.openRun = (token, request) =>
      request.intent.kind === "resume" ? Promise.reject(error) : open(token, request);
    const later = restart(fixture);
    await later.start();
    expect(later.agent.forgetRun).not.toHaveBeenCalled();
    expect(fixture.state.state.closedRuns).toEqual(queued);
  },
);

// The pending close cannot even deliver the run's last events: the server refuses the run.
it.each([
  [new StudentHttpError(409, "run.unavailable", false), 0],
  [new StudentHttpError(409, "run.unavailable", false, false, "session-expired"), 1],
])(
  "forgets a run whose events were refused only when the server closed it",
  async (error, calls) => {
    const fixture = createFixtureController();
    await fixture.controller.start("Project One");
    const local = new LocalSession(fixture.state, new FixtureIds(), FIXTURE_CLOCK);
    await local.appendEvent("local:last", (sequence, occurredAt) => ({
      content: "Último mensaje",
      eventId: EventIdSchema.parse("event:last"),
      eventType: "student-message",
      messageId: MessageIdSchema.parse("message:last"),
      occurredAt,
      sequence,
    }));
    await local.beginClose("student-exit");
    fixture.server.appendRunEvents = () => Promise.reject(error);
    fixture.server.active = false;
    const later = restart(fixture);
    await expect(later.start()).resolves.toBeDefined();
    expect(later.agent.forgetRun).toHaveBeenCalledTimes(calls);
  },
);

it("queues nothing when a lost open of a closed run is set aside", async () => {
  const fixture = createFixtureController();
  fixture.server.loseNextOpenResponse = true;
  await expect(fixture.controller.start("Project One")).rejects.toThrow("open response lost");
  const lost = fixture.state.state.run?.idempotencyKey;
  const open = fixture.server.openRun.bind(fixture.server);
  fixture.server.openRun = (token, request) =>
    request.idempotencyKey === lost
      ? Promise.reject(new StudentHttpError(409, "run.unavailable", false, false, "class-ended"))
      : open(token, request);
  await expect(fixture.controller.start("Project One")).resolves.toBeDefined();
  expect(fixture.state.state.closedRuns).toBeUndefined();
});
