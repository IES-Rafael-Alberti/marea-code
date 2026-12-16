import { describe, expect, it } from "vitest";

import {
  GOVERNANCE_EXPIRES,
  GOVERNANCE_NOW,
  governanceFixture,
  seedGovernancePilot,
} from "./governance-repository.fixture.js";
import { SqliteClassInvitationRepository } from "./sqlite-class-invitation-repository.js";

const LATER = "2026-09-12T10:30:00.000Z";
const CODE = "ABCD-EFGH-JKMN";

function pilot(schema: "class-invitations" | "student-identities" = "class-invitations") {
  const f = governanceFixture(undefined, schema);
  seedGovernancePilot(f);
  f.createAccount("center:a", "user:teacher", "teacher", "class:a");
  f.activate("center:a", "user:teacher");
  return { ...f, codes: new SqliteClassInvitationRepository(f.database) };
}

function opening(overrides: Partial<Parameters<SqliteClassInvitationRepository["open"]>[0]> = {}) {
  return {
    teacherId: "user:teacher",
    classId: "class:a",
    now: GOVERNANCE_NOW,
    code: CODE,
    codeHash: `digest:${CODE}`,
    capacity: 2,
    replace: false,
    ...overrides,
  };
}

function enroll(
  f: ReturnType<typeof pilot>,
  login: string,
  classCode = CODE,
  codeHash = `digest:${classCode}`,
) {
  return f.identities.consumeInvitation({
    classCode,
    codeHash,
    displayName: `Student ${login}`,
    enrolledAt: LATER,
    login,
    passwordHash: `hash:${login}`,
    userId: `user:${login}`,
  });
}

function rows(f: ReturnType<typeof pilot>) {
  return f.database.readAll(
    `SELECT code, class_id, capacity, used, active, created_by, created_at, updated_by, updated_at
      FROM marea_class_invitation_codes ORDER BY created_at, code`,
  );
}

describe("SQLite class invitation codes", () => {
  it("lets only a class teacher manage the code of a governed class", () => {
    const f = pilot();
    expect(f.codes.available()).toBe(true);
    expect(f.codes.teacherClassAccess("user:teacher", "class:a")).toBe(true);
    expect(() => f.codes.teacherClassAccess("user:teacher", "class:second")).toThrow(
      expect.objectContaining({ code: "dashboard.forbidden" }),
    );
    f.database.execute("INSERT INTO marea_classes VALUES ('class:legacy', 'legacy', 'Legacy')");
    f.database.execute(
      "INSERT INTO marea_teacher_classes (teacher_id, class_id) VALUES ('user:teacher', 'class:legacy')",
    );
    expect(f.codes.teacherClassAccess("user:teacher", "class:legacy")).toBe(false);
    expect(
      new SqliteClassInvitationRepository(pilot("student-identities").database).available(),
    ).toBe(false);
  });

  it("opens one active code, replaces it and records who changed it", () => {
    const f = pilot();
    expect(f.codes.read("class:a")).toBeUndefined();
    expect(f.codes.open(opening({ replace: true }))).toBe("conflict");
    expect(f.codes.open(opening())).toBe("opened");
    expect(f.codes.read("class:a")).toEqual({
      code: CODE,
      capacity: 2,
      used: 0,
      updatedAt: GOVERNANCE_NOW,
    });
    expect(f.codes.open(opening({ code: "PQRS-TUVW-XYZ2" }))).toBe("conflict");
    expect(f.codes.open(opening({ replace: true }))).toBe("taken");
    expect(rows(f)).toHaveLength(1);
  });

  it("replaces the code with a new one that starts with no enrolments", () => {
    const f = pilot();
    f.codes.open(opening());
    expect(enroll(f, "ana")).toMatchObject({ enrolled: true });
    expect(
      f.codes.open(opening({ code: "PQRS-TUVW-XYZ2", capacity: 5, replace: true, now: LATER })),
    ).toBe("opened");
    expect(rows(f)).toEqual([
      {
        code: CODE,
        class_id: "class:a",
        capacity: 2n,
        used: 1n,
        active: 0n,
        created_by: "user:teacher",
        created_at: GOVERNANCE_NOW,
        updated_by: "user:teacher",
        updated_at: LATER,
      },
      {
        code: "PQRS-TUVW-XYZ2",
        class_id: "class:a",
        capacity: 5n,
        used: 0n,
        active: 1n,
        created_by: "user:teacher",
        created_at: LATER,
        updated_by: "user:teacher",
        updated_at: LATER,
      },
    ]);
    expect(enroll(f, "bea")).toEqual({ enrolled: false, reason: "code-invalid" });
    expect(enroll(f, "bea", "PQRS-TUVW-XYZ2")).toMatchObject({ enrolled: true });
  });

  it("never reuses a code of either invitation kind", () => {
    const f = pilot();
    f.codes.open(opening());
    f.codes.disable({ teacherId: "user:teacher", classId: "class:a", now: LATER });
    expect(f.codes.open(opening())).toBe("taken");
    f.database.execute(
      "INSERT INTO marea_invitations (code_hash, class_id) VALUES ('digest:PQRS-TUVW-XYZ2', 'class:a')",
    );
    expect(
      f.codes.open(opening({ code: "PQRS-TUVW-XYZ2", codeHash: "digest:PQRS-TUVW-XYZ2" })),
    ).toBe("taken");
    expect(f.codes.open(opening({ code: "2345-6789-ABCD", codeHash: "digest:other" }))).toBe(
      "opened",
    );
  });

  it("raises or lowers the capacity but never below the enrolments made", () => {
    const f = pilot();
    const change = { teacherId: "user:admin", classId: "class:a", now: LATER };
    expect(f.codes.setCapacity({ ...change, capacity: 3 })).toBe(false);
    f.codes.open(opening());
    enroll(f, "ana");
    enroll(f, "bea");
    expect(f.codes.setCapacity({ ...change, capacity: 1 })).toBe(false);
    expect(f.codes.read("class:a")).toMatchObject({ capacity: 2, used: 2 });
    expect(f.codes.setCapacity({ ...change, capacity: 2 })).toBe(true);
    expect(f.codes.setCapacity({ ...change, capacity: 3 })).toBe(true);
    expect(f.codes.read("class:a")).toEqual({
      code: CODE,
      capacity: 3,
      used: 2,
      updatedAt: LATER,
    });
    expect(rows(f)[0]).toMatchObject({ created_by: "user:teacher", updated_by: "user:admin" });
    expect(enroll(f, "cai")).toMatchObject({ enrolled: true });
  });

  it("disables the active code at once", () => {
    const f = pilot();
    const change = { teacherId: "user:teacher", classId: "class:a", now: LATER };
    expect(f.codes.disable(change)).toBe(false);
    f.codes.open(opening());
    expect(f.codes.disable(change)).toBe(true);
    expect(f.codes.read("class:a")).toBeUndefined();
    expect(f.codes.disable(change)).toBe(false);
    expect(enroll(f, "ana")).toEqual({ enrolled: false, reason: "code-invalid" });
    expect(rows(f)).toEqual([expect.objectContaining({ active: 0n, updated_at: LATER })]);
  });
});

describe("enrolment with a class code", () => {
  it("creates an active student who is a member of the class and its center", () => {
    const f = pilot();
    f.codes.open(opening());
    expect(enroll(f, "ana")).toEqual({
      enrolled: true,
      identity: {
        classId: "class:a",
        displayName: "Student ana",
        role: "student",
        userId: "user:ana",
      },
    });
    expect(f.codes.read("class:a")).toMatchObject({ used: 1 });
    expect(
      f.database.readOne(
        "SELECT login, role, class_id, password_hash FROM marea_users WHERE id = 'user:ana'",
      ),
    ).toEqual({ login: "ana", role: "student", class_id: "class:a", password_hash: "hash:ana" });
    expect(
      f.database.readOne(
        "SELECT owner_center_id, state FROM marea_governance_accounts WHERE user_id = 'user:ana'",
      ),
    ).toEqual({ owner_center_id: "center:a", state: "active" });
    expect(
      f.database.readAll(
        "SELECT class_id, role, state FROM marea_governance_memberships WHERE user_id = 'user:ana'",
      ),
    ).toEqual([{ class_id: "class:a", role: "student", state: "active" }]);
    expect(f.identities.studentClasses("user:ana")).toEqual([
      { classId: "class:a", displayName: "Class" },
    ]);
    f.identities.createSession({
      classId: "class:a",
      sessionId: "session:ana",
      userId: "user:ana",
      issuedAt: GOVERNANCE_NOW,
      expiresAt: GOVERNANCE_EXPIRES,
      tokenHash: "token:ana",
    });
    expect(f.identities.resolveSession("token:ana", LATER)).toMatchObject({
      classId: "class:a",
      userId: "user:ana",
    });
  });

  it("reports a taken login only for a usable code and never passes the capacity", () => {
    const f = pilot();
    expect(enroll(f, "user-teacher")).toEqual({ enrolled: false, reason: "code-invalid" });
    f.codes.open(opening());
    expect(enroll(f, "user-teacher")).toEqual({ enrolled: false, reason: "login-taken" });
    expect(enroll(f, "ana")).toMatchObject({ enrolled: true });
    expect(enroll(f, "bea")).toMatchObject({ enrolled: true });
    expect(enroll(f, "cai")).toEqual({ enrolled: false, reason: "code-exhausted" });
    expect(enroll(f, "user-teacher")).toEqual({ enrolled: false, reason: "code-exhausted" });
    expect(f.codes.read("class:a")).toMatchObject({ capacity: 2, used: 2 });
    expect(f.database.readAll("SELECT id FROM marea_users WHERE role = 'student'")).toEqual([
      { id: "user:ana" },
      { id: "user:bea" },
    ]);
  });

  it("leaves no student and no count behind when the enrolment fails midway", () => {
    const f = pilot();
    f.codes.open(opening());
    f.database.executeScript(
      "CREATE TRIGGER reject_projection BEFORE INSERT ON marea_governance_memberships BEGIN SELECT RAISE(ABORT, 'injected'); END;",
    );
    expect(() => enroll(f, "ana")).toThrow("injected");
    expect(f.codes.read("class:a")).toMatchObject({ used: 0 });
    expect(f.database.readOne("SELECT id FROM marea_users WHERE id = 'user:ana'")).toBeUndefined();
  });

  it("tries a single-use invitation with the same text first and keeps it single use", () => {
    const f = pilot();
    f.codes.open(opening());
    f.database.execute(
      "INSERT INTO marea_invitations (code_hash, class_id) VALUES ('digest:single', 'class:second')",
    );
    expect(enroll(f, "ana", CODE, "digest:single")).toMatchObject({
      enrolled: true,
      identity: { classId: "class:second" },
    });
    expect(enroll(f, "bea", CODE, "digest:single")).toEqual({
      enrolled: false,
      reason: "code-invalid",
    });
    expect(f.codes.read("class:a")).toMatchObject({ used: 0 });
  });

  it("refuses every code on a schema without class codes", () => {
    const f = pilot("student-identities");
    expect(enroll(f, "ana")).toEqual({ enrolled: false, reason: "code-invalid" });
  });
});
