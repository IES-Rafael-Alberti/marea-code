import { readFileSync, statSync } from "node:fs";
import { deserialize } from "node:v8";

import * as z from "zod";

import { AgentAdapterError } from "./contracts.js";

/**
 * Stores written before pruning grew with the square of the session; up to this size they are
 * still read, pruned and rewritten, so a long session is not set aside.
 */
const MAX_CHECKPOINT_STATE_BYTES = 512 * 1024 * 1024;

const checkpointEntrySchema = z.tuple([
  z.instanceof(Uint8Array),
  z.instanceof(Uint8Array),
  z.union([z.string(), z.undefined()]),
]);
const writeEntrySchema = z.tuple([z.string(), z.string(), z.instanceof(Uint8Array)]);

function createPersistedStateSchema() {
  const agentEventSchema = z.discriminatedUnion("type", [
    z.object({ type: z.literal("assistant-text-delta"), text: z.string() }).strict(),
    z
      .object({
        type: z.literal("tool-approval-required"),
        reviewId: z.string().min(1),
        toolName: z.string().min(1),
        arguments: z.record(z.string(), z.string()),
        description: z.string().min(1),
        allowedDecisions: z.tuple([z.literal("approve"), z.literal("amend"), z.literal("reject")]),
        actions: z
          .array(
            z
              .object({
                index: z.number().int().nonnegative(),
                toolName: z.string().min(1),
                arguments: z.record(z.string(), z.string()),
                description: z.string().min(1),
              })
              .strict(),
          )
          .min(1)
          .optional(),
      })
      .strict()
      // Journals written before approvals listed their actions describe exactly one. Approvals are
      // always rebuilt from the graph interrupt, so this only keeps such a journal well typed.
      .transform((event) => ({
        ...event,
        // Stryker disable all: no reader takes the actions of a journaled approval.
        actions: event.actions ?? [
          {
            index: 0,
            toolName: event.toolName,
            arguments: event.arguments,
            description: event.description,
          },
        ],
        // Stryker restore all
      })),
    z
      .object({
        type: z.literal("tool-approval-submitted"),
        decision: z.enum(["approve", "amend", "reject"]),
      })
      .strict(),
    z.object({ type: z.literal("turn-completed") }).strict(),
    z.object({ type: z.literal("turn-cancelled") }).strict(),
  ]);
  return z
    .object({
      version: z.literal(1),
      storage: z.record(
        z.string(),
        z.record(z.string(), z.record(z.string(), checkpointEntrySchema)),
      ),
      writes: z.record(z.string(), z.record(z.string(), writeEntrySchema)),
      turns: z
        .record(
          z.string(),
          z
            .object({
              state: z.enum(["pending-approval", "in-progress", "completed", "cancelled"]),
              events: z.array(agentEventSchema),
              superseded: z
                .object({ keptLength: z.number().int().nonnegative(), text: z.string() })
                .strict()
                .optional(),
            })
            .strict(),
        )
        .default({}),
    })
    .strict();
}

type PersistedCheckpointState = z.infer<ReturnType<typeof createPersistedStateSchema>>;

/**
 * Reading and decoding are separated on purpose: filesystem failures stay
 * visible as filesystem errors, so a caller can tell an unreadable checkpoint
 * from a damaged one. Only decoding and schema failures report
 * `invalid-checkpoint-state`.
 */
export function readPersistedState(statePath: string): PersistedCheckpointState | null {
  const size = statSync(statePath).size;
  if (size === 0) {
    return null;
  }
  assertCheckpointStateSize(size);
  return decodePersistedState(readFileSync(statePath));
}

function decodePersistedState(raw: Uint8Array): PersistedCheckpointState {
  try {
    const decoded: unknown = deserialize(raw);
    return createPersistedStateSchema().parse(decoded);
  } catch {
    throw invalidCheckpointState();
  }
}

export function assertCheckpointStateSize(size: number): void {
  if (size > MAX_CHECKPOINT_STATE_BYTES) {
    throw invalidCheckpointState();
  }
}

export function invalidCheckpointState(): AgentAdapterError {
  return new AgentAdapterError(
    "invalid-checkpoint-state",
    "The checkpoint state is invalid or exceeds the supported size.",
  );
}
