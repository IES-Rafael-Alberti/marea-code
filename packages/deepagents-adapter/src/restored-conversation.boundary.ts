import { AIMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";

import type { RestoredTurn } from "./contracts.js";
import { toInternalToolName } from "./tool-names.js";
import { boundToolResult } from "./tool-output.js";
import { createTurnInput } from "./turn-input.boundary.js";

/** The files belong to the student's computer, so what the tutor read there may no longer hold. */
const RESTORED_NOTE = new SystemMessage({
  id: "marea:restored",
  content:
    "The conversation above was restored from the session record, because the student went on with the session at another computer or its local copy was lost. The project files may be different from what you read before: read a file again before you rely on its content or change it. Programs started earlier are no longer running.",
});

/** The messages of a conversation whose memory is not on this computer, as the tutor had them. */
export function restoredMessages(
  turns: readonly RestoredTurn[],
  currentMessageId: string,
): readonly BaseMessage[] {
  const earlier = turns.filter((turn) => turn.messageId !== currentMessageId);
  let calls = 0;
  const messages = earlier.flatMap((turn): BaseMessage[] => {
    const replies: BaseMessage[] = [];
    let text = "";
    for (const step of turn.reply) {
      if (step.type === "text") {
        text += step.text;
        continue;
      }
      calls += 1;
      // Some providers only accept call identifiers of nine letters and digits.
      const id = `r${String(calls).padStart(8, "0")}`;
      const name = toInternalToolName(step.name);
      replies.push(
        new AIMessage({
          content: text,
          tool_calls: [{ type: "tool_call", id, name, args: step.arguments }],
        }),
        new ToolMessage({ content: boundToolResult(step.result), name, tool_call_id: id }),
      );
      text = "";
    }
    if (text.length > 0) replies.push(new AIMessage(text));
    return [createTurnInput(turn), ...replies];
  });
  // Unanswered questions say nothing about the project, so they need no warning.
  return earlier.some((turn) => turn.reply.length > 0) ? [...messages, RESTORED_NOTE] : messages;
}
