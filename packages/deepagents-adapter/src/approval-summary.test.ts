import { CanonicalRunEventSchema } from "@marea/protocol";
import { expect, it } from "vitest";

import { collect, MareaFakeModel, runtimeFor, signal } from "./adapter.fixture.js";
import { createInMemoryCheckpointForTest } from "./checkpoint.boundary.js";
import type { ApprovalTool } from "./contracts.js";

// The default upstream review text embeds every argument of the call, here a whole file; the
// client sends the description as the `summary` of approval-requested, bounded to 2048.
it("keeps the review text of an ordinary 4 KiB write within the protocol's summary bound", async () => {
  const tool: ApprovalTool = {
    name: "marea_write_file",
    description: "Write a file",
    approvalSummary: "Escribir un fichero del proyecto",
    execute: () => Promise.resolve("written"),
  };
  const content = "console.log('hola');\n".repeat(200); // About 4 KiB, an ordinary file.
  const model = new MareaFakeModel().respondWithTools([
    { name: "marea_write_file", id: "w1", args: { path: "main.js", content } },
  ]);
  const events = await collect(
    runtimeFor(model, tool, createInMemoryCheckpointForTest()).streamMessage(
      { sessionId: "run:a", messageId: "message:a", text: "Escribe" },
      signal(),
    ),
  );
  const approval = events.find((event) => event.type === "tool-approval-required");
  if (approval?.type !== "tool-approval-required") throw new Error("no approval");
  const parsed = CanonicalRunEventSchema.safeParse({
    eventType: "approval-requested",
    eventId: "event-1",
    sequence: 1,
    occurredAt: "2026-11-27T10:00:00.000Z",
    approvalId: "approval-1",
    messageId: "message:a",
    tool: "write_file",
    summary: approval.description,
    path: "main.js",
    content: content.slice(0, 65_536),
    truncated: false,
  });
  expect(approval.description).toBe("Escribir un fichero del proyecto");
  expect(parsed.success).toBe(true);
});
