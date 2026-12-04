import { createRequire } from "node:module";

/**
 * A Windows job object: the system's own group of a process and everything it starts, also what
 * `start /b` detaches. Windows closes the group when Marea ends, however it ends.
 */
export interface WindowsJob {
  /** Ends every process of the group. */
  terminate(): boolean;
  /** Forgets the group and lets whatever is left in it go on, such as an opened browser. */
  release(): void;
}

type Handle = number | bigint | null;
/** The kernel32 functions a job needs. */
export interface JobLibrary {
  CreateJobObjectW(attributes: null, name: null): Handle;
  SetInformationJobObject(job: Handle, kind: number, limits: Uint8Array, size: number): number;
  OpenProcess(access: number, inherit: number, processId: number): Handle;
  AssignProcessToJobObject(job: Handle, process: Handle): number;
  TerminateJobObject(job: Handle, exitCode: number): number;
  CloseHandle(handle: Handle): number;
}

const EXTENDED_LIMIT_INFORMATION = 9;
/** sizeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION) on 64-bit Windows, and where its flags are. */
const LIMITS_SIZE = 144;
const LIMIT_FLAGS_OFFSET = 16;
const KILL_ON_JOB_CLOSE = 0x2000;
const PROCESS_TERMINATE_AND_SET_QUOTA = 0x0101;

function limits(flags: number): Uint8Array {
  const bytes = new Uint8Array(LIMITS_SIZE);
  new DataView(bytes.buffer).setUint32(LIMIT_FLAGS_OFFSET, flags, true);
  return bytes;
}

/** Loads kernel32 through Bun; the student program is always a Bun executable. */
export function loadJobLibrary(load: (id: string) => unknown = createRequire(import.meta.url)) {
  const { dlopen } = load("bun:ffi") as typeof import("bun:ffi");
  return dlopen("kernel32.dll", {
    CreateJobObjectW: { args: ["ptr", "ptr"], returns: "ptr" },
    SetInformationJobObject: { args: ["ptr", "i32", "ptr", "u32"], returns: "i32" },
    OpenProcess: { args: ["u32", "i32", "u32"], returns: "ptr" },
    AssignProcessToJobObject: { args: ["ptr", "ptr"], returns: "i32" },
    TerminateJobObject: { args: ["ptr", "u32"], returns: "i32" },
    CloseHandle: { args: ["ptr"], returns: "i32" },
  }).symbols as JobLibrary;
}

/** Puts a process that has just started in its own job, or returns null when Windows refuses. */
export function openWindowsJob(
  processId: number,
  load: () => JobLibrary = loadJobLibrary,
): WindowsJob | null {
  try {
    const library = load();
    const job = library.CreateJobObjectW(null, null);
    if (!job) return null;
    const configure = (flags: number) =>
      library.SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, limits(flags), LIMITS_SIZE);
    const child = library.OpenProcess(PROCESS_TERMINATE_AND_SET_QUOTA, 0, processId);
    const assigned =
      Boolean(child) &&
      configure(KILL_ON_JOB_CLOSE) !== 0 &&
      library.AssignProcessToJobObject(job, child) !== 0;
    if (child) library.CloseHandle(child);
    if (!assigned) {
      library.CloseHandle(job);
      return null;
    }
    return {
      terminate: () => library.TerminateJobObject(job, 1) !== 0,
      release: () => {
        configure(0);
        library.CloseHandle(job);
      },
    };
  } catch {
    return null;
  }
}
