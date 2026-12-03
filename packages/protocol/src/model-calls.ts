import * as z from "zod";

import { RunIdSchema } from "./identifiers.js";
import { UtcTimestampSchema } from "./runs.js";

/** Who answered a model call, as far as the provider said, and why the answer ended. */
export const ModelAnswerSchema = z
  .object({
    /** The company a router such as OpenRouter chose for this call. */
    servedBy: z.string().min(1).max(128).nullable(),
    /** The exact model version, which may differ from the configured alias. */
    servedModel: z.string().min(1).max(256).nullable(),
    finishReason: z.enum(["stop", "tool-call", "length"]).nullable(),
  })
  .strict()
  .readonly();
export type ModelAnswer = z.infer<typeof ModelAnswerSchema>;

/** Newest calls of one session a teacher can see in the dashboard. */
export const MAX_MODEL_CALLS = 200;
export const ModelCallsQuerySchema = z.object({ runId: RunIdSchema }).strict().readonly();
const ModelCallSchema = ModelAnswerSchema.unwrap()
  .extend({
    id: z.string().min(1),
    startedAt: UtcTimestampSchema,
    purpose: z.enum(["tutoring", "evaluation"]),
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
  })
  .readonly();
export const ModelCallsResponseSchema = z
  .object({ calls: z.array(ModelCallSchema).max(MAX_MODEL_CALLS).readonly() })
  .strict()
  .readonly();
export type ModelCall = z.infer<typeof ModelCallSchema>;
