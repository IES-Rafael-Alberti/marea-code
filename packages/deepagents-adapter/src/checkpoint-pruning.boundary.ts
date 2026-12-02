import * as z from "zod";

/** One stored checkpoint, as the upstream in-memory saver keeps it: data, metadata, parent. */
type StoredCheckpoint = readonly [Uint8Array, Uint8Array, string | undefined];
type CheckpointStorage = Record<string, Record<string, Record<string, StoredCheckpoint>>>;
type PendingWrites = Record<string, Record<string, unknown>>;

interface CheckpointStore {
  readonly storage: CheckpointStorage;
  readonly writes: PendingWrites;
}

/** The conversation lives in the root namespace; subgraph namespaces are left untouched. */
const ROOT_NAMESPACE = "";
const turnMetadataSchema = z.object({ messageId: z.string() }).loose();

function messageIdOf(checkpoint: StoredCheckpoint): string | null {
  try {
    const metadata: unknown = JSON.parse(new TextDecoder().decode(checkpoint[1]));
    const parsed = turnMetadataSchema.safeParse(metadata);
    return parsed.success ? parsed.data.messageId : null;
  } catch {
    return null;
  }
}

/** Checkpoint ids sort by creation time; the same order the upstream saver lists them in. */
function newestFirst(
  checkpoints: Record<string, StoredCheckpoint>,
): readonly (readonly [string, StoredCheckpoint])[] {
  return Object.entries(checkpoints).sort(([left], [right]) => right.localeCompare(left));
}

function writesKey(threadId: string, checkpointId: string): string {
  return JSON.stringify([threadId, ROOT_NAMESPACE, checkpointId]);
}

/** Removes checkpoints of the root namespace; callers never remove the newest one. */
function remove(
  store: CheckpointStore,
  threadId: string,
  checkpoints: Record<string, StoredCheckpoint>,
  checkpointIds: readonly string[],
): void {
  for (const checkpointId of checkpointIds) {
    Reflect.deleteProperty(checkpoints, checkpointId);
    Reflect.deleteProperty(store.writes, writesKey(threadId, checkpointId));
  }
}

/**
 * Every checkpoint of a turn but its newest is superseded: recovery, the session head and the
 * pending approval of a turn are all read from its newest checkpoint, which holds the whole
 * conversation. Keeping each step's copy made the store grow with the square of the session.
 * Returns whether anything was removed.
 */
export function pruneSupersededCheckpoints(store: CheckpointStore, threadId: string): boolean {
  const checkpoints = store.storage[threadId]?.[ROOT_NAMESPACE] ?? {};
  const seen = new Set<string>();
  const superseded = newestFirst(checkpoints)
    .filter(([, checkpoint]) => {
      const messageId = messageIdOf(checkpoint);
      if (messageId === null) return false;
      if (seen.has(messageId)) return true;
      seen.add(messageId);
      return false;
    })
    .map(([checkpointId]) => checkpointId);
  remove(store, threadId, checkpoints, superseded);
  return superseded.length > 0;
}

/** The channel where the graph keeps an interrupt, such as an approval waiting for the student. */
const INTERRUPT_CHANNEL = "__interrupt__";

/** The thread, namespace and checkpoint a set of writes belongs to. */
function writesOwner(key: string): readonly [string, string, string] {
  return z.tuple([z.string(), z.string(), z.string()]).parse(JSON.parse(key));
}

/**
 * Whether a thread's graph may still wait on an interrupt. Each turn keeps only its newest
 * checkpoint, and moving past an interrupt replaces that checkpoint, so an interrupt that is
 * still stored was never answered. It counts even when the turn journal missed it, as after a
 * crash between the two writes. State that cannot be read throws, so nothing is deleted.
 */
export function awaitsInterrupt(store: CheckpointStore, threadId: string): boolean {
  const write = z.tuple([z.string(), z.string(), z.instanceof(Uint8Array)]);
  return Object.entries(store.writes).some(
    ([key, writes]) =>
      writesOwner(key)[0] === threadId &&
      Object.values(writes).some((value) => write.parse(value)[1] === INTERRUPT_CHANNEL),
  );
}

/** Writes recorded for checkpoints that no longer exist, which no reader can reach. */
export function pruneOrphanWrites(store: CheckpointStore): boolean {
  const orphans = Object.keys(store.writes).filter((key) => {
    const [threadId, namespace, checkpointId] = writesOwner(key);
    return store.storage[threadId]?.[namespace]?.[checkpointId] === undefined;
  });
  for (const key of orphans) Reflect.deleteProperty(store.writes, key);
  return orphans.length > 0;
}

/** The checkpoints older than the head, except those of a turn awaiting an approval. */
function beforeHead(
  checkpoints: Record<string, StoredCheckpoint>,
  headId: string,
  awaitsApproval: (messageId: string) => boolean,
): readonly string[] {
  return Object.entries(checkpoints)
    .filter(([checkpointId, checkpoint]) => {
      if (checkpointId.localeCompare(headId) >= 0) return false;
      const messageId = messageIdOf(checkpoint);
      return messageId === null || !awaitsApproval(messageId);
    })
    .map(([checkpointId]) => checkpointId);
}

/**
 * Drops the turns of one session before its head, since the head holds the whole conversation,
 * except a turn still waiting for an approval. Other sessions are never touched here: only the
 * session lifecycle knows when one is closed.
 */
export function pruneBeforeHead(
  store: CheckpointStore,
  sessionId: string,
  headId: string | null,
  awaitsApproval: (messageId: string) => boolean,
): void {
  const checkpoints = store.storage[sessionId]?.[ROOT_NAMESPACE] ?? {};
  if (headId !== null)
    remove(store, sessionId, checkpoints, beforeHead(checkpoints, headId, awaitsApproval));
  pruneOrphanWrites(store);
}
