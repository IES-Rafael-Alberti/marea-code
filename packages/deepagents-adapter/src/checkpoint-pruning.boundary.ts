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

/** Writes recorded for checkpoints that no longer exist, which no reader can reach. */
export function pruneOrphanWrites(store: CheckpointStore): boolean {
  const orphans = Object.keys(store.writes).filter((key) => {
    const [threadId, namespace, checkpointId] = z
      .tuple([z.string(), z.string(), z.string()])
      .parse(JSON.parse(key));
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
 * Keeps one session: every other thread belongs to a run this store will not resume. In the
 * session, the turns before its head are dropped, since the head holds the whole conversation,
 * except a turn still waiting for an approval. Returns the removed thread ids.
 */
export function retainSession(
  store: CheckpointStore,
  sessionId: string,
  headId: string | null,
  awaitsApproval: (messageId: string) => boolean,
): readonly string[] {
  const others = Object.keys(store.storage).filter((threadId) => threadId !== sessionId);
  for (const threadId of others) Reflect.deleteProperty(store.storage, threadId);
  const checkpoints = store.storage[sessionId]?.[ROOT_NAMESPACE] ?? {};
  if (headId !== null)
    remove(store, sessionId, checkpoints, beforeHead(checkpoints, headId, awaitsApproval));
  pruneOrphanWrites(store);
  return others;
}
