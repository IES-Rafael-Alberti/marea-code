import { CanonicalRunEventSchema } from "@marea/protocol";
import { expect, it } from "vitest";

import type { TraceUsage } from "./contracts.js";
import { buildSessionTrace } from "./trace-builder.js";

const start = "2026-12-06T00:00:00.000Z";
const event = (sequence: number, body: object) =>
  CanonicalRunEventSchema.parse({
    eventId: `event:${String(sequence)}`,
    sequence,
    occurredAt: start,
    ...body,
  });
const usage: TraceUsage = {
  requestId: "request:one",
  attempt: 1,
  purpose: "tutoring",
  state: "settled",
  inputTokens: 3,
  outputTokens: 7,
  costUnits: 10,
  costUnit: "test-units",
  startedAt: start,
  endedAt: start,
  servedBy: null,
  servedModel: null,
  finishReason: null,
};

it("names each model attempt by the provider's own identifiers, when it has any", () => {
  const trace = buildSessionTrace(
    {
      runId: "run:synthetic",
      studentId: "student:synthetic",
      classId: "class:synthetic",
      model: "model-test",
      provider: "provider-test",
      events: [
        event(1, { eventType: "student-message", content: "Student input" }),
        event(2, {
          eventType: "model-diagnostic",
          requestId: "request:one",
          phase: "request",
          status: "started",
          content: "model input",
          truncated: false,
        }),
      ],
      usage: [
        { ...usage, providerReferences: ["openrouter:gen-1", "openrouter:gen-2"] },
        { ...usage, attempt: 2, providerReferences: [] },
        { ...usage, attempt: 3 },
      ],
    },
    "n",
    "r",
  );
  expect(trace.spans.slice(2).map((span) => span.metadata.providerReferences)).toEqual([
    "openrouter:gen-1 openrouter:gen-2",
    undefined,
    undefined,
  ]);
});
