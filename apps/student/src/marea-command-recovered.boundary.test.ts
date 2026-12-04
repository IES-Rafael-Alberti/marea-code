import type { ConversationTuiOptions } from "@marea/student-tui";
import { expect, it, vi } from "vitest";

import {
  commandOptions,
  conversationSession,
  testConversationRuntime,
} from "./command-options.fixture.js";
import { executeMareaCommand } from "./marea-command.boundary.js";

it.each([
  ["message:pending", { messageId: "message:pending", text: "Again", assistantText: "" }],
  [undefined, null],
])("shows the conversation so far, without the turn %s that continues", async (id, pending) => {
  const messages = [{ author: "student", text: "Earlier" }] as const;
  const conversation = vi.fn(() => messages);
  const started: ConversationTuiOptions[] = [];
  const outcome = Promise.resolve({ exitCode: 0, reason: "closed" as const });
  await executeMareaCommand(commandOptions(), {
    createApplication: () =>
      Promise.resolve({
        controller: {
          close: () => Promise.resolve(),
          conversation,
          pendingTurn: () => Promise.resolve(pending),
          sendMessage: () => Promise.resolve(),
          start: () =>
            Promise.resolve({
              classroomDisplayName: "Physics",
              projectDisplayName: "project-one",
              runId: "run:1",
              snapshot: { modelAlias: "marea" },
            }),
        },
        dispose: () => undefined,
      }),
    ...testConversationRuntime((options) => {
      started.push(options);
      return Promise.resolve(conversationSession(outcome));
    }),
  });
  expect(conversation).toHaveBeenCalledExactlyOnceWith(id);
  expect(started[0]?.initialMessages).toBe(messages);
});
