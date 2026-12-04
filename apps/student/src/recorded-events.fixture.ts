import { CanonicalRunEventSchema, type CanonicalRunEvent } from "@marea/protocol";

export type EventBody = { readonly eventType: CanonicalRunEvent["eventType"] } & Readonly<
  Record<string, string | number | boolean | readonly string[] | readonly object[]>
>;

/** The events of a session in order, starting with its activation. */
export function recordedEvents(...bodies: readonly EventBody[]): readonly CanonicalRunEvent[] {
  return [{ eventType: "run-activated" } as const, ...bodies].map((body, index) =>
    CanonicalRunEventSchema.parse({
      eventId: `event:recorded-${String(index + 1)}`,
      occurredAt: "2026-09-03T10:00:00.000Z",
      sequence: index + 1,
      ...body,
    }),
  );
}

export function asked(messageId: string, content: string): EventBody {
  return { eventType: "student-message", messageId, content };
}

export function answered(messageId: string, content: string): EventBody {
  return { eventType: "assistant-message", messageId, content };
}

export function ended(messageId: string, state: "completed" | "cancelled"): EventBody {
  return { eventType: "turn-ended", messageId, state };
}
