import { expect, it } from "vitest";

import { applyForwardedAction, printedHelp, type PreviewRequest } from "./preview-arguments.js";

const request = (forwarded: readonly string[]): PreviewRequest => ({
  action: "run",
  flags: new Map(),
  forwarded,
});

it.each([
  [["status"], "status"],
  [["--status"], "status"],
  [["update"], "update"],
  [["--update"], "update"],
  [["report"], "run"],
  [[], "run"],
])("%j makes the action %s", (forwarded, action) => {
  const value = request(forwarded);
  applyForwardedAction(value);
  expect(value.action).toBe(action);
  expect(value.flags.size).toBe(0);
});

it("selects the version asked for with update", () => {
  const value = request(["update", "--version", "0.1.0-preview.7"]);
  applyForwardedAction(value);
  expect(value.flags.get("--version")).toBe("0.1.0-preview.7");
});

it.each([
  [["update", "--version"]],
  [["update", "--other", "0.1.0-preview.7"]],
  [["update", "--version", "0.1.0-preview.7", "x"]],
])("refuses %j", (forwarded) => {
  expect(() => {
    applyForwardedAction(request(forwarded));
  }).toThrow("Use update [--version X.Y.Z-preview.N]");
});

it("refuses a version that is not a preview", () => {
  expect(() => {
    applyForwardedAction(request(["update", "--version", "1.0.0"]));
  }).toThrow();
});

it.each([["--help"], ["-h"], ["report", "--help"]])("prints the help for %j", (...forwarded) => {
  const written: string[] = [];
  expect(printedHelp(forwarded, (text) => written.push(text))).toBe(true);
  expect(written).toEqual([
    "Marea preview: --version, status, update [--version X.Y.Z-preview.N], uninstall [--yes] [--purge-data], report [message] (student), report [--day YYYY-MM-DD] [message] (server). Start with --server <http(s)://host:port> (student) or --allow-http (server).\n",
  ]);
});

it("prints nothing without a help flag", () => {
  const write = (): never => {
    throw new Error("unexpected help");
  };
  expect(printedHelp(["report", "--helpful"], write)).toBe(false);
});
