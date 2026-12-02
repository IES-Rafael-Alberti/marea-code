import { expect, it } from "vitest";

import { APPROVAL_SUMMARIES, approvalAction } from "./approval-summary.js";
import { boundApprovalSummary, CanonicalRunEventSchema } from "./events.js";

const requested = (summary: string) =>
  CanonicalRunEventSchema.safeParse({
    eventType: "approval-requested",
    eventId: "event-1",
    sequence: 1,
    occurredAt: "2026-11-30T10:00:00.000Z",
    approvalId: "approval-1",
    messageId: "message-1",
    tool: "write_file",
    summary,
    path: "main.js",
    content: "content",
    truncated: false,
  }).success;

it("bounds an approval summary exactly as the event accepts it", () => {
  expect(boundApprovalSummary("Escribir un fichero del proyecto")).toBe(
    "Escribir un fichero del proyecto",
  );
  expect(boundApprovalSummary("s".repeat(2_048))).toBe("s".repeat(2_048));
  expect(boundApprovalSummary("s".repeat(5_000))).toBe("s".repeat(2_048));
  expect(requested(boundApprovalSummary("s".repeat(5_000)))).toBe(true);
  expect(requested("s".repeat(2_049))).toBe(false);
});

it("stores one fixed identifier per action, which recorded sessions keep", () => {
  expect(APPROVAL_SUMMARIES).toEqual({
    write: "write-project-file",
    edit_file: "edit-project-file",
    execute: "run-project-command",
    delete: "delete-project-file",
  });
  for (const [action, summary] of Object.entries(APPROVAL_SUMMARIES)) {
    expect(approvalAction(summary)).toBe(action);
    expect(requested(summary)).toBe(true);
  }
});

it.each(["Escribir un fichero del proyecto", "write", "write-project-file ", "constructor"])(
  "finds no action in the stored text %j",
  (summary) => {
    expect(approvalAction(summary)).toBeUndefined();
  },
);
