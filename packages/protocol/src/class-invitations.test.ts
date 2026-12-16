import { describe, expect, it } from "vitest";

import {
  CLASS_INVITATION_ALPHABET,
  CLASS_INVITATION_GROUP_LENGTH,
  CLASS_INVITATION_GROUPS,
  CLASS_INVITATION_PATH,
  ClassInvitationCapacitySchema,
  ClassInvitationCodeSchema,
  ClassInvitationRequestSchema,
  ClassInvitationResponseSchema,
  ENROLLMENT_REFUSAL_HEADER,
  EnrollmentRefusalSchema,
  MAX_CLASS_INVITATION_CAPACITY,
  normalizeClassInvitationCode,
} from "./class-invitations.js";
import { InvitationCodeSchema } from "./identifiers.js";

const envelope = { protocolVersion: "0.1", requestId: "request-1", classId: "class:one" } as const;
const invitation = {
  code: "ABCD-EFGH-JK23",
  capacity: 30,
  used: 4,
  updatedAt: "2026-12-16T10:00:00.000Z",
} as const;

describe("class invitation protocol", () => {
  it("names the dashboard endpoint, the refusal hint and its reasons", () => {
    expect(CLASS_INVITATION_PATH).toBe("/api/v1/dashboard/class-invitation");
    expect(ENROLLMENT_REFUSAL_HEADER).toBe("x-marea-enrollment-refusal");
    expect(EnrollmentRefusalSchema.options).toEqual([
      "code-invalid",
      "code-exhausted",
      "login-taken",
    ]);
    expect(MAX_CLASS_INVITATION_CAPACITY).toBe(1_000);
  });

  it("uses an alphabet without characters that are easy to confuse", () => {
    expect(CLASS_INVITATION_ALPHABET).toBe("ABCDEFGHJKMNPQRSTUVWXYZ23456789");
    expect(CLASS_INVITATION_GROUPS * CLASS_INVITATION_GROUP_LENGTH).toBe(12);
    for (const ambiguous of "01ILO") expect(CLASS_INVITATION_ALPHABET).not.toContain(ambiguous);
  });

  it("accepts every alphabet letter in a code that is also a valid invitation code", () => {
    for (const letter of CLASS_INVITATION_ALPHABET) {
      const code = `${letter.repeat(4)}-ABCD-2345`;
      expect(ClassInvitationCodeSchema.parse(code)).toBe(code);
      expect(InvitationCodeSchema.safeParse(code).success).toBe(true);
    }
  });

  it.each([
    "abcd-efgh-jk23",
    "ABCD-EFGH-JK2",
    "ABCD-EFGH-JK234",
    "ABCDEFGHJK23",
    "ABCD-EFGH-JK2O",
    "ABCD-EFGH-JK21",
    "ABCD-EFGH-JK2I",
    "ABCD-EFGH-JK2L",
    "ABCD-EFGH-JK20",
    " ABCD-EFGH-JK23",
    "ABCD-EFGH-JK23 ",
    "ABCD_EFGH_JK23",
    "XABCD-EFGH-JK23",
    "ABCD-EFGHJ-JK23",
    "ABCD-EFG-JK23",
    "ABC-EFGH-JK23",
  ])("rejects the code %j", (code) => {
    expect(ClassInvitationCodeSchema.safeParse(code).success).toBe(false);
  });

  it("compares codes in capitals", () => {
    expect(normalizeClassInvitationCode("abcd-efgh-jk23")).toBe("ABCD-EFGH-JK23");
  });

  it("bounds the capacity to whole enrolments between one and the maximum", () => {
    expect(ClassInvitationCapacitySchema.parse(1)).toBe(1);
    expect(ClassInvitationCapacitySchema.parse(1_000)).toBe(1_000);
    for (const invalid of [0, 1_001, 1.5, -1])
      expect(ClassInvitationCapacitySchema.safeParse(invalid).success).toBe(false);
  });

  it("parses every request kind strictly", () => {
    for (const request of [
      { kind: "class-invitation-query", ...envelope },
      { kind: "class-invitation-create", ...envelope, capacity: 30 },
      { kind: "class-invitation-capacity", ...envelope, capacity: 31 },
      { kind: "class-invitation-rotate", ...envelope, capacity: 30 },
      { kind: "class-invitation-disable", ...envelope },
    ])
      expect(ClassInvitationRequestSchema.parse(request)).toEqual(request);
    for (const invalid of [
      { kind: "class-invitation-query", ...envelope, capacity: 1 },
      { kind: "class-invitation-create", ...envelope },
      { kind: "class-invitation-capacity", ...envelope, capacity: 0 },
      { kind: "class-invitation-rotate", ...envelope, capacity: 1_001 },
      { kind: "class-invitation-disable", ...envelope, extra: true },
      { kind: "class-invitation-query", ...envelope, classId: "" },
      { kind: "class-invitation-query", ...envelope, protocolVersion: "9.9" },
    ])
      expect(ClassInvitationRequestSchema.safeParse(invalid).success).toBe(false);
  });

  it("answers with the code and its counts, or none", () => {
    const response = { kind: "class-invitation", ...envelope, available: true, invitation };
    expect(ClassInvitationResponseSchema.parse(response)).toEqual(response);
    const none = { kind: "class-invitation", ...envelope, available: false, invitation: null };
    expect(ClassInvitationResponseSchema.parse(none)).toEqual(none);
    expect(
      ClassInvitationResponseSchema.parse({
        ...response,
        invitation: { ...invitation, used: 30, capacity: 30 },
      }).invitation?.used,
    ).toBe(30);
    for (const invalid of [
      { ...invitation, used: 31 },
      { ...invitation, used: -1 },
      { ...invitation, used: 1_001, capacity: 1_000 },
      { ...invitation, used: 0.5 },
      { ...invitation, code: "abcd-efgh-jk23" },
      { ...invitation, updatedAt: "yesterday" },
      { ...invitation, extra: true },
    ])
      expect(
        ClassInvitationResponseSchema.safeParse({ ...response, invitation: invalid }).success,
      ).toBe(false);
    expect(ClassInvitationResponseSchema.safeParse({ ...response, extra: 1 }).success).toBe(false);
    expect(
      ClassInvitationResponseSchema.safeParse({
        ...response,
        invitation: { ...invitation, used: 31 },
      }).error?.issues.map(({ message }) => message),
    ).toEqual(["Used exceeds capacity."]);
  });
});
