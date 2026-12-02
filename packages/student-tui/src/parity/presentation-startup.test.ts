import { expect, it, vi } from "vitest";
import { createPresentation } from "./presentation.js";
import { PARITY_TEST_COPY as copy } from "../../test-support/parity-copy.js";
const context = { cwd: "/project", branch: "", repositoryUrl: "", model: "" };

it.each([
  [
    "a known reason",
    { code: "startup.read-only", kind: "unexpected" as const },
    `${copy.failure.startupReadOnly}\n${copy.failure.startupNext}`,
  ],
  [
    "a failure kind",
    { kind: "budget-exhausted" as const },
    `${copy.failure.budgetExhausted}\n${copy.failure.startupNext}`,
  ],
  ["no known reason", { kind: "unexpected" as const }, copy.failure.startupNext],
])("explains a failed tutor startup with %s and what to do next", (_name, reason, detail) => {
  const view = createPresentation(context, copy, vi.fn());
  view.sync({
    approval: null,
    messages: [],
    status: "failed",
    failure: {
      ...reason,
      detail: "Technical",
      hasPrefix: false,
      recoverable: true,
      retryable: true,
      startup: true,
    },
  });
  expect(view.snapshot().transcript.at(-1)).toMatchObject({
    detail,
    kind: "error",
    message: copy.failure.startupFailed,
    retryOffered: true,
    technicalDetail: "Technical",
  });
});
