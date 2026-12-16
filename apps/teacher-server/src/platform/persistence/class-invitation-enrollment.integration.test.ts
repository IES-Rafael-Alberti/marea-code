import { EnrollStudentRequestSchema } from "@marea/protocol";
import { describe, expect, it } from "vitest";

import { EnrollmentRefusedError } from "../../identity/errors.js";
import { IdentityService } from "../../identity/identity-service.js";
import {
  GOVERNANCE_NOW,
  governanceFixture,
  seedGovernancePilot,
} from "./governance-repository.fixture.js";
import { SqliteClassInvitationRepository } from "./sqlite-class-invitation-repository.js";

const CODE = "ABCD-EFGH-JKMN";

function setup(capacity: number) {
  const f = governanceFixture(undefined, "class-invitations");
  seedGovernancePilot(f);
  f.createAccount("center:a", "user:teacher", "teacher", "class:a");
  new SqliteClassInvitationRepository(f.database).open({
    teacherId: "user:teacher",
    classId: "class:a",
    now: GOVERNANCE_NOW,
    code: CODE,
    codeHash: `digest:${CODE}`,
    capacity,
    replace: false,
  });
  /** Hashing finishes in the order the test releases it, so enrolments really overlap. */
  const pending: (() => void)[] = [];
  let identifier = 0;
  const service = new IdentityService({
    clock: { now: () => GOVERNANCE_NOW },
    digest: { digest: (secret) => `digest:${secret}` },
    dummyPasswordHash: "hash:dummy",
    ids: { createId: (namespace) => `${namespace}:${String(++identifier)}` },
    passwords: {
      hash: (password) =>
        new Promise((resolve) => {
          pending.push(() => {
            resolve(`hash:${password}`);
          });
        }),
      verify: () => Promise.resolve(false),
    },
    repository: f.identities,
    secrets: { issue: () => `token-${"t".repeat(40)}-${String(++identifier)}` },
  });
  const enroll = (login: string, invitationCode = CODE) =>
    service.enroll(
      EnrollStudentRequestSchema.parse({
        kind: "student-invitation-enrollment",
        protocolVersion: "0.1",
        requestId: `request:${login}`,
        invitationCode,
        displayName: `Student ${login}`,
        credentials: { login, password: `password-${login}` },
      }),
    );
  const used = () =>
    f.database.readOne("SELECT used FROM marea_class_invitation_codes WHERE active = 1")?.used;
  return { f, pending, enroll, used };
}

async function settle(pending: (() => void)[]) {
  while (pending.length > 0) {
    pending.shift()?.();
    await Promise.resolve();
  }
}

describe("concurrent enrolment with a class code", () => {
  it("lets overlapping enrolments past the capacity fail as exhausted, typed in any case", async () => {
    const s = setup(1);
    const first = s.enroll("ana", CODE.toLowerCase());
    const second = s.enroll("bea");
    expect(s.pending).toHaveLength(2);
    await settle(s.pending);
    const outcomes = await Promise.allSettled([first, second]);
    expect(outcomes[0]).toMatchObject({
      status: "fulfilled",
      value: { kind: "student-invitation-enrolled", principal: { displayName: "Student ana" } },
    });
    expect(outcomes[1]).toMatchObject({ status: "rejected" });
    const refusal = outcomes[1].status === "rejected" ? (outcomes[1].reason as unknown) : null;
    expect(refusal).toBeInstanceOf(EnrollmentRefusedError);
    expect(refusal).toMatchObject({ code: "invitation.unavailable", reason: "code-exhausted" });
    expect(s.used()).toBe(1n);
  });

  it("admits exactly the capacity across waves of overlapping enrolments", async () => {
    const s = setup(3);
    const results: PromiseSettledResult<unknown>[] = [];
    for (const wave of [
      ["ana", "bea"],
      ["cai", "dan"],
      ["eva", "fer"],
    ]) {
      const attempts = wave.map((login) => s.enroll(login));
      await settle(s.pending);
      results.push(...(await Promise.allSettled(attempts)));
    }
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(3);
    expect(
      results.flatMap((result) =>
        result.status === "rejected" ? [(result.reason as EnrollmentRefusedError).reason] : [],
      ),
    ).toEqual(["code-exhausted", "code-exhausted", "code-exhausted"]);
    expect(s.used()).toBe(3n);
    expect(
      s.f.database.readAll(
        "SELECT COUNT(*) AS students FROM marea_governance_memberships WHERE class_id = 'class:a' AND role = 'student' AND state = 'active'",
      ),
    ).toEqual([{ students: 3n }]);
  });
});
