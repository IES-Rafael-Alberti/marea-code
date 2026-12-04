import * as z from "zod";

import {
  ClientSessionIdSchema,
  IdempotencyKeySchema,
  MessageIdSchema,
  RequestIdSchema,
  RunIdSchema,
  RunTokenSchema,
  SkillIdSchema,
  SnapshotIdSchema,
} from "./identifiers.js";
import { CurrentProtocolVersionSchema } from "./version.js";
import {
  ProjectDisplayNameSchema,
  RevisionIdSchema,
  SoftwareVersionSchema,
  ToolNameSchema,
} from "./technical.js";

const MAX_PROMPT_BYTES = 256 * 1_024;
const textEncoder = new TextEncoder();
const uniqueStrings = (values: readonly string[]): boolean =>
  new Set(values).size === values.length;

export const AgentModeSchema = z.enum(["tutoring", "free"]);
export const ModelAliasSchema = z.literal("marea");
export const Sha256DigestSchema = z
  .string()
  .regex(/^sha256:[a-f0-9]{64}$/)
  .brand<"Sha256Digest">();
// Stryker disable next-line ObjectLiteral: Zod's omitted offset option is also false.
export const UtcTimestampSchema = z.iso.datetime({ offset: false });

export function textDigestBytes(content: string): Uint8Array {
  return textEncoder.encode(content);
}

const ProjectSummarySchema = z
  .object({
    displayName: ProjectDisplayNameSchema,
  })
  .strict()
  .readonly();

const NewRunIntentSchema = z
  .object({ kind: z.literal("new") })
  .strict()
  .readonly();
const ResumeRunIntentSchema = z
  .object({ kind: z.literal("resume") })
  .strict()
  .readonly();

export const OpenRunRequestSchema = z
  .object({
    protocolVersion: CurrentProtocolVersionSchema,
    clientVersion: SoftwareVersionSchema,
    requestId: RequestIdSchema,
    idempotencyKey: IdempotencyKeySchema,
    clientSessionId: ClientSessionIdSchema,
    project: ProjectSummarySchema,
    runId: RunIdSchema.optional(),
    intent: z.discriminatedUnion("kind", [NewRunIntentSchema, ResumeRunIntentSchema]),
  })
  .strict()
  .refine(
    (request) => request.intent.kind === "resume" || request.runId === undefined,
    "A run identity may only accompany a resume intent.",
  )
  .readonly();

export const PromptSnapshotSchema = z
  .object({
    version: RevisionIdSchema,
    digest: Sha256DigestSchema,
    content: z
      .string()
      .min(1)
      .refine(
        (content) => textDigestBytes(content).byteLength <= MAX_PROMPT_BYTES,
        `Prompt content must be at most ${String(MAX_PROMPT_BYTES)} UTF-8 bytes.`,
      ),
  })
  .strict()
  .readonly();

const DidacticSkillReferenceSchema = z
  .object({
    id: SkillIdSchema,
    digest: Sha256DigestSchema,
  })
  .strict()
  .readonly();

const TeacherToolRestrictionSchema = z
  .object({
    tool: ToolNameSchema,
    effect: z.enum(["require-approval", "deny"]),
  })
  .strict()
  .readonly();

export const TeacherToolPolicySchema = z
  .object({
    version: RevisionIdSchema,
    restrictions: z
      .array(TeacherToolRestrictionSchema)
      .max(128)
      .refine(
        (rules) => uniqueStrings(rules.map((rule) => rule.tool)),
        "Each tool may have at most one teacher restriction.",
      )
      .readonly(),
  })
  .strict()
  .readonly();

/** Explicit opt-in keeps the strict 0.1 response shape unchanged for older peers. */
export const SOCRATIC_GATE_HEADER = "x-marea-socratic-gate";
export const SocraticModeSchema = z.enum(["off", "normal", "strict"]);
export type SocraticMode = z.infer<typeof SocraticModeSchema>;

/**
 * Explicit opt-in to the context budget fields (`compactionPercent` in teaching settings and run
 * snapshots, `materials` in teaching configurations); older peers keep the strict shapes.
 */
export const CONTEXT_BUDGET_HEADER = "x-marea-context-budget";
/** Default share of the model context window at which a session is compacted. */
export const DEFAULT_COMPACTION_PERCENT = 60;
export const MIN_COMPACTION_PERCENT = 20;
export const MAX_COMPACTION_PERCENT = 90;
/** The teacher-chosen share of the model context window at which a session is compacted. */
export const CompactionPercentSchema = z
  .number()
  .int()
  .min(MIN_COMPACTION_PERCENT)
  .max(MAX_COMPACTION_PERCENT);

export const StudentRunSnapshotSchema = z
  .object({
    id: SnapshotIdSchema,
    agentMode: AgentModeSchema,
    socraticMode: SocraticModeSchema.optional(),
    /** Absent for older clients and configurations: the default applies. */
    compactionPercent: CompactionPercentSchema.optional(),
    modelAlias: ModelAliasSchema,
    prompt: PromptSnapshotSchema,
    /** Absent in immutable legacy snapshots and in free mode. */
    startup: PromptSnapshotSchema.optional(),
    didacticSkills: z
      .array(DidacticSkillReferenceSchema)
      .max(64)
      .refine(
        (skills) => uniqueStrings(skills.map((skill) => skill.id)),
        "Didactic skill identifiers must be unique.",
      )
      .readonly(),
    teacherToolPolicy: TeacherToolPolicySchema,
  })
  .strict()
  .readonly();

export const RunLeaseSchema = z
  .object({
    runId: RunIdSchema,
    token: RunTokenSchema,
    issuedAt: UtcTimestampSchema,
    expiresAt: UtcTimestampSchema,
  })
  .strict()
  .refine(
    (lease) => Date.parse(lease.expiresAt) > Date.parse(lease.issuedAt),
    "Run lease must expire after issue.",
  )
  .readonly();

export const STARTUP_MESSAGE_ID = MessageIdSchema.parse("marea:tutor-startup");
export const RunStartupStateSchema = z.enum(["pending", "started", "completed", "cancelled"]);
export type RunStartupState = z.infer<typeof RunStartupStateSchema>;

export const OpenRunResponseSchema = z
  .object({
    protocolVersion: CurrentProtocolVersionSchema,
    requestId: RequestIdSchema,
    highestDurableSequence: z.number().int().nonnegative(),
    lease: RunLeaseSchema,
    snapshot: StudentRunSnapshotSchema,
    startupState: RunStartupStateSchema.optional(),
  })
  .strict()
  .readonly();

/** Reasons a student client may request when it closes its own run. */
export const CloseRunReasonSchema = z.enum([
  "student-exit",
  "cancelled",
  "composition-failed",
  "fatal-error",
]);

/** Reasons only the server may record, never accepted from a student close request. */
export const ServerCloseReasonSchema = z.enum(["session-expired", "teacher-ended", "class-ended"]);

/** Every stored close reason: the student-requestable set plus the server-recorded set. */
export const RunClosedReasonSchema = z.enum([
  ...CloseRunReasonSchema.options,
  ...ServerCloseReasonSchema.options,
]);

/**
 * Optional HTTP hint on a `run.unavailable` refusal naming why the server closed the run;
 * the protocol 0.1 error body stays readable by older clients, which ignore it.
 */
export const RUN_CLOSED_REASON_HEADER = "x-marea-run-closed-reason";

/**
 * The last computer that opens a run owns it. A student client names its computer with a random
 * identifier, and says when the student chose to take the run over from another one. Both headers
 * are optional: without them a server behaves as it always did.
 */
export const RUN_DEVICE_HEADER = "x-marea-run-device";
export const RUN_TAKE_OVER_HEADER = "x-marea-run-take-over";
export const RunDeviceIdSchema = z.string().regex(/^[A-Za-z0-9-]{16,64}$/u);

/** Optional HTTP hint on a `run.unavailable` refusal: the run goes on at another computer. */
export const RUN_CONTINUED_ELSEWHERE_HEADER = "x-marea-run-continued-elsewhere";

export const CloseRunRequestSchema = z
  .object({
    protocolVersion: CurrentProtocolVersionSchema,
    requestId: RequestIdSchema,
    reason: CloseRunReasonSchema,
    runId: RunIdSchema.optional(),
  })
  .strict()
  .readonly();

export const CloseRunResponseSchema = z
  .object({
    protocolVersion: CurrentProtocolVersionSchema,
    requestId: RequestIdSchema,
    runId: RunIdSchema,
    state: z.literal("closed"),
    alreadyClosed: z.boolean(),
  })
  .strict()
  .readonly();

export const RenewRunLeaseRequestSchema = z
  .object({
    kind: z.literal("run-lease-renewal"),
    protocolVersion: CurrentProtocolVersionSchema,
    requestId: RequestIdSchema,
    runId: RunIdSchema,
  })
  .strict()
  .readonly();

export const RenewRunLeaseResponseSchema = z
  .object({
    kind: z.literal("run-lease-renewed"),
    protocolVersion: CurrentProtocolVersionSchema,
    requestId: RequestIdSchema,
    lease: RunLeaseSchema,
  })
  .strict()
  .readonly();

export type AgentMode = z.infer<typeof AgentModeSchema>;
export type ServerCloseReason = z.infer<typeof ServerCloseReasonSchema>;
export type RunClosedReason = z.infer<typeof RunClosedReasonSchema>;
export type CloseRunRequest = z.infer<typeof CloseRunRequestSchema>;
export type CloseRunResponse = z.infer<typeof CloseRunResponseSchema>;
export type ModelAlias = z.infer<typeof ModelAliasSchema>;
export type OpenRunRequest = z.infer<typeof OpenRunRequestSchema>;
export type OpenRunResponse = z.infer<typeof OpenRunResponseSchema>;
export type RenewRunLeaseRequest = z.infer<typeof RenewRunLeaseRequestSchema>;
export type RenewRunLeaseResponse = z.infer<typeof RenewRunLeaseResponseSchema>;
export type Sha256Digest = z.infer<typeof Sha256DigestSchema>;
export type StudentRunSnapshot = z.infer<typeof StudentRunSnapshotSchema>;
