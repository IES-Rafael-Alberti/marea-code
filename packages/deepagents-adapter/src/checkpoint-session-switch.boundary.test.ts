import { expect, it, vi } from "vitest";

import {
  AIMessage,
  approvalReviewId,
  approvalTurn,
  collect,
  MareaFakeModel,
  runtimeFor,
  signal,
  unusedTool,
  useTemporaryDirectories,
} from "./adapter.fixture.js";
import {
  closeAgentCheckpoint,
  createLocalCheckpoint,
  forgetClosedSession,
  resolveCheckpoint,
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

// The graph saved the approval but the turn journal did not (a crash between both writes): the
// closed run still holds an approval the student can answer, so it must not be forgotten.
it("keeps a closed run whose approval only the graph recorded, across a reopen", async () => {
  const folders = { projectDirectory: temporary(), storageDirectory: temporary() };
  const first = createLocalCheckpoint(folders);
  const saver = resolveCheckpoint(first);
  if (saver === undefined) throw new Error("Expected a durable saver.");
  const record = saver.recordTurn.bind(saver);
  vi.spyOn(saver, "recordTurn").mockImplementation((session, message, turn) =>
    turn.state === "pending-approval"
      ? Promise.reject(new Error("journal unavailable"))
      : record(session, message, turn),
  );
  const model = new MareaFakeModel().respondWithTools([
    { name: "confirm_change", id: "gap-1", args: { path: "notes.txt" } },
  ]);
  await expect(
    collect(
      runtimeFor(model, unusedTool, first).streamMessage(
        { sessionId: "closed-run", messageId: "gap", text: "Cambia notes.txt" },
        signal(),
      ),
    ),
  ).rejects.toMatchObject({ code: "upstream-execution-failed" });
  expect(saver.findTurn("closed-run", "gap")?.state).not.toBe("pending-approval");
  closeAgentCheckpoint(first);

  const reopened = createLocalCheckpoint(folders);
  await forgetClosedSession(reopened, "closed-run");
  await expect(
    runtimeFor(new MareaFakeModel(), unusedTool, reopened).recoverMessage({
      sessionId: "closed-run",
      messageId: "gap",
    }),
  ).resolves.toMatchObject({ type: "pending-approval" });
  closeAgentCheckpoint(reopened);
});
