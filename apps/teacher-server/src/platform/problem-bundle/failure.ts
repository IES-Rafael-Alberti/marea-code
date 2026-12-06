/** A failure as one line for the bundle: its kind and message, never its stack. */
export function failureText(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
