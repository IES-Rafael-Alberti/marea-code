/** Limits for shell commands the agent runs on the student's computer. */
/** A command still running after this long goes on in the background and the tutor continues. */
export const COMMAND_HAND_BACK_MS = 30_000;
/** How long a command requested in the background is watched for its first messages. */
export const BACKGROUND_START_MS = 3_000;
/** After the shell exits, how long output still held open by its children is waited for. */
export const COMMAND_DRAIN_MS = 2_000;
/** Each of the two steps of stopping a command: the polite one and the forced one. */
export const COMMAND_STOP_MS = 1_000;
/** The longest one reading may wait for a running program to finish. */
export const PROGRAM_WAIT_SECONDS = 60;
/** Output kept from the start of a command, where its banner and first errors are. */
export const COMMAND_OUTPUT_HEAD_CHARACTERS = 4_096;
/** Output kept from the end of a command, where its result and final errors are. */
export const COMMAND_OUTPUT_TAIL_CHARACTERS = 12_288;
