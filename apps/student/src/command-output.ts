import {
  COMMAND_OUTPUT_HEAD_CHARACTERS,
  COMMAND_OUTPUT_TAIL_CHARACTERS,
} from "./command-limits.js";

/** Output not reported yet, bounded: its start and its end are kept, the middle is counted. */
export class CommandOutput {
  private head = "";
  private tail = "";
  private omitted = 0;

  append(text: string): void {
    const headPart = text.slice(0, COMMAND_OUTPUT_HEAD_CHARACTERS - this.head.length);
    this.head += headPart;
    this.tail += text.slice(headPart.length);
    const kept = this.tail.slice(-COMMAND_OUTPUT_TAIL_CHARACTERS);
    this.omitted += this.tail.length - kept.length;
    this.tail = kept;
  }

  /** Returns what was received since the previous call. */
  take(): { readonly output: string; readonly truncated: boolean } {
    const { head, tail, omitted } = this;
    this.head = "";
    this.tail = "";
    this.omitted = 0;
    return omitted === 0
      ? { output: head + tail, truncated: false }
      : {
          output: `${head}\n… ${String(omitted)} characters omitted …\n${tail}`,
          truncated: true,
        };
  }
}
