import {
  CLASS_INVITATION_PATH,
  ENROLLMENT_REFUSAL_HEADER,
  type ClassInvitationRequest,
} from "@marea/protocol";
import { describe, expect, it } from "vitest";

import type { AuthenticatedIdentity } from "../identity/contracts.js";
import { EnrollmentRefusedError, TeacherDomainError } from "../identity/errors.js";
import {
  createApplication,
  createServices,
  fetchJson,
  RecordingProvider,
  request,
  SESSION_TOKEN,
  TEACHER_TOKEN,
} from "./product-http.fixture.js";

const query = {
  kind: "class-invitation-query",
  protocolVersion: "0.1",
  requestId: "r:code",
  classId: "class:physics",
} as const;

const dashboard = (body: object, cookie?: string) =>
  request(CLASS_INVITATION_PATH, body, undefined, {
    origin: "https://dashboard.test",
    ...(cookie === undefined ? {} : { cookie: `marea_teacher_session=${cookie}` }),
  });

function withCodes() {
  const seen: [AuthenticatedIdentity, ClassInvitationRequest][] = [];
  const app = createApplication({
    ...createServices(new RecordingProvider()),
    classInvitations: {
      execute: (identity, body) => {
        seen.push([identity, body]);
        if (body.kind === "class-invitation-disable")
          throw new TeacherDomainError("request.conflict");
        return {
          kind: "class-invitation",
          protocolVersion: "0.1",
          requestId: body.requestId,
          classId: body.classId,
          available: true,
          invitation: null,
        };
      },
    },
  });
  return { app, seen };
}

describe("class invitation HTTP route", () => {
  it("serves the class teacher with the dashboard session", async () => {
    const test = withCodes();
    const answer = await test.app.fetch(dashboard(query, TEACHER_TOKEN));
    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ kind: "class-invitation", requestId: "r:code" });
    expect(test.seen).toEqual([[expect.objectContaining({ role: "teacher" }), query]]);
    const refused = await test.app.fetch(
      dashboard({ ...query, kind: "class-invitation-disable", requestId: "r:off" }, TEACHER_TOKEN),
    );
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ requestId: "r:off" });
  });

  it("validates the body and refuses anyone without a dashboard session", async () => {
    const test = withCodes();
    expect((await test.app.fetch(dashboard({}, TEACHER_TOKEN))).status).toBe(400);
    const searched = dashboard(query, TEACHER_TOKEN);
    expect((await test.app.fetch(new Request(`${searched.url}?x=1`, searched))).status).toBe(403);
    expect((await test.app.fetch(dashboard(query))).status).toBe(401);
    expect((await test.app.fetch(dashboard(query, SESSION_TOKEN))).status).toBe(403);
    expect(
      (
        await test.app.fetch(
          request(CLASS_INVITATION_PATH, query, undefined, {
            cookie: `marea_teacher_session=${TEACHER_TOKEN}`,
          }),
        )
      ).status,
    ).toBe(403);
    expect(test.seen).toEqual([]);
  });

  it("is absent from compositions without the service", async () => {
    const app = createApplication(createServices(new RecordingProvider()));
    expect((await app.fetch(dashboard(query, TEACHER_TOKEN))).status).toBe(404);
  });
});

describe("enrolment refusals", () => {
  const enrollment = {
    credentials: { login: "ana", password: "correct-password" },
    displayName: "Ana",
    invitationCode: "ABCD-EFGH-JKMN",
    kind: "student-invitation-enrollment",
    protocolVersion: "0.1",
    requestId: "request:enroll",
  };

  it.each(["code-invalid", "code-exhausted", "login-taken"] as const)(
    "tells the client why with %s, keeping the compatible error body",
    async (reason) => {
      const services = createServices(new RecordingProvider());
      const app = createApplication({
        ...services,
        identity: {
          ...services.identity,
          enroll: () => Promise.reject(new EnrollmentRefusedError(reason)),
        },
      });
      const result = await fetchJson(app, request("/v1/auth/enroll", enrollment));
      expect(result.response.status).toBe(409);
      expect(result.response.headers.get(ENROLLMENT_REFUSAL_HEADER)).toBe(reason);
      expect(JSON.parse(result.text)).toEqual({
        protocolVersion: "0.1",
        requestId: "request:enroll",
        error: { code: "request.invalid", retryable: false },
      });
    },
  );

  it("sends no hint for other refusals", async () => {
    const services = createServices(new RecordingProvider());
    const app = createApplication({
      ...services,
      identity: {
        ...services.identity,
        enroll: () => Promise.reject(new TeacherDomainError("request.conflict")),
      },
    });
    const result = await fetchJson(app, request("/v1/auth/enroll", enrollment));
    expect(result.response.headers.has(ENROLLMENT_REFUSAL_HEADER)).toBe(false);
  });
});
