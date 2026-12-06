import { expect, it } from "vitest";

import { applyForwardedAction, type PreviewRequest } from "./preview-arguments.js";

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
