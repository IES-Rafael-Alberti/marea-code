import { win32 } from "node:path";

/**
 * Every component ships one compiled executable under each of these names, with identical bytes.
 * The name a copy was started under selects the program it runs.
 */
export const PROGRAM_NAMES = {
  student: ["marea", "marea-install"],
  server: ["marea-teacher", "marea-admin", "marea-operations", "marea-install"],
} as const;

export type ProgramComponent = keyof typeof PROGRAM_NAMES;
export type ProgramRole<Selected extends ProgramComponent> =
  (typeof PROGRAM_NAMES)[Selected][number];

/** The file name an executable was started from: lower case, without the Windows `.exe`. */
export function programName(executablePath: string): string {
  // win32.basename splits on both separators, so a POSIX path gives the same name.
  return win32
    .basename(executablePath)
    .toLowerCase()
    .replace(/\.exe$/u, "");
}

/**
 * The program a copy of the component's executable runs, from its own file name
 * (`process.execPath`). Never from argv: a compiled Bun executable reports its build name there.
 */
export function programRole<Selected extends ProgramComponent>(
  selected: Selected,
  executablePath: string,
): ProgramRole<Selected> | undefined {
  const name = programName(executablePath);
  const names: readonly ProgramRole<Selected>[] = PROGRAM_NAMES[selected];
  return names.find((candidate) => candidate === name);
}

/** What a copy renamed to something else prints before exiting with status 2. */
export function unknownProgramMessage(selected: ProgramComponent, executablePath: string): string {
  return `Marea no reconoce el nombre de este programa (${programName(executablePath)}). Usa uno de estos nombres: ${PROGRAM_NAMES[selected].join(", ")}.\n`;
}
