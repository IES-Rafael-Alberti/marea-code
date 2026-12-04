/** The exit status of a program ended because its terminal closed. */
const HANGUP_EXIT_CODE = 129;

/**
 * The screen library listens to SIGHUP, so closing the terminal window would leave Marea running
 * without a window. This ends it, and runs the cleanup on every other way out too.
 */
export function endWithTerminal(cleanup: () => void): () => void {
  const hangup = () => {
    process.exit(HANGUP_EXIT_CODE);
  };
  process.on("exit", cleanup);
  process.on("SIGHUP", hangup);
  return () => {
    process.off("exit", cleanup);
    process.off("SIGHUP", hangup);
  };
}
