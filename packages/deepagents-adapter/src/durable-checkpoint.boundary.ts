import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { serialize } from "node:v8";

import type { RunnableConfig } from "@langchain/core/runnables";
import {
  BaseCheckpointSaver,
  MemorySaver,
  type Checkpoint,
  type CheckpointMetadata,
  type PendingWrite,
} from "@langchain/langgraph-checkpoint";
import * as z from "zod";

import {
  awaitsInterrupt,
  pruneOrphanWrites,
  pruneSupersededCheckpoints,
  pruneBeforeHead,
} from "./checkpoint-pruning.boundary.js";
import { invalidCheckpointState, readPersistedState } from "./checkpoint-state.boundary.js";
import type { AgentEvent } from "./contracts.js";
import type { SupersededText } from "./superseded-text.js";

const checkpointConfigSchema = z.object({
  checkpoint_id: z.string(),
  checkpoint_ns: z.string().optional(),
  thread_id: z.string(),
});
const turnMetadataSchema = z.object({ messageId: z.string() }).loose();
export interface CheckpointTurnRecord {
  readonly state: "pending-approval" | "in-progress" | "completed" | "cancelled";
  readonly events: readonly AgentEvent[];
  /** Text the caller was told to discard when an interrupted model call was made again. */
  readonly superseded?: SupersededText | undefined;
}

export interface RuntimeCheckpointSaver extends BaseCheckpointSaver {
  findTurn(sessionId: string, messageId: string): CheckpointTurnRecord | null;
  findTurnCheckpoint(sessionId: string, messageId: string): Promise<RunnableConfig | null>;
  findSessionHead(
    sessionId: string,
    isCompleted: (config: RunnableConfig) => Promise<boolean>,
  ): Promise<RunnableConfig | null>;
  recordTurn(sessionId: string, messageId: string, record: CheckpointTurnRecord): Promise<void>;
  cancelTurn(sessionId: string, messageId: string, events: readonly AgentEvent[]): Promise<void>;
  /**
   * Keeps only what the session needs once a new message starts from `head`: the turns before
   * the head are forgotten, except a turn awaiting an approval. Other sessions are kept.
   */
  compactSession(sessionId: string, head: RunnableConfig | null): Promise<void>;
  /** Forgets a session its owner knows is closed, unless one of its turns awaits an approval. */
  forgetClosedSession(sessionId: string): Promise<void>;
  deleteThread(threadId: string): Promise<void>;
}

export interface CheckpointFileOperations {
  readonly close: (descriptor: number) => void;
  readonly flush: (descriptor: number) => void;
  readonly open: (path: string, flags: number, mode?: number) => number;
  readonly remove: (path: string) => void;
  readonly replace: (source: string, destination: string) => void;
  readonly write: (descriptor: number, data: Uint8Array) => void;
}

export function createCheckpointFileOperations(): CheckpointFileOperations {
  return {
    close: closeSync,
    flush: fsyncSync,
    open: (path, flags, mode) => openSync(path, flags, mode),
    remove: unlinkSync,
    replace: renameSync,
    write: (descriptor, data) => {
      writeFileSync(descriptor, data);
    },
  };
}

export class MemoryTurnSaver extends MemorySaver implements RuntimeCheckpointSaver {
  protected readonly turns = new Map<string, CheckpointTurnRecord>();

  override async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
  ): Promise<RunnableConfig> {
    const saved = await super.put(config, checkpoint, metadataWithMessageId(config, metadata));
    pruneSupersededCheckpoints(this, checkpointConfigSchema.parse(saved.configurable).thread_id);
    return saved;
  }

  compactSession(sessionId: string, head: RunnableConfig | null): Promise<void> {
    const headId = head === null ? null : checkpointConfigSchema.parse(head.configurable);
    pruneBeforeHead(
      this,
      sessionId,
      headId?.checkpoint_id ?? null,
      (messageId) => this.turns.get(turnKey(sessionId, messageId))?.state === "pending-approval",
    );
    return Promise.resolve();
  }

  async forgetClosedSession(sessionId: string): Promise<void> {
    const turns = [...this.turns].filter(([key]) => key.startsWith(threadPrefix(sessionId)));
    if (turns.some(([, record]) => record.state === "pending-approval")) return;
    if (awaitsInterrupt(this, sessionId)) return;
    await this.deleteThread(sessionId);
  }

  override async deleteThread(threadId: string): Promise<void> {
    await super.deleteThread(threadId);
    for (const key of this.turns.keys()) {
      if (key.startsWith(threadPrefix(threadId))) this.turns.delete(key);
    }
  }

  findTurn(sessionId: string, messageId: string): CheckpointTurnRecord | null {
    return this.turns.get(turnKey(sessionId, messageId)) ?? null;
  }

  async findTurnCheckpoint(sessionId: string, messageId: string): Promise<RunnableConfig | null> {
    for await (const tuple of this.list(
      { configurable: { thread_id: sessionId } },
      { filter: { messageId }, limit: 1 },
    )) {
      return tuple.config;
    }
    return null;
  }

  async findSessionHead(
    sessionId: string,
    isCompleted: (config: RunnableConfig) => Promise<boolean>,
  ): Promise<RunnableConfig | null> {
    for await (const tuple of this.list({ configurable: { thread_id: sessionId } })) {
      if (
        turnMetadataSchema.safeParse(tuple.metadata).success &&
        (await isCompleted(tuple.config))
      ) {
        return tuple.config;
      }
    }
    return null;
  }

  recordTurn(sessionId: string, messageId: string, record: CheckpointTurnRecord): Promise<void> {
    this.turns.set(turnKey(sessionId, messageId), structuredClone(record));
    return Promise.resolve();
  }

  async cancelTurn(
    sessionId: string,
    messageId: string,
    events: readonly AgentEvent[],
  ): Promise<void> {
    await this.removeTurnCheckpoints(sessionId, messageId);
    // Writes may still arrive for a step of the turn after its next step replaced it.
    pruneOrphanWrites(this);
    this.turns.set(turnKey(sessionId, messageId), {
      state: "cancelled",
      events: structuredClone(events),
    });
  }

  private async removeTurnCheckpoints(sessionId: string, messageId: string): Promise<void> {
    const checkpoints: RunnableConfig[] = [];
    for await (const tuple of this.list(
      { configurable: { thread_id: sessionId } },
      { filter: { messageId } },
    )) {
      checkpoints.push(tuple.config);
    }
    for (const config of checkpoints) this.deleteCheckpoint(config);
  }

  protected exportTurns(): Record<string, CheckpointTurnRecord> {
    return Object.fromEntries(this.turns.entries());
  }

  protected importTurns(turns: Record<string, CheckpointTurnRecord>): void {
    for (const [key, record] of Object.entries(turns)) this.turns.set(key, record);
  }

  private deleteCheckpoint(config: RunnableConfig): void {
    const parsed = checkpointConfigSchema.safeParse(config.configurable);
    if (!parsed.success) {
      throw invalidCheckpointState();
    }
    const threadId = parsed.data.thread_id;
    const checkpointNamespace = parsed.data.checkpoint_ns ?? "";
    const checkpointId = parsed.data.checkpoint_id;
    const thread = this.storage[threadId];
    if (thread === undefined) throw invalidCheckpointState();
    const namespace = thread[checkpointNamespace];
    if (namespace === undefined) throw invalidCheckpointState();
    // Its writes are dropped with the other orphans once the turn's checkpoints are gone.
    Reflect.deleteProperty(namespace, checkpointId);
    if (Object.keys(namespace).length === 0) {
      Reflect.deleteProperty(thread, checkpointNamespace);
    }
    if (Object.keys(thread).length === 0) {
      Reflect.deleteProperty(this.storage, threadId);
    }
  }
}

export class DurableFileSaver extends MemoryTurnSaver {
  private readonly statePath: string;
  private readonly fileOperations: CheckpointFileOperations;
  private pendingPersist: Promise<void> = Promise.resolve();
  private queuedPersist: Promise<void> | undefined;

  constructor(
    statePath: string,
    fileOperations: CheckpointFileOperations = createCheckpointFileOperations(),
  ) {
    super();
    this.statePath = statePath;
    this.fileOperations = fileOperations;
    this.load();
  }

  override async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
  ): Promise<RunnableConfig> {
    const savedConfig = await super.put(config, checkpoint, metadata);
    await this.persist();
    return savedConfig;
  }

  override async putWrites(
    config: RunnableConfig,
    writes: PendingWrite[],
    taskId: string,
  ): Promise<void> {
    await super.putWrites(config, writes, taskId);
    await this.persist();
  }

  override async deleteThread(threadId: string): Promise<void> {
    await super.deleteThread(threadId);
    await this.persist();
  }

  override async recordTurn(
    sessionId: string,
    messageId: string,
    record: CheckpointTurnRecord,
  ): Promise<void> {
    await super.recordTurn(sessionId, messageId, record);
    await this.persist();
  }

  override async cancelTurn(
    sessionId: string,
    messageId: string,
    events: readonly AgentEvent[],
  ): Promise<void> {
    await super.cancelTurn(sessionId, messageId, events);
    await this.persist();
  }

  override async compactSession(sessionId: string, head: RunnableConfig | null): Promise<void> {
    await super.compactSession(sessionId, head);
    await this.persist();
  }

  private load(): void {
    if (!existsSync(this.statePath)) {
      return;
    }
    const state = readPersistedState(this.statePath);
    if (state === null) {
      return;
    }
    this.storage = state.storage;
    this.writes = state.writes;
    this.importTurns(state.turns);
    // A store written before pruning is pruned once on opening, so it stops growing.
    const pruned = Object.keys(this.storage).filter((threadId) =>
      pruneSupersededCheckpoints(this, threadId),
    );
    if (pruned.length > 0 || pruneOrphanWrites(this))
      persistCheckpointState(this.statePath, this.serializedState(), this.fileOperations);
  }

  private serializedState(): Uint8Array {
    return serialize({
      version: 1,
      storage: this.storage,
      writes: this.writes,
      turns: this.exportTurns(),
    });
  }

  /**
   * Every change is written before its caller continues. Changes made while a write is running
   * share the next one, which has not started yet and so captures all of them.
   */
  private persist(): Promise<void> {
    if (this.queuedPersist !== undefined) return this.queuedPersist;
    const scheduled = this.pendingPersist.then(() => {
      this.queuedPersist = undefined;
      persistCheckpointState(this.statePath, this.serializedState(), this.fileOperations);
    });
    this.queuedPersist = scheduled;
    this.pendingPersist = scheduled.catch(() => undefined);
    return scheduled;
  }
}

function persistCheckpointState(
  statePath: string,
  serializedState: Uint8Array,
  operations: CheckpointFileOperations,
): void {
  const temporaryPath = `${statePath}.${randomUUID()}.next`;
  let descriptor: number | null = null;
  try {
    descriptor = operations.open(
      temporaryPath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
      0o600,
    );
    operations.write(descriptor, serializedState);
    operations.flush(descriptor);
    operations.close(descriptor);
    descriptor = null;
    operations.replace(temporaryPath, statePath);
    flushCheckpointReplacement(statePath, operations);
  } catch (error: unknown) {
    if (descriptor !== null) {
      try {
        operations.close(descriptor);
      } catch {
        // Preserve the persistence failure that caused cleanup.
      }
    }
    try {
      operations.remove(temporaryPath);
    } catch {
      // The replacement may already have consumed the temporary path.
    }
    throw error;
  }
}

// Windows does not support fsync on a directory handle. Flush the replaced file
// through a writable handle instead. The rename is atomic for process recovery;
// unlike POSIX directory fsync, this does not promise directory-entry durability
// across a machine power failure. Never suppress a file-flush failure.
export function flushCheckpointReplacement(
  statePath: string,
  operations: CheckpointFileOperations,
  platform: NodeJS.Platform = process.platform,
): void {
  const descriptor =
    platform === "win32"
      ? operations.open(statePath, constants.O_RDWR)
      : operations.open(dirname(statePath), constants.O_RDONLY);
  try {
    operations.flush(descriptor);
  } finally {
    operations.close(descriptor);
  }
}

function metadataWithMessageId(
  config: RunnableConfig,
  metadata: CheckpointMetadata,
): CheckpointMetadata {
  const messageId = config.metadata?.messageId;
  return typeof messageId === "string"
    ? ({ ...metadata, messageId } as CheckpointMetadata)
    : metadata;
}

function threadPrefix(sessionId: string): string {
  return `${JSON.stringify(sessionId)}\u0000`;
}

function turnKey(sessionId: string, messageId: string): string {
  return `${threadPrefix(sessionId)}${JSON.stringify(messageId)}`;
}
