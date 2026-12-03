import * as z from "zod";
import { CurrentProtocolVersionSchema } from "./version.js";
import { RequestIdSchema, SkillIdSchema } from "./identifiers.js";
import { UtcTimestampSchema } from "./runs.js";
import { MAX_CRITERION_LEVELS } from "./teaching-skills.js";

export const EDUCATIONAL_INSIGHTS_PATH = "/api/v1/dashboard/educational-insights";
export const MAX_INSIGHTS_BYTES = 4 * 1024 * 1024;
/**
 * A teacher saves at most this many characters of learning notes for one criterion: about a
 * thousand dated notes, far more than years of weekly sessions. Approvals may still append past
 * it; such a text is shown in full but must be shortened before it can be saved again.
 */
export const MAX_LEARNING_NOTES_CHARACTERS = 200_000;
/** Request bodies stay bounded while admitting a full notes text, even if JSON escapes it. */
export const MAX_INSIGHTS_REQUEST_BYTES = 2 * 1024 * 1024;
const id = z.string().min(1).max(256);
const level = z.number().int().min(0).max(MAX_CRITERION_LEVELS);
/** History reason of a level lowered because the skill now has fewer; the dashboard translates it. */
export const LEVELS_REDUCED_REASON = "levels-reduced";
export const LearningTargetSchema = z
  .object({
    key: id,
    skillId: SkillIdSchema,
    code: z.string().min(1).max(64),
    statement: z.string().max(1024),
    levels: z.array(z.string().max(1024)).min(1).max(MAX_CRITERION_LEVELS),
    achieved: level,
    target: z.number().int().min(1).max(MAX_CRITERION_LEVELS),
    epoch: z.number().int().nonnegative(),
  })
  .strict();
export const AdaptiveContextSchema = z
  .object({
    targets: z.array(LearningTargetSchema).max(4096),
  })
  .strict();
export const InsightsSettingsSchema = z
  .object({ map: z.boolean(), adaptive: z.boolean() })
  .strict();
const scope = {
  protocolVersion: CurrentProtocolVersionSchema,
  requestId: RequestIdSchema,
  classId: id,
};
export const InsightsRequestSchema = z.discriminatedUnion("kind", [
  z.object({ ...scope, kind: z.literal("settings") }).strict(),
  z
    .object({
      ...scope,
      kind: z.literal("configure"),
      settings: InsightsSettingsSchema,
      expectedRevision: id,
    })
    .strict(),
  z.object({ ...scope, kind: z.literal("map"), viewerId: id, visible: z.boolean() }).strict(),
  z.object({ ...scope, kind: z.literal("progress"), studentId: id }).strict(),
  z.object({ ...scope, kind: z.literal("overview"), after: id.nullable().default(null) }).strict(),
  z
    .object({
      ...scope,
      kind: z.literal("adjust"),
      studentId: id,
      keys: z.array(id).min(1).max(64),
      level,
      reason: z.string().trim().min(1).max(1000),
      expectedRevision: id,
    })
    .strict(),
  z
    .object({
      ...scope,
      kind: z.literal("history"),
      studentId: id,
      key: id,
      after: z.number().int().nonnegative().default(0),
    })
    .strict(),
  z.object({ ...scope, kind: z.enum(["notes", "propose-notes"]), studentId: id, key: id }).strict(),
  z
    .object({
      ...scope,
      kind: z.literal("save-notes"),
      studentId: id,
      key: id,
      notes: z.string().max(MAX_LEARNING_NOTES_CHARACTERS),
      expectedRevision: id,
    })
    .strict(),
  z.object({ ...scope, kind: z.literal("reports"), after: id.nullable().default(null) }).strict(),
  z
    .object({
      ...scope,
      kind: z.literal("generate"),
      from: UtcTimestampSchema,
      to: UtcTimestampSchema,
      locale: z.enum(["es", "en", "eu"]),
    })
    .strict(),
  z
    .object({ ...scope, kind: z.enum(["report", "cancel", "retry", "download"]), reportId: id })
    .strict(),
]);
export const AttentionSchema = z
  .object({
    state: z.enum(["green", "yellow", "red"]),
    reason: z.string().min(1).max(320),
    confidence: z.enum(["low", "medium", "high"]),
  })
  .strict();
export const ReportFindingSchema = z
  .object({
    title: z.string().min(1).max(200),
    mode: z.enum(["tutoring", "free"]),
    skillIds: z.array(id).max(64),
    evaluable: z.array(id).max(1000),
    affected: z.array(id).max(1000),
    evidence: z.array(id).max(1000),
    explanation: z.string().max(4000),
    recommendation: z.string().max(2000),
  })
  .strict();
export const ReportSynthesisSchema = z
  .object({
    summary: z.string().max(4000),
    findings: z.array(ReportFindingSchema).max(100),
    recommendation: z.string().max(3000),
  })
  .strict();
export type LearningTarget = z.infer<typeof LearningTargetSchema>;
export type InsightsRequest = z.infer<typeof InsightsRequestSchema>;
export type InsightsSettings = z.infer<typeof InsightsSettingsSchema>;
export type Attention = z.infer<typeof AttentionSchema>;
export type ReportSynthesis = z.infer<typeof ReportSynthesisSchema>;
