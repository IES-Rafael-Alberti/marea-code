import {
  CLASS_INVITATION_PATH,
  ClassInvitationCodeSchema,
  ENROLLMENT_REFUSAL_HEADER,
} from "@marea/protocol";
import { createClassInvitationsMigrationCatalog } from "@marea/sqlite-storage/catalogs";
import { describe, expect, it, vi } from "vitest";

import { request } from "../../product-http/product-http.fixture.js";
import { NOW, composedHost, login, seededDatabase } from "./teacher-services.fixture.js";

vi.mock("bun:sqlite", () => import("../operations/retention/retention-bun-sqlite.fixture.js"));

function governedDatabase() {
  const database = seededDatabase();
  for (const migration of createClassInvitationsMigrationCatalog().slice(8))
    for (const sql of migration.statements) database.executeScript(sql);
  database.execute(
    "INSERT INTO marea_centers (id, display_name, version, created_at, updated_at) VALUES ('center:a', 'Center', 'v', ?1, ?1)",
    [NOW],
  );
  database.execute(
    "INSERT INTO marea_governance_accounts (user_id, owner_center_id, state, version, created_at, updated_at) VALUES ('t1', 'center:a', 'active', 'v', ?1, ?1)",
    [NOW],
  );
  database.execute(
    "INSERT INTO marea_center_memberships (center_id, user_id, capability, state, version, created_at, updated_at) VALUES ('center:a', 't1', 'member', 'active', 'v', ?1, ?1)",
    [NOW],
  );
  database.execute(
    "INSERT INTO marea_governance_classes (class_id, center_id, version, created_at, updated_at) VALUES ('class:one', 'center:a', 'v', ?1, ?1)",
    [NOW],
  );
  database.execute(
    "INSERT INTO marea_governance_memberships (class_id, center_id, user_id, role, state, version, created_at, updated_at) VALUES ('class:one', 'center:a', 't1', 'teacher', 'active', 'v', ?1, ?1)",
    [NOW],
  );
  return database;
}

async function teacher(host: Awaited<ReturnType<typeof composedHost>>) {
  const signedIn = await host.app.fetch(
    request("/v1/auth/login", login("teacher", "teacher-password")),
  );
  const cookie = String(signedIn.headers.get("set-cookie")).split(";")[0] ?? "";
  return async (kind: string, extra: object = {}) => {
    const response = await host.app.fetch(
      request(
        CLASS_INVITATION_PATH,
        {
          kind,
          protocolVersion: "0.1",
          requestId: `request:${kind}`,
          classId: "class:one",
          ...extra,
        },
        undefined,
        { cookie, origin: "https://dashboard.test" },
      ),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
}

async function enroll(host: Awaited<ReturnType<typeof composedHost>>, code: string, user: string) {
  const response = await host.app.fetch(
    request("/v1/auth/enroll", {
      kind: "student-invitation-enrollment",
      protocolVersion: "0.1",
      requestId: `request:enroll-${user}`,
      invitationCode: code,
      displayName: `Student ${user}`,
      credentials: { login: user, password: `password-${user}` },
    }),
  );
  return { status: response.status, refusal: response.headers.get(ENROLLMENT_REFUSAL_HEADER) };
}

describe("class invitation code through the composed teacher host", () => {
  it("lets the class teacher hand out a code students enrol with until it is full", async () => {
    const host = await composedHost(governedDatabase());
    const code = await teacher(host);
    expect(await code("class-invitation-query")).toMatchObject({
      status: 200,
      body: { available: true, invitation: null },
    });
    const created = await code("class-invitation-create", { capacity: 1 });
    expect(created).toMatchObject({ status: 200, body: { invitation: { capacity: 1, used: 0 } } });
    const invitation = created.body.invitation as { code: string };
    expect(ClassInvitationCodeSchema.parse(invitation.code)).toBe(invitation.code);

    expect(await enroll(host, invitation.code.toLowerCase(), "ana")).toEqual({
      status: 201,
      refusal: null,
    });
    expect(await enroll(host, invitation.code, "student")).toEqual({
      status: 409,
      refusal: "code-exhausted",
    });
    expect(await code("class-invitation-capacity", { capacity: 2 })).toMatchObject({
      body: { invitation: { capacity: 2, used: 1 } },
    });
    expect(await enroll(host, invitation.code, "student")).toEqual({
      status: 409,
      refusal: "login-taken",
    });
    const signedIn = await host.call("/v1/auth/login", login("ana", "password-ana"));
    expect(signedIn).toMatchObject({ status: 200, body: { principal: { role: "student" } } });

    const rotated = await code("class-invitation-rotate", { capacity: 3 });
    const next = (rotated.body.invitation as { code: string }).code;
    expect(next).not.toBe(invitation.code);
    expect(rotated.body.invitation).toMatchObject({ capacity: 3, used: 0 });
    expect(await enroll(host, invitation.code, "bea")).toEqual({
      status: 409,
      refusal: "code-invalid",
    });
    expect(await enroll(host, next, "bea")).toEqual({ status: 201, refusal: null });
    expect(await code("class-invitation-disable")).toMatchObject({
      body: { invitation: null },
    });
    expect(await enroll(host, next, "cai")).toEqual({ status: 409, refusal: "code-invalid" });
  });

  it("offers no code for a class that is not adopted by a center", async () => {
    const host = await composedHost(seededDatabase());
    const code = await teacher(host);
    expect(await code("class-invitation-query")).toMatchObject({
      status: 200,
      body: { available: false, invitation: null },
    });
    expect((await code("class-invitation-create", { capacity: 1 })).status).toBe(409);
  });
});
