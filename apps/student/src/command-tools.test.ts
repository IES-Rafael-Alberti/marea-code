import { expect, it, vi } from "vitest";
import { createCommandTools } from "./command-tools.js";

function fixture(answer: string | null = "report") {
  const commands = {
    read: vi.fn(() => Promise.resolve(answer)),
    stop: vi.fn(() => Promise.resolve(answer)),
  };
  const [read, stop] = createCommandTools(commands);
  if (read === undefined || stop === undefined) throw new Error("Missing tools");
  return { commands, read, stop };
}

it.each([
  [{ program: "program-7" }, 0],
  [{ program: "program-7", wait_seconds: "20" }, 20_000],
  [{ program: "program-7", wait_seconds: "9999" }, 60_000],
])("reads a program with %j", async (input, wait) => {
  const f = fixture();
  expect(f.read.name).toBe("marea_read_command");
  expect(f.read.description).toContain("text from 0 to 60");
  expect(await f.read.execute(input)).toBe("report");
  expect(f.commands.read).toHaveBeenCalledExactlyOnceWith("program-7", wait);
});

it("stops a program", async () => {
  const f = fixture();
  expect(f.stop.name).toBe("marea_stop_command");
  expect(f.stop.description).toContain("End a program");
  expect(await f.stop.execute({ program: "program-7" })).toBe("report");
  expect(f.commands.stop).toHaveBeenCalledExactlyOnceWith("program-7");
});

it("tells the tutor when a program is no longer known", async () => {
  const f = fixture(null);
  for (const tool of [f.read, f.stop]) {
    const answer = JSON.parse(await tool.execute({ program: "program-7" })) as object;
    expect(answer).toEqual({
      running: false,
      note: expect.stringContaining("No program with that identifier") as string,
    });
  }
});

it.each([
  {},
  { program: "" },
  { program: "x", extra: "y" },
  { program: "x", wait_seconds: "soon" },
  { program: "x", wait_seconds: "10s" },
  { program: "x", wait_seconds: "s10" },
  { program: "x", wait_seconds: "12345" },
])("returns wrong arguments %j to the tutor", async (input) => {
  const f = fixture();
  await expect(f.read.execute(input as Record<string, string>)).rejects.toThrow(
    "Invalid arguments",
  );
  expect(f.commands.read).not.toHaveBeenCalled();
});
