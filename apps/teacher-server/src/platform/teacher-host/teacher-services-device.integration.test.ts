import {
  RUN_CONTINUED_ELSEWHERE_HEADER,
  RUN_DEVICE_HEADER,
  RUN_TAKE_OVER_HEADER,
} from "@marea/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("bun:sqlite", () => import("../operations/retention/retention-bun-sqlite.fixture.js"));

import { request } from "../../product-http/product-http.fixture.js";
import { composedHost, login, seededDatabase } from "./teacher-services.fixture.js";

const SCHOOL = "0123456789abcdef-school";
const HOME = "0123456789abcdef-home";

interface Device {
  readonly id: string;
  readonly takesOver?: boolean;
}

interface Answer {
  readonly status: number;
  readonly elsewhere: string | null;
  readonly token: string;
  readonly runId: string;
}

describe("the computer that owns a run", () => {
  let call: (path: string, body: object, token: string, device?: Device) => Promise<Answer>;
  let session: string;
  let database: ReturnType<typeof seededDatabase>;

  beforeEach(async () => {
    database = seededDatabase();
    const host = await composedHost(database);
    const student = await host.call("/v1/auth/login", login("student", "student-password"));
    session = (student.body.session as { token: string }).token;
    let requests = 0;
    call = async (path, body, token, device) => {
      requests += 1;
      const envelope = path === "/v1/runs/presence" ? {} : ({ protocolVersion: "0.1" } as const);
      const response = await host.app.fetch(
        request(path, { ...envelope, requestId: `request:${String(requests)}`, ...body }, token, {
          ...(device === undefined ? {} : { [RUN_DEVICE_HEADER]: device.id }),
          ...(device?.takesOver === true ? { [RUN_TAKE_OVER_HEADER]: "1" } : {}),
        }),
      );
      const answer = (await response.json()) as { lease?: { token: string; runId: string } };
      return {
        status: response.status,
        elsewhere: response.headers.get(RUN_CONTINUED_ELSEWHERE_HEADER),
        token: answer.lease?.token ?? "",
        runId: answer.lease?.runId ?? "",
      };
    };
  });

  let opens = 0;
  const open = (device?: Device, runId?: string) => {
    opens += 1;
    return call(
      "/v1/runs/open",
      {
        clientSessionId: "client:one",
        clientVersion: "0.2.0",
        idempotencyKey: `open:${String(opens)}`,
        intent: { kind: runId === undefined ? "new" : "resume" },
        project: { displayName: "Wave lab" },
        ...(runId === undefined ? {} : { runId }),
      },
      session,
      device,
    );
  };
  const renew = (runId: string, device?: Device) =>
    call("/v1/runs/lease-renew", { kind: "run-lease-renewal", runId }, session, device);
  const close = (runId: string, device?: Device) =>
    call("/v1/runs/close", { reason: "student-exit", runId }, session, device);
  const presence = (token: string) => call("/v1/runs/presence", {}, token);
  /** The server's clock is fixed, so the first computer opened the run a minute earlier. */
  const aMinutePasses = () => {
    database.execute("UPDATE marea_run_leases SET issued_at = '2026-01-01T00:00:00.000Z'");
  };

  it("belongs to the last one that took it over, and the first one learns where it went", async () => {
    const first = await open({ id: SCHOOL });
    expect(first.status).toBe(201);
    aMinutePasses();
    const second = await open({ id: HOME, takesOver: true }, first.runId);
    expect(second).toMatchObject({ status: 201, runId: first.runId });

    const refused = { status: 409, elsewhere: "true" };
    expect(await presence(first.token)).toMatchObject(refused);
    expect(await open({ id: SCHOOL }, first.runId)).toMatchObject(refused);
    expect(await renew(first.runId, { id: SCHOOL })).toMatchObject(refused);
    expect(await close(first.runId, { id: SCHOOL })).toMatchObject(refused);

    // Nothing the first computer tried disturbed the second one.
    expect(await presence(second.token)).toMatchObject({ status: 200, elsewhere: null });
    expect((await open({ id: HOME }, first.runId)).status).toBe(201);
    expect((await renew(first.runId, { id: HOME })).status).toBe(200);
    expect((await close(first.runId, { id: HOME })).status).toBe(200);
    expect(await presence(second.token)).toMatchObject({ status: 409, elsewhere: null });
  });

  it("can be taken back, and closed from a computer that does not own it when the student says so", async () => {
    const first = await open({ id: SCHOOL });
    await open({ id: HOME, takesOver: true }, first.runId);
    expect((await open({ id: SCHOOL, takesOver: true }, first.runId)).status).toBe(201);
    expect(await renew(first.runId, { id: HOME })).toMatchObject({ status: 409 });
    expect((await close(first.runId, { id: HOME, takesOver: true })).status).toBe(200);
  });

  it("does not blame another computer for a lease the same one replaced", async () => {
    const first = await open({ id: SCHOOL });
    await open({ id: SCHOOL }, first.runId);
    expect(await presence(first.token)).toMatchObject({ status: 409, elsewhere: null });
    expect(await presence("unknown-token-0000000000000000000000")).toMatchObject({
      elsewhere: null,
    });
  });

  it("keeps working as before for clients that do not name their computer", async () => {
    const first = await open({ id: SCHOOL });
    expect((await renew(first.runId)).status).toBe(200);
    aMinutePasses();
    const older = await open(undefined, first.runId);
    expect(older.status).toBe(201);
    expect(await presence(first.token)).toMatchObject({ status: 409, elsewhere: null });
    // The run has no owner now, so any computer may go on with it.
    expect((await open({ id: HOME }, first.runId)).status).toBe(201);
    expect((await open({ id: "short" }, first.runId)).status).toBe(201);
    expect((await close(first.runId)).status).toBe(200);
  });
});
