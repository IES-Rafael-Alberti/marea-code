import * as z from "zod";

import { RequestIdSchema } from "./identifiers.js";
import { UtcTimestampSchema } from "./runs.js";
import { RevisionIdSchema } from "./technical.js";
import { CurrentProtocolVersionSchema } from "./version.js";

export const CLASS_INVITATION_PATH = "/api/v1/dashboard/class-invitation";
/** Enrolments one class code may allow; far above any class, low enough to notice a typo. */
export const MAX_CLASS_INVITATION_CAPACITY = 1_000;

/**
 * Letters and digits a teacher can read aloud or write on a whiteboard without doubt: no 0/O,
 * 1/I/L. Codes are three groups of four joined by "-", which InvitationCodeSchema also accepts.
 */
export const CLASS_INVITATION_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CLASS_INVITATION_GROUPS = 3;
export const CLASS_INVITATION_GROUP_LENGTH = 4;

export const ClassInvitationCodeSchema = z
  .string()
  .regex(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/u);

/** Class codes are compared in capitals, so a student may type them in either case. */
export function normalizeClassInvitationCode(code: string): string {
  return code.toUpperCase();
}

/**
 * Optional hint on a refused enrolment (409 request.invalid), so the student is told why.
 * Older clients ignore it. "login-taken" is only sent for a usable code with room left.
 */
export const ENROLLMENT_REFUSAL_HEADER = "x-marea-enrollment-refusal";
export const EnrollmentRefusalSchema = z.enum(["code-invalid", "code-exhausted", "login-taken"]);

const envelope = {
  protocolVersion: CurrentProtocolVersionSchema,
  requestId: RequestIdSchema,
  classId: RevisionIdSchema,
};

export const ClassInvitationCapacitySchema = z
  .number()
  .int()
  .min(1)
  .max(MAX_CLASS_INVITATION_CAPACITY);

const withCapacity = { ...envelope, capacity: ClassInvitationCapacitySchema };

export const ClassInvitationRequestSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("class-invitation-query"), ...envelope })
    .strict()
    .readonly(),
  /** Refused while the class already has an active code. */
  z
    .object({ kind: z.literal("class-invitation-create"), ...withCapacity })
    .strict()
    .readonly(),
  /** Sets how many enrolments the active code allows; never below those already made. */
  z
    .object({ kind: z.literal("class-invitation-capacity"), ...withCapacity })
    .strict()
    .readonly(),
  /** Replaces the active code with a new one that starts with no enrolments. */
  z
    .object({ kind: z.literal("class-invitation-rotate"), ...withCapacity })
    .strict()
    .readonly(),
  z
    .object({ kind: z.literal("class-invitation-disable"), ...envelope })
    .strict()
    .readonly(),
]);

export const ClassInvitationSchema = z
  .object({
    code: ClassInvitationCodeSchema,
    capacity: ClassInvitationCapacitySchema,
    used: z.number().int().min(0).max(MAX_CLASS_INVITATION_CAPACITY),
    updatedAt: UtcTimestampSchema,
  })
  .strict()
  .refine((invitation) => invitation.used <= invitation.capacity, "Used exceeds capacity.")
  .readonly();

export const ClassInvitationResponseSchema = z
  .object({
    kind: z.literal("class-invitation"),
    ...envelope,
    /** False while the class is not registered in center administration: no code is possible. */
    available: z.boolean(),
    invitation: ClassInvitationSchema.nullable(),
  })
  .strict()
  .readonly();

export type ClassInvitation = z.infer<typeof ClassInvitationSchema>;
export type ClassInvitationRequest = z.infer<typeof ClassInvitationRequestSchema>;
export type ClassInvitationResponse = z.infer<typeof ClassInvitationResponseSchema>;
export type EnrollmentRefusal = z.infer<typeof EnrollmentRefusalSchema>;
