import type { InferenceMessage } from "@marea/plugin-api";

/** Asks the model to begin without being a sentence in any language. */
const OPENING_TURN: InferenceMessage = Object.freeze({ content: "/start", role: "user" });

/**
 * The tutor speaks first, so its conversation starts with system messages only. Some providers
 * do not open the model's answer without a user message: the model then writes its reasoning as
 * text until it runs out of room and never calls a tool. A conversation that does not start with
 * a user message gets one here, on its way to the provider, so it never reaches the student, the
 * session record or its evaluation. It keeps its place on later turns.
 */
export function withOpeningTurn(messages: readonly InferenceMessage[]): InferenceMessage[] {
  const first = messages.findIndex((message) => message.role !== "system");
  const start = first === -1 ? messages.length : first;
  return messages[start]?.role === "user"
    ? [...messages]
    : [...messages.slice(0, start), OPENING_TURN, ...messages.slice(start)];
}
