import { CanonicalRunEventSchema, type CanonicalRunEvent } from "@marea/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { ConversationEvent } from "./conversation-events.js";
import { CreditNotice } from "./credit-notice.js";
import { sessionsMessages } from "./sessions-messages.js";

// The category a student client records for a turn the provider refused with HTTP 402.
let events = 0;
const failed = (category: string): CanonicalRunEvent =>
  CanonicalRunEventSchema.parse({
    eventType: "turn-failed",
    eventId: `event:${String((events += 1))}`,
    sequence: 4,
    occurredAt: "2026-12-02T10:00:00.000Z",
    messageId: "message:1",
    category,
    retryable: false,
  });
const noCredit = failed("request-failed/provider.credit-exhausted");
const html = (text: string) => renderToStaticMarkup(<>{text}</>);

it.each(["es", "en", "eu"] as const)(
  "tells the teacher in %s that the school's AI service ran out of credit",
  (locale) => {
    const m = sessionsMessages(locale);
    const turn = renderToStaticMarkup(<ConversationEvent event={noCredit} messages={m} />);
    expect(turn).toContain(html(m.creditHeading));
    expect(turn).toContain(html(m.creditNotice));
    expect(turn).toContain("request-failed/provider.credit-exhausted");
    const session = renderToStaticMarkup(
      <CreditNotice events={[failed("unexpected/client.Error"), noCredit]} messages={m} />,
    );
    expect(session).toContain('role="alert"');
    expect(session).toContain(html(m.creditNotice));
  },
);

it("keeps other failed turns as they were", () => {
  const m = sessionsMessages("es");
  expect(m.creditNotice).toContain("sin crédito");
  for (const category of [
    "request-failed/provider.invalid-response",
    "request-failed/provider.credit-exhausted.other",
    "provider.credit-exhausted",
  ]) {
    const turn = renderToStaticMarkup(<ConversationEvent event={failed(category)} messages={m} />);
    expect(turn).toContain(html(m.turnFailed));
    expect(turn).not.toContain(html(m.creditNotice));
    expect(renderToStaticMarkup(<CreditNotice events={[failed(category)]} messages={m} />)).toBe(
      "",
    );
  }
});
