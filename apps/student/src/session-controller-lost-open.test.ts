import { IdempotencyKeySchema, RequestIdSchema } from "@marea/protocol";
import { describe, expect, it, vi } from "vitest";

import { StudentHttpError } from "./http-error.js";
import { createFixtureController } from "./student.fixture.js";

const closedRun = () =>
  new StudentHttpError(409, "run.unavailable", false, false, "session-expired");

/** The server created the run but its answer never arrived, and the run closed since. */
async function lostOpenOfClosedRun(refusal: Error = closedRun()) {
  const fixture = createFixtureController();
  fixture.server.loseNextOpenResponse = true;
  await expect(fixture.controller.start("Project One")).rejects.toThrow("open response lost");
  const lost = fixture.state.state.run;
  expect(lost).toMatchObject({ openIntent: { kind: "new" }, phase: "opening", runId: null });
  const open = fixture.server.openRun.bind(fixture.server);
  fixture.server.openRun = (token, request) => {
    if (request.idempotencyKey !== lost?.idempotencyKey) return open(token, request);
    fixture.server.openRequests.push(request);
    return Promise.reject(refusal);
  };
  return { fixture, lostKey: lost?.idempotencyKey };
}

describe("an open whose answer was lost before the server closed the run", () => {
  it("starts a fresh run instead of repeating the refused open on every start", async () => {
    const { fixture, lostKey } = await lostOpenOfClosedRun();

    await expect(fixture.controller.start("Project One")).resolves.toMatchObject({
      runId: "run:1",
    });

    const keys = fixture.server.openRequests.map((request) => request.idempotencyKey);
    // The lost open, its refused repetition, and the fresh run.
    expect(keys.slice(0, 2)).toEqual([lostKey, lostKey]);
    expect(keys).toHaveLength(3);
    expect(fixture.state.state.run).toMatchObject({ phase: "active", runId: "run:1" });
  });

  it.each([
    ["a class configuration refusal", new StudentHttpError(409, "run.unavailable", false, true)],
    ["a transport failure", new Error("offline")],
  ])("keeps the stored open after %s", async (_name, refusal) => {
    const { fixture, lostKey } = await lostOpenOfClosedRun(refusal);

    await expect(fixture.controller.start("Project One")).rejects.toBe(refusal);

    expect(fixture.server.openRequests.map((request) => request.idempotencyKey)).toEqual([
      lostKey,
      lostKey,
    ]);
    expect(fixture.state.state.run).toMatchObject({ idempotencyKey: lostKey, phase: "opening" });
  });

  it("leaves without error when there is no run left to close", async () => {
    const { fixture } = await lostOpenOfClosedRun();
    const closes = vi.spyOn(fixture.server, "closeRunAuthenticated");

    await expect(fixture.controller.close("student-exit")).resolves.toBeUndefined();

    expect(fixture.state.state.run).toBeNull();
    expect(closes).not.toHaveBeenCalled();
  });

  it("starts after an exit that could not reach the server before the run closed", async () => {
    const first = createFixtureController();
    first.server.loseNextOpenResponse = true;
    await expect(first.controller.start("Project One")).rejects.toThrow("open response lost");
    const opening = first.state.state.run;
    if (opening === null) throw new Error("Missing the stored open.");
    // The exit was stored while offline; a distinct key survives the restarted fixture's ids.
    const lostKey = IdempotencyKeySchema.parse("idempotency:lost-before-exit");
    first.state.state = {
      ...first.state.state,
      run: {
        ...opening,
        closeReason: "student-exit",
        closeRequestId: RequestIdSchema.parse("request:lost-before-exit"),
        idempotencyKey: lostKey,
        phase: "closing",
      },
    };
    const open = first.server.openRun.bind(first.server);
    const keys: string[] = [];
    first.server.openRun = (token, request) => {
      keys.push(request.idempotencyKey);
      return request.idempotencyKey === lostKey
        ? Promise.reject(closedRun())
        : open(token, request);
    };
    const restarted = createFixtureController({
      credentials: first.credentials,
      server: first.server,
      state: first.state,
    });

    await expect(restarted.controller.start("Project One")).resolves.toMatchObject({
      runId: "run:1",
    });

    expect(keys[0]).toBe(lostKey);
    expect(keys).toHaveLength(2);
    expect(first.state.state.run).toMatchObject({ phase: "active", runId: "run:1" });
  });

  it.each([
    ["the server cannot be reached", new Error("offline")],
    ["the class needs configuration", new StudentHttpError(409, "run.unavailable", false, true)],
  ])("keeps a pending exit while %s", async (_name, refusal) => {
    const { fixture } = await lostOpenOfClosedRun(refusal);

    await expect(fixture.controller.close("student-exit")).rejects.toBe(refusal);

    expect(fixture.state.state.run).toMatchObject({ phase: "closing", runId: null });
  });

  it("only forgets a local run the server never confirmed", async () => {
    const fixture = createFixtureController();
    await expect(fixture.localSession.dropUnopenedRun()).rejects.toThrow(
      "Only an unopened local run can be dropped.",
    );
    await fixture.controller.start("Project One");
    await expect(fixture.localSession.dropUnopenedRun()).rejects.toThrow(
      "Only an unopened local run can be dropped.",
    );
    expect(fixture.state.state.run).toMatchObject({ phase: "active" });
  });
});
