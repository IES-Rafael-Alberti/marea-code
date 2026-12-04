import { CommandProgram, pause } from "./command-program.boundary.js";
import { BACKGROUND_START_MS, COMMAND_HAND_BACK_MS } from "./command-limits.js";

export interface CommandRequest {
  readonly command: string;
  readonly background: boolean;
}

const RUNNING_NOTE =
  "Still running in the background. The turn can go on: use read_command_output with this program to see new output or to wait for it, and stop_command to end it. Marea ends it when the student leaves.";

function abortion(signal: AbortSignal) {
  const aborted = Promise.withResolvers<undefined>();
  const listener = () => {
    aborted.resolve(undefined);
  };
  signal.addEventListener("abort", listener, { once: true });
  return {
    promise: aborted.promise,
    release: () => {
      signal.removeEventListener("abort", listener);
    },
  };
}

/**
 * The commands of one Marea session. A command that does not finish soon, such as a web server,
 * goes on in the background and the tutor continues; all of them end with the session.
 */
export class ProjectCommands {
  private readonly programs = new Map<string, CommandProgram>();
  /** The programs the turn no longer waits for. */
  private readonly background = new Set<CommandProgram>();

  constructor(
    private readonly root: string,
    /** Receives how many programs run in the background whenever it changes. */
    private readonly onCount: (running: number) => void = () => undefined,
  ) {}

  async run(request: CommandRequest, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    const program = await CommandProgram.start(this.root, request.command);
    this.programs.set(program.id, program);
    const aborted = abortion(signal);
    if (!signal.aborted)
      await pause(
        request.background ? BACKGROUND_START_MS : COMMAND_HAND_BACK_MS,
        Promise.race([program.settled, aborted.promise]),
      );
    aborted.release();
    if (signal.aborted) await program.stop();
    else if (program.running) this.keep(program);
    return this.report(program);
  }

  /** New output of a background program, after waiting up to that long for it to finish. */
  async read(id: string, waitMilliseconds: number): Promise<string | null> {
    const program = this.programs.get(id);
    if (program === undefined) return null;
    if (program.running) await pause(waitMilliseconds, program.ended);
    return this.report(program);
  }

  async stop(id: string): Promise<string | null> {
    const program = this.programs.get(id);
    if (program === undefined) return null;
    await program.stop();
    return this.report(program);
  }

  async close(): Promise<void> {
    await Promise.all([...this.programs.values()].map((program) => program.stop()));
  }

  /** For an ending that cannot wait, such as the terminal window being closed. */
  kill(): void {
    for (const program of this.programs.values()) program.kill();
  }

  private keep(program: CommandProgram): void {
    this.background.add(program);
    this.onCount(this.background.size);
    void program.ended.then(() => {
      this.background.delete(program);
      this.onCount(this.background.size);
    });
  }

  private report(program: CommandProgram): string {
    // A finished program is told once; after that its identifier means nothing.
    if (!program.running) this.programs.delete(program.id);
    return JSON.stringify({
      ...program.report(),
      ...(program.running ? { running: true, program: program.id, note: RUNNING_NOTE } : {}),
    });
  }
}
