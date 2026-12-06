import { expect, it } from "vitest";

import { failureText } from "./failure.js";

it("describes a failure by its kind and message, never its stack", () => {
  expect(failureText(new RangeError("Invalid day."))).toBe("RangeError: Invalid day.");
  expect(failureText("locked")).toBe("locked");
  expect(failureText(undefined)).toBe("undefined");
});
