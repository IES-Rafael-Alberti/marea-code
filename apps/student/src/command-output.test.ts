import { expect, it } from "vitest";
import { CommandOutput } from "./command-output.js";

it.each([16384, 16385, 20000])("keeps the start and the end of %s characters", (size) => {
  const output = new CommandOutput();
  const body = Array.from({ length: size - 6 }, (_, index) => String(index % 10)).join("");
  output.append("first ");
  output.append(body);
  const full = `first ${body}`;
  const omitted = size - 16384;
  expect(output.take()).toEqual({
    truncated: omitted > 0,
    output:
      omitted > 0
        ? `${full.slice(0, 4096)}\n… ${String(omitted)} characters omitted …\n${full.slice(-12288)}`
        : full,
  });
});

it("counts omitted characters across many pieces and keeps the newest end", () => {
  const output = new CommandOutput();
  output.append("H".repeat(4096));
  for (let index = 0; index < 5; index += 1) output.append(String(index).repeat(5000));
  expect(output.take()).toEqual({
    truncated: true,
    output: `${"H".repeat(4096)}\n… 12712 characters omitted …\n${"2".repeat(2288)}${"3".repeat(5000)}${"4".repeat(5000)}`,
  });
});

it("reports each piece once and starts again after a truncated report", () => {
  const output = new CommandOutput();
  output.append("a".repeat(20000));
  expect(output.take().truncated).toBe(true);
  expect(output.take()).toEqual({ output: "", truncated: false });
  output.append("next");
  expect(output.take()).toEqual({ output: "next", truncated: false });
});
