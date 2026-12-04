export type ToolCallOutputs = AsyncIterable<{ readonly output: PromiseLike<unknown> }>;

/**
 * LangChain rejects the output of every tool call a cancelled or failed run leaves pending. Marea
 * reports tools on its own, so without this nobody would handle those rejections, and an unhandled
 * rejection ends the student program.
 */
export async function settleToolOutputs(calls: ToolCallOutputs | undefined): Promise<void> {
  if (calls === undefined) return;
  try {
    for await (const call of calls)
      void call.output.then(undefined, () => {
        // The turn itself reports the cancellation or the failure.
      });
  } catch {
    // The list of calls fails with the run, which is reported where its messages are read.
  }
}
