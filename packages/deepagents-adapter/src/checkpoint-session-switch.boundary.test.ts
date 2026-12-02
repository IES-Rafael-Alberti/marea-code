import { expect, it, vi } from "vitest";

import {
  AIMessage,
  approvalReviewId,
  approvalTurn,
  collect,
  MareaFakeModel,
  runtimeFor,
  signal,
  useTemporaryDirectories,
} from "./adapter.fixture.js";
import {
  closeAgentCheckpoint,
  createLocalCheckpoint,
  forgetClosedSession,
} from "./checkpoint.boundary.js";

const temporary = useTemporaryDirectories("marea-session-switch-");

// The folder is used for another run while the first one is still open on the server, with a
// write waiting for the student. Working in the second run must not lose that approval.
it("keeps a pending approval of another open run after working in a new one", async () => {
  const folders = { projectDirectory: temporary(), storageDirectory: temporary() };
  const execute = vi.fn(() => Promise.resolve("written"));
  const writeTool = { name: "marea_write_file", description: "Write a file.", execute };
  const writing = new MareaFakeModel().respond(
    new AIMessage({
      content: "Te propongo esto.",
      tool_calls: [
        { name: "marea_write_file", id: "w-1", args: { path: "a.txt", content: "hola" } },
      ],
    }),
  );
  const first = createLocalCheckpoint(folders);
  const pending = await collect(
    runtimeFor(writing, writeTool, first).streamMessage(
      { sessionId: "run-a", messageId: "a-1", text: "Escribe a.txt" },
      signal(),
    ),
  );
  const reviewId = approvalReviewId(pending);
  const answers = new MareaFakeModel()
    .respond(new AIMessage("Uno."))
    .respond(new AIMessage("Dos."));
  const other = runtimeFor(answers, writeTool, first);
  for (const messageId of ["b-1", "b-2"])
    await collect(other.streamMessage({ sessionId: "run-b", messageId, text: "¿?" }, signal()));
  closeAgentCheckpoint(first);

  const reopened = createLocalCheckpoint(folders);
  const resumed = await collect(
    runtimeFor(
      new MareaFakeModel().respond(new AIMessage("Hecho.")),
      writeTool,
      reopened,
    ).resumeApproval(approvalTurn("run-a", "a-1", reviewId), signal()),
  );
  expect(resumed.at(-1)).toEqual({ type: "turn-completed" });
  expect(execute).toHaveBeenCalledOnce();

  // Closing a run is what lets its conversation go; an approval still waiting keeps a run.
  await forgetClosedSession(reopened, "run-b");
  await expect(
    runtimeFor(new MareaFakeModel(), writeTool, reopened).recoverMessage({
      sessionId: "run-b",
      messageId: "b-2",
    }),
  ).resolves.toBeNull();
  closeAgentCheckpoint(reopened);
});

it("refuses to forget a session through a closed checkpoint handle", async () => {
  const checkpoint = createLocalCheckpoint({
    projectDirectory: temporary(),
    storageDirectory: temporary(),
  });
  closeAgentCheckpoint(checkpoint);
  await expect(forgetClosedSession(checkpoint, "run")).rejects.toThrow(
    "Use an open adapter-created checkpoint handle.",
  );
});
