import { expect, it, vi } from "vitest";
import { endWithTerminal } from "./terminal-hangup.boundary.js";

it("ends Marea when its terminal closes and cleans up on every way out until released", () => {
  const exit = vi.spyOn(process, "exit").mockImplementation(() => undefined as never);
  const before = { exit: process.listeners("exit"), hangup: process.listeners("SIGHUP") };
  const cleanup = vi.fn();
  const release = endWithTerminal(cleanup);
  try {
    const hangup = process.listeners("SIGHUP").find((item) => !before.hangup.includes(item));
    hangup?.("SIGHUP");
    expect(exit).toHaveBeenCalledExactlyOnceWith(129);
    expect(process.listeners("exit")).toEqual([...before.exit, cleanup]);
  } finally {
    release();
    exit.mockRestore();
  }
  expect(process.listeners("exit")).toEqual(before.exit);
  expect(process.listeners("SIGHUP")).toEqual(before.hangup);
});
