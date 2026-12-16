import { ClassInvitationRequestSchema, type ClassInvitationRequest } from "@marea/protocol";
import { describe, expect, it } from "vitest";

import type { AuthenticatedIdentity } from "../identity/contracts.js";
import type {
  ClassInvitationOpening,
  ClassInvitationRepository,
  StoredClassInvitation,
} from "./contracts.js";
import { ClassInvitationService } from "./service.js";

const NOW = "2026-12-16T10:00:00.000Z";
const TEACHER: AuthenticatedIdentity = {
  classId: null,
  displayName: "Teacher",
  role: "teacher",
  userId: "user:teacher",
};
const STORED: StoredClassInvitation = {
  code: "ABCD-EFGH-JKMN",
  capacity: 30,
  used: 2,
  updatedAt: NOW,
};

class FakeRepository implements ClassInvitationRepository {
  governed = true;
  stored = true;
  invitation: StoredClassInvitation | undefined = STORED;
  outcomes: ("opened" | "conflict" | "taken")[] = ["opened"];
  changed = true;
  readonly calls: (readonly [string, ...(string | object)[]])[] = [];
  teacherClassAccess(teacherId: string, classId: string) {
    this.calls.push(["access", teacherId, classId]);
    return this.governed;
  }
  available() {
    return this.stored;
  }
  read(classId: string) {
    this.calls.push(["read", classId]);
    return this.invitation;
  }
  open(input: ClassInvitationOpening) {
    this.calls.push(["open", input]);
    return this.outcomes.shift() ?? "taken";
  }
  setCapacity(input: object) {
    this.calls.push(["capacity", input]);
    return this.changed;
  }
  disable(input: object) {
    this.calls.push(["disable", input]);
    return this.changed;
  }
}

/** Bytes 0, 1, 2, … so the n-th draw is predictable. */
function counting() {
  let next = 0;
  return (length: number) => Uint8Array.from({ length }, () => next++ % 31);
}

function setup(repository = new FakeRepository()) {
  return {
    repository,
    service: new ClassInvitationService({
      repository,
      clock: { now: () => NOW },
      digest: { digest: (secret) => `digest:${secret}` },
      randomBytes: counting(),
    }),
  };
}

function request(kind: ClassInvitationRequest["kind"], capacity?: number): ClassInvitationRequest {
  return ClassInvitationRequestSchema.parse({
    kind,
    protocolVersion: "0.1",
    requestId: "request:1",
    classId: "class:a",
    ...(capacity === undefined ? {} : { capacity }),
  });
}

const change = { teacherId: "user:teacher", classId: "class:a", now: NOW };

describe("class invitation service", () => {
  it("shows the active code of a governed class", () => {
    const f = setup();
    expect(f.service.execute(TEACHER, request("class-invitation-query"))).toEqual({
      kind: "class-invitation",
      protocolVersion: "0.1",
      requestId: "request:1",
      classId: "class:a",
      available: true,
      invitation: STORED,
    });
    expect(f.repository.calls).toEqual([
      ["access", "user:teacher", "class:a"],
      ["read", "class:a"],
    ]);
    f.repository.invitation = undefined;
    expect(f.service.execute(TEACHER, request("class-invitation-query")).invitation).toBeNull();
  });

  it.each([
    [false, true],
    [true, false],
  ])("offers no code when governed is %s and the schema stores codes is %s", (governed, stored) => {
    const f = setup();
    f.repository.governed = governed;
    f.repository.stored = stored;
    expect(f.service.execute(TEACHER, request("class-invitation-query"))).toMatchObject({
      available: false,
      invitation: null,
    });
    expect(f.repository.calls).toEqual([["access", "user:teacher", "class:a"]]);
    for (const kind of [
      "class-invitation-create",
      "class-invitation-capacity",
      "class-invitation-rotate",
    ] as const)
      expect(() => f.service.execute(TEACHER, request(kind, 5))).toThrow(
        expect.objectContaining({ code: "request.conflict" }),
      );
    expect(() => f.service.execute(TEACHER, request("class-invitation-disable"))).toThrow(
      expect.objectContaining({ code: "request.conflict" }),
    );
    expect(f.repository.calls).toHaveLength(5);
  });

  it("refuses students before any lookup", () => {
    const f = setup();
    expect(() =>
      f.service.execute({ ...TEACHER, role: "student" }, request("class-invitation-query")),
    ).toThrow(expect.objectContaining({ code: "dashboard.forbidden" }));
    expect(f.repository.calls).toEqual([]);
  });

  it("creates and replaces a code drawn at random, checked against single-use invitations", () => {
    const f = setup();
    expect(f.service.execute(TEACHER, request("class-invitation-create", 25)).invitation).toEqual(
      STORED,
    );
    f.repository.outcomes = ["opened"];
    f.service.execute(TEACHER, request("class-invitation-rotate", 40));
    expect(f.repository.calls.filter(([call]) => call === "open")).toEqual([
      [
        "open",
        {
          ...change,
          capacity: 25,
          replace: false,
          code: "ABCD-EFGH-JKMN",
          codeHash: "digest:ABCD-EFGH-JKMN",
        },
      ],
      [
        "open",
        {
          ...change,
          capacity: 40,
          replace: true,
          code: "PQRS-TUVW-XYZ2",
          codeHash: "digest:PQRS-TUVW-XYZ2",
        },
      ],
    ]);
  });

  it("draws again while a code is taken and gives up after eight draws", () => {
    const f = setup();
    f.repository.outcomes = ["taken", "taken", "opened"];
    f.service.execute(TEACHER, request("class-invitation-create", 25));
    expect(f.repository.calls.filter(([call]) => call === "open")).toHaveLength(3);
    const exhausted = setup();
    exhausted.repository.outcomes = [];
    expect(() =>
      exhausted.service.execute(TEACHER, request("class-invitation-create", 25)),
    ).toThrow("No unused class invitation code could be drawn.");
    expect(exhausted.repository.calls.filter(([call]) => call === "open")).toHaveLength(8);
  });

  it("refuses a second code or replacing a missing one", () => {
    const f = setup();
    f.repository.outcomes = ["conflict"];
    expect(() => f.service.execute(TEACHER, request("class-invitation-create", 25))).toThrow(
      expect.objectContaining({ code: "request.conflict" }),
    );
    expect(f.repository.calls.filter(([call]) => call === "read")).toEqual([]);
  });

  it("changes the capacity and disables the code", () => {
    const f = setup();
    f.service.execute(TEACHER, request("class-invitation-capacity", 31));
    f.service.execute(TEACHER, request("class-invitation-disable"));
    expect(f.repository.calls.filter(([call]) => call !== "access" && call !== "read")).toEqual([
      ["capacity", { ...change, capacity: 31 }],
      ["disable", change],
    ]);
    f.repository.changed = false;
    for (const refused of [
      request("class-invitation-capacity", 1),
      request("class-invitation-disable"),
    ])
      expect(() => f.service.execute(TEACHER, refused)).toThrow(
        expect.objectContaining({ code: "request.conflict" }),
      );
  });
});
