/**
 * Called between the bounded steps of a long job (a member, a row, a log line): it lets the
 * event loop run whenever the job has held it for a whole time slice, so a server building a
 * bundle keeps answering its students.
 */
export type Pause = () => Promise<void>;

/** Longest stretch, in milliseconds, a bundle holds the event loop without letting it run. */
export const TIME_SLICE_MS = 10;

/** A pause that yields once `slice` milliseconds passed since it last did. */
export function timeSlices(
  slice = TIME_SLICE_MS,
  now: () => number = () => performance.now(),
): Pause {
  let since = now();
  return async () => {
    if (now() - since < slice) return;
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    since = now();
  };
}
