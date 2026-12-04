import type { ReadOnlyTool } from "@marea/deepagents-adapter";
import * as z from "zod";
import { PROGRAM_WAIT_SECONDS } from "./command-limits.js";
import type { ProjectCommands } from "./project-commands.js";
import { withCorrectableErrors } from "./read-tool-errors.js";

const ProgramSchema = z.object({ program: z.string().min(1) }).strict();
const ReadProgramSchema = ProgramSchema.extend({
  wait_seconds: z
    .string()
    .regex(/^\d{1,4}$/)
    .prefault("0")
    .transform((value) => Math.min(Number(value), PROGRAM_WAIT_SECONDS)),
});

const UNKNOWN_PROGRAM = JSON.stringify({
  running: false,
  note: "No program with that identifier. It already finished and was reported, or Marea was restarted, which ends every program.",
});

/** Follow and end the programs that `execute` left running; the student approved them there. */
export function createCommandTools(
  commands: Pick<ProjectCommands, "read" | "stop">,
): readonly ReadOnlyTool[] {
  const tools: readonly ReadOnlyTool[] = [
    {
      name: "marea_read_command",
      description: `Read the new output of a program that execute left running in the background, and whether it finished. Arguments: program, the identifier execute returned; optional wait_seconds, text from 0 to ${String(PROGRAM_WAIT_SECONDS)}, to wait for a long task such as an installation to finish. Do not wait for servers: they do not finish.`,
      execute: async (input) => {
        const { program, wait_seconds: seconds } = ReadProgramSchema.parse(input);
        return (await commands.read(program, seconds * 1_000)) ?? UNKNOWN_PROGRAM;
      },
    },
    {
      name: "marea_stop_command",
      description:
        "End a program that execute left running in the background, for example before starting the same server again. Arguments: program, the identifier execute returned.",
      execute: async (input) =>
        (await commands.stop(ProgramSchema.parse(input).program)) ?? UNKNOWN_PROGRAM,
    },
  ];
  return tools.map(withCorrectableErrors);
}
