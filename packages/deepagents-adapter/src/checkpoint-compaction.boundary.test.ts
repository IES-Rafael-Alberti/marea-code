import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serialize } from "node:v8";

import type { RunnableConfig } from "@langchain/core/runnables";
import { expect, it, vi } from "vitest";

import { useTemporaryDirectories } from "./adapter.fixture.js";
import {
  createCheckpointFileOperations,
  DurableFileSaver,
  MemoryTurnSaver,
} from "./durable-checkpoint.boundary.js";

const temporaryRoot = useTemporaryDirectories("marea-checkpoint-compaction-");
const completed = { state: "completed" as const, events: [{ type: "turn-completed" as const }] };
const waiting = {
  state: "pending-approval" as const,
  events: [{ type: "assistant-text-delta" as const, text: "Te propongo un cambio." }],
};

const emptyCheckpoint = (id: string) => ({
  id,
  v: 4,
  ts: "2026-11-30T10:00:00.000Z",
  versions_seen: {},
  channel_versions: {},
  channel_values: {},
});

function putCheckpoint(
  saver: MemoryTurnSaver,
  sessionId: string,
  messageId: string,
  checkpointId: string,
): Promise<RunnableConfig> {
  const config = { metadata: { messageId }, configurable: { thread_id: sessionId } };
  return saver.put(config, emptyCheckpoint(checkpointId), { step: 1, source: "loop", parents: {} });
}

it("forgets other sessions and the turns before the head, never a pending approval", async () => {
  const saver = new MemoryTurnSaver();
  await putCheckpoint(saver, "closed-run", "old", "001");
  await saver.recordTurn("closed-run", "old", completed);
  await putCheckpoint(saver, "class", "first", "002");
  await putCheckpoint(saver, "class", "approval", "003");
  await saver.recordTurn("class", "approval", waiting);
  await putCheckpoint(saver, "class", "second", "004");
  await saver.recordTurn("class", "second", completed);
  const head = await putCheckpoint(saver, "class", "third", "005");
  await saver.recordTurn("class", "third", completed);

  await saver.compactSession("class", head);

  expect(Object.keys(saver.storage)).toEqual(["class"]);
  expect(Object.keys(saver.storage.class?.[""] ?? {}).sort()).toEqual(["003", "005"]);
  expect(saver.findTurn("closed-run", "old")).toBeNull();
  expect(saver.findTurn("class", "second")).toEqual(completed);
  await expect(saver.findTurnCheckpoint("class", "approval")).resolves.toMatchObject({
    configurable: { checkpoint_id: "003" },
  });
  await saver.compactSession("class", null);
  expect(Object.keys(saver.storage.class?.[""] ?? {}).sort()).toEqual(["003", "005"]);
});

it("writes a compacted session and reopens it", async () => {
  const statePath = join(temporaryRoot(), "checkpoints.bin");
  const saver = new DurableFileSaver(statePath);
  await putCheckpoint(saver, "closed-run", "old", "001");
  const head = await putCheckpoint(saver, "class", "turn", "002");
  await saver.compactSession("class", head);
  expect(Object.keys(new DurableFileSaver(statePath).storage)).toEqual(["class"]);
});

it("prunes and rewrites a store saved before pruning instead of setting it aside", () => {
  const statePath = join(temporaryRoot(), "checkpoints.bin");
  const step = (messageId: string): [Uint8Array, Uint8Array, undefined] => [
    new Uint8Array(1024 * 1024),
    new TextEncoder().encode(JSON.stringify({ messageId })),
    undefined,
  ];
  const steps = Object.fromEntries(
    Array.from({ length: 70 }, (_, index) => [String(index).padStart(3, "0"), step("long")]),
  );
  writeFileSync(
    statePath,
    serialize({
      version: 1,
      storage: { class: { "": { ...steps, "070": step("approval") } } },
      writes: { [JSON.stringify(["class", "", "000"])]: {} },
      turns: { [`${JSON.stringify("class")}\u0000${JSON.stringify("approval")}`]: waiting },
    }),
  );
  expect(statSync(statePath).size).toBeGreaterThan(64 * 1024 * 1024);

  const saver = new DurableFileSaver(statePath);

  expect(Object.keys(saver.storage.class?.[""] ?? {}).sort()).toEqual(["069", "070"]);
  expect(saver.writes).toEqual({});
  expect(saver.findTurn("class", "approval")).toEqual(waiting);
  expect(statSync(statePath).size).toBeLessThan(3 * 1024 * 1024);
  expect(Object.keys(new DurableFileSaver(statePath).storage.class?.[""] ?? {})).toHaveLength(2);
});

it("leaves an already pruned store untouched when opening it", () => {
  const statePath = join(temporaryRoot(), "checkpoints.bin");
  writeFileSync(statePath, serialize({ version: 1, storage: {}, writes: {} }));
  const operations = { ...createCheckpointFileOperations(), open: vi.fn() };
  new DurableFileSaver(statePath, operations);
  expect(operations.open).not.toHaveBeenCalled();
});

it("drops orphan writes of a pruned store when opening it", () => {
  const statePath = join(temporaryRoot(), "checkpoints.bin");
  writeFileSync(
    statePath,
    serialize({ version: 1, storage: {}, writes: { [JSON.stringify(["gone", "", "1"])]: {} } }),
  );
  new DurableFileSaver(statePath);
  expect(new DurableFileSaver(statePath).writes).toEqual({});
});

it("writes changes queued together once, and every caller waits for the write", async () => {
  const statePath = join(temporaryRoot(), "checkpoints.bin");
  const operations = createCheckpointFileOperations();
  const replace = vi.spyOn(operations, "replace");
  const saver = new DurableFileSaver(statePath, operations);
  const first = saver.recordTurn("class", "one", completed);
  const second = saver.recordTurn("class", "two", completed);
  const third = saver.recordTurn("class", "three", completed);
  await Promise.all([first, second, third]);
  // Changes made before a queued write starts share it.
  expect(replace).toHaveBeenCalledTimes(1);
  const reopened = new DurableFileSaver(statePath);
  expect(["one", "two", "three"].map((id) => reopened.findTurn("class", id))).toEqual([
    completed,
    completed,
    completed,
  ]);
  await saver.recordTurn("class", "four", completed);
  expect(replace).toHaveBeenCalledTimes(2);
});
