/**
 * A run whose open response was lost, and which the server closed before the student came back,
 * must never make every later `marea` start fail.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { parseStudentState } from "../../apps/student/src/filesystem.boundary.js";
import { SqliteRunClosureRepository } from "../../apps/teacher-server/src/platform/persistence/sqlite-run-closure-repository.js";
import { RunClosureService } from "../../apps/teacher-server/src/sessions/run-closure-service.js";
import {
  AcceptanceAgent,
  AcceptanceResources,
  ReturningStudent,
  syntheticStudent,
} from "../../test-support/acceptance/resources.js";
import {
  ACCEPTANCE_PROJECT,
  type AcceptanceHarness,
} from "../../test-support/acceptance/harness.js";

const resources = new AcceptanceResources();

afterEach(async () => resources.close());

const MINUTE = 60_000;

/** The server's idle sweep, as it runs on its own schedule. */
function sweepAbandonedRuns(value: AcceptanceHarness): number {
  let next = 0;
  return new RunClosureService({
    clock: value.clock,
    ids: { createId: (prefix: string) => `${prefix}:sweep-${String(++next)}` },
    repository: new SqliteRunClosureRepository(value.database),
  }).closeAbandoned();
}

/** Wi-Fi drops (or the student presses Ctrl+C) while the run opens: the server created it. */
async function startWithLostOpen() {
  const value = await resources.harness();
  const location = await resources.project("marea-lost-open-");
  const agent = new AcceptanceAgent();
  const student = new ReturningStudent();
  const first = await syntheticStudent(value, location, agent, student);
  value.http.loseNextResponse({ path: "/v1/runs/open" });
  await expect(first.start(ACCEPTANCE_PROJECT)).rejects.toMatchObject({
    code: "transport.unavailable",
  });
  return { agent, first, location, student, value };
}

describe("a lost open response followed by a server-side close", () => {
  it("starts again after the sweeper closed the run whose open response was lost", async () => {
    const { agent, location, student, value } = await startWithLostOpen();
    const local = parseStudentState(
      JSON.parse(await readFile(join(location.stateDirectory, "session.json"), "utf8")),
    );
    expect(local.run).toMatchObject({ phase: "opening", openIntent: { kind: "new" }, runId: null });

    // The student comes back after the break (or the next day): the idle sweeper closed it.
    value.clock.advance(241 * MINUTE);
    expect(sweepAbandonedRuns(value)).toBe(1);

    // Each later launch must recover with a fresh run instead of refusing forever.
    const second = await syntheticStudent(value, location, agent, student);
    const resumed = await second.start(ACCEPTANCE_PROJECT);
    expect(resumed.runId).toBeDefined();
    expect(value.database.readAll("SELECT state FROM marea_runs ORDER BY opened_at, id")).toEqual([
      { state: "closed" },
      { state: "active" },
    ]);
  });

  it("starts again when an exit during opening could not reach the server before the sweep", async () => {
    const { agent, first, location, student, value } = await startWithLostOpen();
    // The student closes the terminal while the classroom network is down.
    await value.http.stop();
    await expect(first.close()).rejects.toBeDefined();
    const local = parseStudentState(
      JSON.parse(await readFile(join(location.stateDirectory, "session.json"), "utf8")),
    );
    expect(local.run).toMatchObject({ phase: "closing", runId: null });

    value.clock.advance(241 * MINUTE);
    expect(sweepAbandonedRuns(value)).toBe(1);
    await value.http.start();

    const second = await syntheticStudent(value, location, agent, student);
    await expect(second.start(ACCEPTANCE_PROJECT)).resolves.toMatchObject({
      projectDisplayName: ACCEPTANCE_PROJECT,
    });
  });
});
