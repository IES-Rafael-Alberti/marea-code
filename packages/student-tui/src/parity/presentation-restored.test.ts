import { expect, it, vi } from "vitest";

import { PARITY_TEST_COPY } from "../../test-support/parity-copy.js";
import { createPresentation } from "./presentation.js";

it("shows every message of a session the student goes on with", () => {
  const presentation = createPresentation(
    { branch: "main", cwd: "/project", model: "", repositoryUrl: "" },
    PARITY_TEST_COPY,
    vi.fn(),
  );
  presentation.sync({
    approval: null,
    status: "ready",
    messages: [
      { author: "marea", text: "Welcome" },
      { author: "student", text: "Question" },
      { author: "marea", text: "Answer" },
    ],
  });
  expect(
    presentation
      .snapshot()
      .transcript.map((entry) => [entry.kind, "text" in entry ? entry.text : null]),
  ).toEqual([
    ["banner", null],
    ["assistant", "Welcome"],
    ["user", "Question"],
    ["assistant", "Answer"],
  ]);
});
