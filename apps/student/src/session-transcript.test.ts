import { STARTUP_MESSAGE_ID } from "@marea/protocol";
import { describe, expect, it } from "vitest";

import {
  answered,
  asked,
  ended,
  recordedEvents,
  type EventBody,
} from "./recorded-events.fixture.js";
import {
  sessionTranscript,
  shownMessages,
  tutorMemory,
  unansweredTurn,
} from "./session-transcript.js";
import { DIGEST } from "./student-snapshot.fixture.js";

const M1 = "message:1";

function toolStarted(
  callId: string,
  args: string,
  assistantTextOffset?: number,
  messageId = M1,
): EventBody {
  return {
    eventType: "tool-started",
    messageId,
    callId,
    name: "read_file",
    target: "notes.txt",
    arguments: args,
    truncated: false,
    ...(assistantTextOffset === undefined ? {} : { assistantTextOffset }),
  };
}

function toolFinished(callId: string, result: string): EventBody {
  return {
    eventType: "tool-finished",
    messageId: M1,
    callId,
    result,
    failed: false,
    truncated: false,
  };
}

function stepsOf(...bodies: readonly EventBody[]) {
  return sessionTranscript(recordedEvents(asked(M1, "Help"), ...bodies))[0]?.steps;
}

describe("the transcript of a recorded session", () => {
  it("places what the tutor did between the words it said", () => {
    expect(
      sessionTranscript(
        recordedEvents(
          asked(M1, "Help"),
          toolStarted("call:1", '{"path":"notes.txt"}', 6),
          toolFinished("call:1", "Some notes"),
          toolStarted("call:2", '{"path":"more.txt"}', 6),
          toolFinished("call:2", "More notes"),
          answered(M1, "First.Then."),
          ended(M1, "completed"),
        ),
      ),
    ).toEqual([
      {
        messageId: M1,
        text: "Help",
        state: "completed",
        answer: "First.Then.",
        steps: [
          { type: "text", text: "First." },
          {
            type: "tool",
            name: "read_file",
            arguments: { path: "notes.txt" },
            result: "Some notes",
          },
          {
            type: "tool",
            name: "read_file",
            arguments: { path: "more.txt" },
            result: "More notes",
          },
          { type: "text", text: "Then." },
        ],
      },
    ]);
  });

  it("keeps the order when a call says less of the answer than the one before", () => {
    expect(
      stepsOf(
        toolStarted("call:1", "{}", 6),
        toolFinished("call:1", "one"),
        toolStarted("call:2", "{}", 2),
        toolFinished("call:2", "two"),
        toolStarted("call:3", "{}", 8),
        toolFinished("call:3", "three"),
        toolStarted("call:4", "{}"),
        toolFinished("call:4", "four"),
        answered(M1, "First.Then."),
      )?.map((step) => (step.type === "text" ? step.text : step.result)),
    ).toEqual(["First.", "one", "two", "Th", "three", "four", "en."]);
  });

  it("leaves out calls without arguments or without a result", () => {
    expect(
      stepsOf(
        toolStarted("call:cut", '{"path":"no', 2),
        toolFinished("call:cut", "Cut short"),
        toolStarted("call:list", "[1]", 2),
        toolFinished("call:list", "Not an object"),
        toolStarted("call:open", "{}", 2),
        toolFinished("call:unknown", "Nobody asked"),
        answered(M1, "Done."),
      ),
    ).toEqual([{ type: "text", text: "Done." }]);
  });

  it("remembers approved and rejected changes after the last known words", () => {
    const requested = (approvalId: string, tool: string, extra: Readonly<Record<string, string>>) =>
      ({
        eventType: "approval-requested",
        approvalId,
        messageId: M1,
        tool,
        summary: "Change",
        ...extra,
      }) as const;
    expect(
      stepsOf(
        toolStarted("call:1", "{}", 3),
        toolFinished("call:1", "read"),
        requested("approval:1", "write_file", { path: "a.txt", content: "A" }),
        {
          eventType: "workspace-edit",
          approvalId: "approval:1",
          messageId: M1,
          operation: "created",
          path: "a.txt",
          digest: DIGEST,
        },
        requested("approval:2", "write_file", {}),
        { eventType: "approval-resolved", approvalId: "approval:2", decision: "rejected" },
        requested("approval:3", "execute", { content: '{"command":"ls"}' }),
        {
          eventType: "approval-resolved",
          approvalId: "approval:3",
          decision: "rejected",
          reason: "Not now",
          messageId: M1,
        },
        requested("approval:4", "execute", {}),
        { eventType: "approval-resolved", approvalId: "approval:4", decision: "rejected" },
        requested("approval:5", "execute", { content: "{}" }),
        { eventType: "approval-resolved", approvalId: "approval:5", decision: "approved" },
        answered(M1, "Yes, done."),
      ),
    ).toEqual([
      { type: "text", text: "Yes" },
      { type: "tool", name: "read_file", arguments: {}, result: "read" },
      {
        type: "tool",
        name: "write_file",
        arguments: { path: "a.txt", content: "A" },
        result: JSON.stringify({ digest: DIGEST, operation: "created", path: "a.txt" }),
      },
      {
        type: "tool",
        name: "write_file",
        arguments: { path: "", content: "" },
        result: "The student rejected this operation.",
      },
      { type: "tool", name: "execute", arguments: { command: "ls" }, result: "Not now" },
      { type: "text", text: ", done." },
    ]);
  });

  it("remembers the questions the tutor asked and their answers", () => {
    const questions = [{ text: "Which one?", choices: ["A"], required: true }];
    const resolved = (interruptId: string, answer: string) =>
      ({
        eventType: "questions-resolved",
        messageId: M1,
        interruptId,
        questions,
        answers: [answer],
        cancelled: false,
      }) as const;
    expect(
      stepsOf(resolved("interrupt:1", "A"), resolved("interrupt:2", "B"), answered(M1, "Good.")),
    ).toEqual([
      ...["A", "B"].map((answer) => ({
        type: "tool",
        name: "marea_ask_user",
        arguments: { questions: JSON.stringify(questions) },
        result: JSON.stringify({ answers: [answer] }),
      })),
      { type: "text", text: "Good." },
    ]);
  });

  it("follows older clients that did not name the turn, and ignores turns it does not know", () => {
    const turns = sessionTranscript(
      recordedEvents(
        { eventType: "assistant-message", content: "Before any question" },
        { eventType: "student-message", content: "Old question" },
        { eventType: "assistant-message", content: "Old answer" },
        answered("message:unknown", "Stray"),
        { eventType: "turn-failed", messageId: M1, category: "x", retryable: true },
      ),
    );
    expect(turns).toEqual([
      {
        messageId: "restored:3",
        text: "Old question",
        state: "completed",
        answer: "Old answer",
        steps: [{ type: "text", text: "Old answer" }],
      },
    ]);
  });

  it("reads the tutor startup as a turn of its own", () => {
    const startup = (state: "started" | "completed" | "cancelled") =>
      ({ eventType: "tutor-startup", state }) as const;
    const read = (...bodies: readonly EventBody[]) =>
      sessionTranscript(recordedEvents(...bodies))[0];
    expect(read(startup("started"))).toEqual({
      kind: "startup",
      messageId: STARTUP_MESSAGE_ID,
      text: "",
      state: "unfinished",
      answer: "",
      steps: [],
    });
    const welcome = answered(STARTUP_MESSAGE_ID, "Welcome");
    expect(read(startup("started"), welcome, startup("completed"))).toMatchObject({
      state: "completed",
      answer: "Welcome",
    });
    expect(read(startup("started"), welcome, startup("cancelled"))).toMatchObject({
      state: "cancelled",
      answer: "Welcome",
    });
  });
});

describe("what is brought back of a recorded session", () => {
  const turns = sessionTranscript(
    recordedEvents(
      { eventType: "tutor-startup", state: "started" },
      answered(STARTUP_MESSAGE_ID, "Welcome"),
      { eventType: "tutor-startup", state: "completed" },
      asked(M1, "First"),
      answered(M1, "One"),
      ended(M1, "completed"),
      asked("message:2", "Second"),
      answered("message:2", "Half"),
      ended("message:2", "cancelled"),
      asked("message:3", "Third"),
    ),
  );

  it("gives the tutor whole completed turns and only the question of the others", () => {
    expect(tutorMemory(turns, "Greet the student.")).toEqual([
      {
        kind: "startup",
        messageId: STARTUP_MESSAGE_ID,
        text: "Greet the student.",
        reply: [{ type: "text", text: "Welcome" }],
      },
      { messageId: M1, text: "First", reply: [{ type: "text", text: "One" }] },
      { messageId: "message:2", text: "Second", reply: [] },
      { messageId: "message:3", text: "Third", reply: [] },
    ]);
  });

  it("leaves out a startup without its instructions or that was never completed", () => {
    expect(tutorMemory(turns.slice(0, 1), undefined)).toEqual([]);
    for (const state of ["started", "cancelled"] as const)
      expect(
        tutorMemory(
          sessionTranscript(recordedEvents({ eventType: "tutor-startup", state })),
          "Greet the student.",
        ),
      ).toEqual([]);
  });

  it("shows the student what both said, without the turn about to continue", () => {
    const before = [
      { author: "marea", text: "Welcome" },
      { author: "student", text: "First" },
      { author: "marea", text: "One" },
      { author: "student", text: "Second" },
      { author: "marea", text: "Half" },
    ];
    expect(shownMessages(turns, "message:3")).toEqual(before);
    expect(shownMessages(turns, undefined)).toEqual([
      ...before,
      { author: "student", text: "Third" },
    ]);
  });

  it("asks again only the last question, when it has no answer", () => {
    expect(unansweredTurn(turns)).toMatchObject({ messageId: "message:3", text: "Third" });
    expect(unansweredTurn(turns.slice(0, 3))).toBeNull();
    expect(unansweredTurn(turns.slice(0, 2))).toBeNull();
    expect(unansweredTurn([])).toBeNull();
    expect(
      unansweredTurn(
        sessionTranscript(recordedEvents({ eventType: "tutor-startup", state: "started" })),
      ),
    ).toBeNull();
  });
});
