import { describe, expect, it, vi } from "vitest";

import {
  TurnFailureSignal,
  type ConversationPendingTurn,
  type ConversationSnapshot,
  type TurnFailureInfo,
} from "./conversation-contracts.js";
import { createConversationController } from "./conversation-controller.js";

const STARTUP = "marea:tutor-startup";

const definitive: TurnFailureInfo = {
  code: "startup.read-only",
  detail: "StartupReadOnlyError",
  hasPrefix: false,
  kind: "unexpected",
  recoverable: true,
  retryable: false,
};

async function settle(): Promise<void> {
  for (let index = 0; index < 10; index += 1) await Promise.resolve();
}

function target(attempts: (TurnFailureInfo | "unclassified" | "ok")[], failure?: TurnFailureInfo) {
  const snapshots: ConversationSnapshot[] = [];
  const calls: { readonly text: string; readonly messageId: string }[] = [];
  const onMessage = vi.fn((text: string, _signal: AbortSignal, messageId: string) => {
    calls.push({ messageId, text });
    const next = attempts.shift() ?? "ok";
    if (next === "ok") return Promise.resolve();
    return Promise.reject(next === "unclassified" ? new Error() : new TurnFailureSignal(next));
  });
  const initialTurn: ConversationPendingTurn = {
    assistantText: "",
    kind: "startup",
    messageId: STARTUP,
    text: "",
    ...(failure === undefined ? {} : { failure }),
  };
  const controller = createConversationController({
    initialTurn,
    nextMessageId: () => "message:question",
    onExit: vi.fn(),
    onMessage,
    view: { dispose: vi.fn(), render: (snapshot) => snapshots.push(snapshot) },
  });
  return { calls, controller, onMessage, snapshots };
}

describe("a tutor startup that failed for good", () => {
  it("offers /retry without retrying behind the student's back", async () => {
    const subject = target([definitive]);
    expect(subject.controller.resumeTurn()).toBe(true);
    await settle();

    expect(subject.calls).toHaveLength(1);
    expect(subject.controller.snapshot()).toMatchObject({
      failure: { ...definitive, retryable: true, startup: true },
      status: "failed",
    });
    expect(subject.controller.handle({ type: "retry" })).toBe(true);
    await settle();
    expect(subject.calls).toEqual([
      { messageId: STARTUP, text: "" },
      { messageId: STARTUP, text: "" },
    ]);
    expect(subject.controller.snapshot().status).toBe("streaming");
  });

  it("lets the student's question start the conversation instead", async () => {
    const subject = target([definitive]);
    subject.controller.resumeTurn();
    await settle();

    expect(subject.controller.handle({ type: "submit", text: "¿Qué hago?" })).toBe(true);
    await settle();

    expect(subject.calls.at(-1)).toEqual({ messageId: "message:question", text: "¿Qué hago?" });
  });

  it("explains a second failure of the student's question as any other turn", async () => {
    const subject = target([definitive, definitive]);
    subject.controller.resumeTurn();
    await settle();
    subject.controller.handle({ type: "submit", text: "¿Qué hago?" });
    await settle();

    expect(subject.controller.snapshot().failure).toEqual(definitive);
    expect(subject.controller.handle({ type: "retry" })).toBe(false);
  });

  it("offers the same choices when Marea restarts after the failure", async () => {
    const subject = target([], definitive);
    expect(subject.controller.snapshot()).toMatchObject({
      failure: { ...definitive, retryable: true, startup: true },
      status: "failed",
    });
    expect(subject.controller.resumeTurn()).toBe(false);
    expect(subject.controller.handle({ type: "retry" })).toBe(true);
    await settle();
    expect(subject.calls).toEqual([{ messageId: STARTUP, text: "" }]);
  });

  it("still offers a retry when the failure could not be classified", async () => {
    const subject = target(["unclassified"]);
    subject.controller.resumeTurn();
    await settle();

    expect(subject.controller.snapshot().failure).toEqual({
      detail: "",
      hasPrefix: false,
      kind: "unexpected",
      recoverable: true,
      retryable: true,
      startup: true,
    });
  });

  it("does not offer anything when the session itself is gone", async () => {
    const gone: TurnFailureInfo = {
      detail: "",
      hasPrefix: false,
      kind: "session-expired",
      recoverable: false,
      retryable: false,
    };
    const subject = target([gone]);
    subject.controller.resumeTurn();
    await settle();
    expect(subject.controller.snapshot().failure).toEqual(gone);
    expect(subject.controller.handle({ type: "retry" })).toBe(false);
    expect(target([], gone).controller.snapshot().failure).toEqual(gone);
  });

  it("keeps ordinary failures as they were classified", () => {
    const controller = createConversationController({
      initialTurn: {
        assistantText: "",
        failure: definitive,
        messageId: "message:earlier",
        text: "Earlier",
      },
      onExit: vi.fn(),
      onMessage: () => Promise.resolve(),
      view: { dispose: vi.fn(), render: vi.fn() },
    });
    expect(controller.snapshot().failure).toEqual(definitive);
    expect(controller.handle({ type: "retry" })).toBe(false);
  });
});
