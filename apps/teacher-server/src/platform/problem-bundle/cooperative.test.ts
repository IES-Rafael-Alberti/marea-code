import { expect, it } from "vitest";

import { TIME_SLICE_MS, timeSlices } from "./cooperative.js";

/** Whether `pause` let a callback queued just before it run, that is, whether it yielded. */
async function yielded(pause: () => Promise<void>): Promise<boolean> {
  let ran = false;
  setImmediate(() => {
    ran = true;
  });
  await pause();
  return ran;
}

it("yields to the event loop only once a whole time slice has passed", async () => {
  expect(TIME_SLICE_MS).toBe(10);
  let clock = 100;
  const pause = timeSlices(10, () => clock);
  clock = 109;
  expect(await yielded(pause)).toBe(false);
  clock = 110;
  expect(await yielded(pause)).toBe(true);
  // The slice starts again once it yielded.
  clock = 119;
  expect(await yielded(pause)).toBe(false);
  clock = 120;
  expect(await yielded(pause)).toBe(true);
});

it("measures real time by default, in slices of ten milliseconds", async () => {
  const pause = timeSlices();
  expect(await yielded(pause)).toBe(false);
  const started = performance.now();
  while (performance.now() - started < TIME_SLICE_MS);
  expect(await yielded(pause)).toBe(true);
  const quick = timeSlices(0);
  expect(await yielded(quick)).toBe(true);
});
