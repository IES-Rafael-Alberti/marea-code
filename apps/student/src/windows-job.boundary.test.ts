import { expect, it, vi } from "vitest";
import { loadJobLibrary, openWindowsJob, type JobLibrary } from "./windows-job.boundary.js";

function library(overrides: Partial<JobLibrary> = {}) {
  const flags: number[] = [];
  const working = {
    CreateJobObjectW: vi.fn(() => 10),
    SetInformationJobObject: vi.fn(
      (_job: number | bigint | null, _kind: number, limits: Uint8Array) => {
        flags.push(new DataView(limits.buffer).getUint32(16, true));
        return 1;
      },
    ),
    OpenProcess: vi.fn(() => 20),
    AssignProcessToJobObject: vi.fn(() => 1),
    TerminateJobObject: vi.fn(() => 1),
    CloseHandle: vi.fn<JobLibrary["CloseHandle"]>(() => 1),
  };
  const symbols: JobLibrary = { ...working, ...overrides };
  return { flags, symbols, working };
}

it("groups a process so that Windows ends it with Marea, and can end the group or let it go", () => {
  const { flags, symbols, working } = library();
  const job = openWindowsJob(42, () => symbols);
  expect(working.CreateJobObjectW).toHaveBeenCalledWith(null, null);
  expect(working.OpenProcess).toHaveBeenCalledWith(0x0101, 0, 42);
  expect(working.SetInformationJobObject).toHaveBeenCalledWith(10, 9, expect.any(Uint8Array), 144);
  expect(working.SetInformationJobObject.mock.calls[0]?.[2]).toHaveLength(144);
  expect(working.AssignProcessToJobObject).toHaveBeenCalledWith(10, 20);
  // The process handle is only needed to assign it; the job stays open.
  expect(working.CloseHandle.mock.calls).toEqual([[20]]);
  expect(flags).toEqual([0x2000]);
  expect(job?.terminate()).toBe(true);
  expect(working.TerminateJobObject).toHaveBeenCalledWith(10, 1);
  working.TerminateJobObject.mockReturnValue(0);
  expect(job?.terminate()).toBe(false);
  job?.release();
  expect(flags).toEqual([0x2000, 0]);
  expect(working.CloseHandle).toHaveBeenLastCalledWith(10);
});

it.each([
  ["the process is gone", { OpenProcess: vi.fn(() => null) }, [[10]]],
  ["the limits are refused", { SetInformationJobObject: vi.fn(() => 0) }, [[20], [10]]],
  ["the assignment is refused", { AssignProcessToJobObject: vi.fn(() => 0) }, [[20], [10]]],
  ["no job can be created", { CreateJobObjectW: vi.fn(() => null) }, []],
])("has no job when %s, and leaves nothing open", (_case, overrides, closed) => {
  const { symbols, working } = library(overrides);
  expect(openWindowsJob(42, () => symbols)).toBeNull();
  expect(working.CloseHandle.mock.calls).toEqual(closed);
});

it("has no job when the system library cannot be loaded", () => {
  // This test runs on Node.js, which has no bun:ffi.
  expect(
    openWindowsJob(42, () => {
      throw new Error("unavailable");
    }),
  ).toBeNull();
});

it("asks Bun for the kernel32 functions", () => {
  const { symbols } = library();
  const dlopen = vi.fn(() => ({ symbols }));
  const load = vi.fn(() => ({ dlopen }));
  expect(loadJobLibrary(load)).toBe(symbols);
  expect(load).toHaveBeenCalledExactlyOnceWith("bun:ffi");
  expect(dlopen).toHaveBeenCalledExactlyOnceWith("kernel32.dll", {
    CreateJobObjectW: { args: ["ptr", "ptr"], returns: "ptr" },
    SetInformationJobObject: { args: ["ptr", "i32", "ptr", "u32"], returns: "i32" },
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "ptr" },
    AssignProcessToJobObject: { args: ["ptr", "ptr"], returns: "i32" },
    TerminateJobObject: { args: ["ptr", "u32"], returns: "i32" },
    CloseHandle: { args: ["ptr"], returns: "i32" },
  });
});
