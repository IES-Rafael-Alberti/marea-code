import { describe, expect, it } from "vitest";

import { EvaluationConnectionError } from "./generation-error.js";

describe("evaluation connection error", () => {
  it.each(["none", "lost"] as const)(
    "identifies a '%s' connection in a server log",
    (connection) => {
      const error = new EvaluationConnectionError(connection);
      expect(error.connection).toBe(connection);
      expect(String(error)).toBe(
        "EvaluationConnectionError: The evaluation could not keep a connection with the provider.",
      );
    },
  );
});
