import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { RunIdSchema, type RunId } from "@marea/protocol";
import { afterEach, expect, it, vi } from "vitest";

import { forgetClosedRuns, withClosedRun, withoutClosedRun } from "./closed-runs.js";
import { CURRENT_STUDENT_STATE_VERSION, type StudentState } from "./contracts.js";
import { createFileStudentStores } from "./filesystem.boundary.js";
import { TemporaryDirectories } from "./filesystem-test.fixture.js";

const temporaryDirectories = new TemporaryDirectories();
afterEach(async () => {
  await temporaryDirectories.removeAll();
});

const run = (index: number): RunId => RunIdSchema.parse(`run:${String(index)}`);
const empty: StudentState = { run: null, version: CURRENT_STUDENT_STATE_VERSION };

it("records each closed run once, newest last, and keeps the latest 64", () => {
  const twice = withClosedRun(withClosedRun(withClosedRun(empty, run(1)), run(2)), run(1));
  expect(twice.closedRuns).toEqual([run(2), run(1)]);
  let many = empty;
  for (let index = 0; index < 66; index += 1) many = withClosedRun(many, run(index));
  expect(many.closedRuns).toHaveLength(64);
  expect(many.closedRuns?.[0]).toBe(run(2));
  expect(many.closedRuns?.at(-1)).toBe(run(65));
});

it("leaves the field out once nothing waits", () => {
  const two = withClosedRun(withClosedRun(empty, run(1)), run(2));
  expect(withoutClosedRun(two, run(1))).toEqual({ ...empty, closedRuns: [run(2)] });
  expect(withoutClosedRun(withoutClosedRun(two, run(1)), run(2))).toEqual(empty);
  expect(withoutClosedRun(empty, run(1))).toEqual(empty);
});

it("stores the waiting cleanups with the session state, within their bound", async () => {
  const root = await temporaryDirectories.create("closed-runs");
  const projectRoot = join(root, "project");
  await mkdir(projectRoot);
  const stores = await createFileStudentStores({
    projectRoot,
    stateDirectory: join(root, "state"),
  });
  const waiting = { ...empty, closedRuns: [run(1)] };
  await stores.state.save(waiting);
  await expect(stores.state.load()).resolves.toEqual(waiting);
  const sixtyFour = Array.from({ length: 64 }, (_, index) => run(index));
  await expect(stores.state.save({ ...empty, closedRuns: sixtyFour })).resolves.toBeUndefined();
  await expect(
    stores.state.save({ ...empty, closedRuns: [...sixtyFour, run(64)] }),
  ).rejects.toThrow();
  await expect(stores.state.save({ ...empty, closedRuns: [] })).rejects.toThrow();
});

it("clears each waiting cleanup the agent completes, or has nothing to forget for", async () => {
  const local = {
    closedRuns: () => Promise.resolve([run(1), run(2)]),
    forgotRun: vi.fn(() => Promise.resolve(null)),
  };
  await forgetClosedRuns(local, {});
  expect(local.forgotRun.mock.calls).toEqual([[run(1)], [run(2)]]);
  local.forgotRun.mockClear();
  const forgetRun = vi.fn((runId: RunId) =>
    runId === run(1) ? Promise.reject(new Error("disk busy")) : Promise.resolve(),
  );
  await forgetClosedRuns(local, { forgetRun });
  expect(local.forgotRun.mock.calls).toEqual([[run(2)]]);
});
