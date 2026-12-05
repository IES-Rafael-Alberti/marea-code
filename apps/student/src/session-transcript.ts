import type { RestoredStep, RestoredTurn } from "@marea/deepagents-adapter";
import { STARTUP_MESSAGE_ID, type CanonicalRunEvent } from "@marea/protocol";
import type { ConversationMessage } from "@marea/student-tui";
import * as z from "zod";

import { rejectionReason } from "./rejection-reason.js";

/** One turn of a session as its recorded events tell it. */
export interface TranscriptTurn {
  readonly kind?: "startup" | undefined;
  readonly messageId: string;
  /** What the student wrote; empty for the tutor startup. */
  readonly text: string;
  readonly state: "completed" | "cancelled" | "unfinished";
  readonly answer: string;
  readonly steps: readonly RestoredStep[];
}

interface RecordedCall {
  readonly name: string;
  readonly arguments: Readonly<Record<string, string>> | null;
  /** How much of the answer came before the call. */
  readonly offset: number;
  readonly result: string | null;
}

interface RecordedTurn extends Omit<TranscriptTurn, "steps" | "state" | "answer"> {
  readonly calls: Map<string, RecordedCall>;
  state: TranscriptTurn["state"];
  answer: string;
  offset: number;
}

const ArgumentsSchema = z.record(z.string(), z.string());

/** The recorded arguments of a call, or null when they were stored cut short. */
function recordedArguments(text: string | undefined): RecordedCall["arguments"] {
  try {
    return ArgumentsSchema.parse(JSON.parse(String(text)));
  } catch {
    return null;
  }
}

/** What was said and done, in order. A call without arguments or result tells the tutor nothing. */
function stepsOf(turn: RecordedTurn): readonly RestoredStep[] {
  const steps: RestoredStep[] = [];
  let position = 0;
  const say = (end: number): void => {
    const text = turn.answer.slice(position, end);
    if (text.length > 0) steps.push({ type: "text", text });
    position = Math.max(position, end);
  };
  for (const call of turn.calls.values()) {
    if (call.arguments === null || call.result === null) continue;
    say(call.offset);
    steps.push({
      type: "tool",
      name: call.name,
      arguments: call.arguments,
      result: call.result,
    });
  }
  say(turn.answer.length);
  return steps;
}

class Transcript {
  readonly #turns = new Map<string, RecordedTurn>();
  #latest: RecordedTurn | undefined;

  add(event: CanonicalRunEvent): void {
    if (event.eventType === "student-message") {
      this.#open(event.messageId ?? `restored:${String(event.sequence)}`, event.content);
    } else if (event.eventType === "tutor-startup") {
      const turn =
        this.#turns.get(STARTUP_MESSAGE_ID) ?? this.#open(STARTUP_MESSAGE_ID, "", "startup");
      turn.state = event.state === "started" ? "unfinished" : event.state;
    } else {
      // Older clients did not say which turn an event belongs to.
      const messageId = "messageId" in event ? event.messageId : undefined;
      const turn = messageId === undefined ? this.#latest : this.#turns.get(messageId);
      if (turn !== undefined) recordIn(turn, event);
    }
  }

  turns(): readonly TranscriptTurn[] {
    return [...this.#turns.values()].map((turn) => ({
      kind: turn.kind,
      messageId: turn.messageId,
      text: turn.text,
      state: turn.state,
      answer: turn.answer,
      steps: stepsOf(turn),
    }));
  }

  #open(messageId: string, text: string, kind?: "startup"): RecordedTurn {
    const turn: RecordedTurn = {
      kind,
      messageId,
      text,
      state: "unfinished",
      answer: "",
      calls: new Map(),
      offset: 0,
    };
    this.#turns.set(messageId, turn);
    this.#latest = turn;
    return turn;
  }
}

function recordIn(turn: RecordedTurn, event: CanonicalRunEvent): void {
  const answerCall = (callId: string, result: string): void => {
    const call = turn.calls.get(callId);
    if (call !== undefined) turn.calls.set(callId, { ...call, result });
  };
  const startCall = (callId: string, call: Omit<RecordedCall, "offset">): void => {
    turn.calls.set(callId, { ...call, offset: turn.offset });
  };
  switch (event.eventType) {
    case "assistant-message":
      turn.answer = event.content;
      // Older clients recorded the answer and nothing else when a turn ended.
      turn.state = "completed";
      break;
    case "turn-ended":
      turn.state = event.state;
      break;
    case "tool-started":
      turn.offset = event.assistantTextOffset ?? turn.offset;
      startCall(event.callId, {
        name: event.name,
        arguments: recordedArguments(event.arguments),
        result: null,
      });
      break;
    case "tool-finished":
      answerCall(event.callId, event.result);
      break;
    case "approval-requested":
      startCall(event.approvalId, {
        name: event.tool,
        arguments:
          event.tool === "write_file"
            ? { path: event.path ?? "", content: event.content ?? "" }
            : recordedArguments(event.content),
        result: null,
      });
      break;
    case "approval-resolved":
      if (event.decision === "rejected")
        answerCall(
          event.approvalId,
          rejectionReason(event.reason, "The student rejected this operation."),
        );
      break;
    case "workspace-edit": {
      const { digest, operation, path } = event;
      answerCall(event.approvalId, JSON.stringify({ digest, operation, path }));
      break;
    }
    case "questions-resolved":
      startCall(`questions:${event.interruptId}`, {
        name: "marea_ask_user",
        arguments: { questions: JSON.stringify(event.questions) },
        result: JSON.stringify({ answers: event.answers }),
      });
      break;
    default:
  }
}

export function sessionTranscript(events: readonly CanonicalRunEvent[]): readonly TranscriptTurn[] {
  const transcript = new Transcript();
  for (const event of events) transcript.add(event);
  return transcript.turns();
}

/** The question left without an answer, which is asked again on this computer. */
export function unansweredTurn(turns: readonly TranscriptTurn[]): TranscriptTurn | null {
  const last = turns.at(-1);
  return last?.state === "unfinished" && last.kind !== "startup" ? last : null;
}

/**
 * The conversation as the tutor remembers it: a completed turn whole, and only the question of one
 * that was cancelled or failed.
 */
export function tutorMemory(
  turns: readonly TranscriptTurn[],
  startupInstructions: string | undefined,
): readonly RestoredTurn[] {
  return turns.flatMap((turn): RestoredTurn[] => {
    const { messageId } = turn;
    if (turn.kind === "startup")
      return turn.state === "completed" && startupInstructions !== undefined
        ? [{ kind: "startup", messageId, text: startupInstructions, reply: turn.steps }]
        : [];
    return [{ messageId, text: turn.text, reply: turn.state === "completed" ? turn.steps : [] }];
  });
}

/** The conversation as the student saw it, without the turn that is about to continue. */
export function shownMessages(
  turns: readonly TranscriptTurn[],
  pendingMessageId: string | undefined,
): readonly ConversationMessage[] {
  return turns
    .filter((turn) => turn.messageId !== pendingMessageId)
    .flatMap((turn): ConversationMessage[] => [
      ...(turn.kind === "startup" ? [] : [{ author: "student" as const, text: turn.text }]),
      ...(turn.answer === "" ? [] : [{ author: "marea" as const, text: turn.answer }]),
    ]);
}
