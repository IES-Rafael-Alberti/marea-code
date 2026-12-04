import { expect, it, vi } from "vitest";
import { settleToolOutputs } from "./tool-outputs.boundary.js";

it("handles the output of every tool call and the failure of the list itself", async () => {
  const first = { then: vi.fn() };
  const second = { then: vi.fn() };
  async function* calls() {
    yield await Promise.resolve({ output: first });
    yield { output: second };
    throw new Error("The run was cancelled.");
  }
  await expect(settleToolOutputs(calls())).resolves.toBeUndefined();
  for (const output of [first, second])
    expect(output.then).toHaveBeenCalledExactlyOnceWith(undefined, expect.any(Function));
  await expect(settleToolOutputs(undefined)).resolves.toBeUndefined();
});
