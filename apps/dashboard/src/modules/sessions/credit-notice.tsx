import type { CanonicalRunEvent } from "@marea/protocol";

import type { SessionsMessages } from "./sessions-messages.js";

/**
 * A turn that failed because the provider account has no credit. The student client names the
 * provider's refusal in the turn-failed category, for example `request-failed/provider.credit-exhausted`.
 */
export function isCreditExhausted(event: CanonicalRunEvent): boolean {
  return event.eventType === "turn-failed" && event.category.endsWith("/provider.credit-exhausted");
}

/** Tells the teacher, above the conversation, that the school's AI service has no credit. */
export function CreditNotice({
  events,
  messages: m,
}: {
  readonly events: readonly CanonicalRunEvent[];
  readonly messages: SessionsMessages;
}) {
  if (!events.some(isCreditExhausted)) return null;
  return (
    <p role="alert" className="credit-notice">
      <strong>{m.creditHeading}</strong> {m.creditNotice}
    </p>
  );
}
