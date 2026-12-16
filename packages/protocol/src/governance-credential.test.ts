import { describe, expect, it } from "vitest";

import {
  GovernanceAccountSchema,
  GovernanceCredentialSetResponseSchema,
  GovernanceRequestSchema,
  GovernanceResponseSchema,
  GovernanceSetCredentialRequestSchema,
} from "./governance.js";

const id = "revision:1";
const envelope = { protocolVersion: "0.1" as const, requestId: "request:1" };
const account = {
  userId: "revision:student",
  centerId: id,
  displayName: "Student",
  login: "student-1",
  role: "student" as const,
  state: "pending" as const,
  version: id,
  canManageAccount: true,
};
const request = {
  ...envelope,
  kind: "governance-credential-set" as const,
  centerId: id,
  userId: "revision:student",
  password: "x".repeat(12),
  expectedVersion: id,
};

describe("governance student credentials", () => {
  it("shows the login an administrator gives a student, never a secret", () => {
    expect(GovernanceAccountSchema.parse(account).login).toBe("student-1");
    for (const invalid of [
      { login: undefined },
      { login: "Not A Login" },
      { password: "secret" },
      { passwordHash: "secret" },
    ])
      expect(GovernanceAccountSchema.safeParse({ ...account, ...invalid }).success).toBe(false);
  });

  it("bounds a set password like every other credential and never accepts extra fields", () => {
    expect(GovernanceSetCredentialRequestSchema.parse(request)).toEqual(request);
    expect(GovernanceRequestSchema.parse(request)).toEqual(request);
    expect(
      GovernanceSetCredentialRequestSchema.parse({ ...request, password: "x".repeat(256) })
        .password,
    ).toHaveLength(256);
    for (const invalid of [
      { password: "x".repeat(11) },
      { password: "x".repeat(257) },
      { password: undefined },
      { expectedVersion: null },
      { passwordHash: "private" },
      { role: "student" },
    ])
      expect(GovernanceRequestSchema.safeParse({ ...request, ...invalid }).success).toBe(false);
  });

  it("answers with the updated account under its own response kind", () => {
    const response = {
      ...envelope,
      kind: "governance-account-credential-set" as const,
      account: { ...account, state: "active" as const },
    };
    expect(GovernanceCredentialSetResponseSchema.parse(response)).toEqual(response);
    expect(GovernanceResponseSchema.parse(response)).toEqual(response);
    expect(
      GovernanceResponseSchema.safeParse({ ...response, kind: "governance-credential-set" })
        .success,
    ).toBe(false);
  });
});
