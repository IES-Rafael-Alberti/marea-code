import { MAX_PROBLEM_REPORT_UPLOAD_BYTES, PROBLEM_REPORT_ID_HEADER } from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AuthenticatedIdentity } from "../identity/contracts.js";
import { TeacherDomainError } from "../identity/errors.js";
import { SqliteProblemReportStore } from "../platform/persistence/sqlite-problem-report-store.js";
import {
  PROBLEM_REPORT_STORAGE_LIMITS,
  UNIDENTIFIED_UPLOAD_LIMITS,
  type ProblemReportReceiver,
} from "../problem-reports/contracts.js";
import {
  gzip,
  OTHER_REPORT_ID,
  REPORT_ID,
  reportDatabase,
  reportJson,
} from "../problem-reports/problem-reports.fixture.js";
import type { NodeSqliteTestDatabase } from "../../test-support/node-sqlite-database.boundary.js";
import {
  BASE_URL,
  capabilitiesRequest,
  createApplication,
  createServices,
  fetchJson,
  RecordingProvider,
  request,
  SESSION_TOKEN,
  TEACHER_TOKEN,
} from "./product-http.fixture.js";
import { rememberRemoteAddress } from "./remote-address.js";

const NOW = "2026-12-06T10:00:00.000Z";
const student: AuthenticatedIdentity = {
  classId: "class:one",
  displayName: "Student One",
  role: "student",
  userId: "s1",
};
const teacher: AuthenticatedIdentity = { ...student, role: "teacher", userId: "t1" };
const open: NodeSqliteTestDatabase[] = [];
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const database of open.splice(0)) database.close();
});

function setup(reports?: ProblemReportReceiver) {
  const database = reportDatabase();
  open.push(database);
  const store = new SqliteProblemReportStore(database, { now: () => NOW });
  const base = createServices(new RecordingProvider());
  const authenticate = vi.fn((token: string) => {
    if (token === SESSION_TOKEN) return { identity: student, principal: student };
    if (token === TEACHER_TOKEN) return { identity: teacher, principal: teacher };
    throw new TeacherDomainError("auth.invalid");
  });
  const app = createApplication({
    ...base,
    identity: { ...base.identity, authenticate },
    problemReports: reports ?? store,
  });
  return { app, authenticate, database, store };
}

function upload(
  body: BodyInit,
  headers: Readonly<Record<string, string>> = {},
  credential?: string,
): Request {
  return new Request(`${BASE_URL}/v1/reports`, {
    method: "POST",
    body,
    duplex: "half",
    headers: {
      host: "teacher.test",
      "content-type": "application/gzip",
      ...(credential === undefined ? {} : { authorization: `Bearer ${credential}` }),
      ...headers,
    },
  } as RequestInit);
}

function numbered(index: number): Uint8Array<ArrayBuffer> {
  const id = `report:${index.toString(16).padStart(8, "0")}-d9cb-469f-a165-70867728950e`;
  return gzip(reportJson({ reportId: id }));
}

function rememberedUpload(body: BodyInit, address: string): Request {
  const input = upload(body);
  rememberRemoteAddress(input, address);
  return input;
}

/** A receiver that admits everything and answers every report with `outcome`. */
function stub(outcome: ReturnType<ProblemReportReceiver["receive"]>): ProblemReportReceiver {
  return { has: () => false, admits: () => true, receive: () => outcome };
}

const receipt = (identified: boolean) => ({ reportId: REPORT_ID, receivedAt: NOW, identified });
const error = (code: string, retryable: boolean) => ({
  error: { code, retryable },
  protocolVersion: "0.1",
});

async function send(app: ReturnType<typeof setup>["app"], input: Request) {
  const { response, text } = await fetchJson(app, input);
  return { status: response.status, body: JSON.parse(text) as object };
}

describe("problem report upload HTTP", () => {
  it("advertises and serves reports only when the server can store them", async () => {
    const without = createApplication();
    const capabilities = await fetchJson(without, request("/v1/capabilities", capabilitiesRequest));
    expect(capabilities.text).not.toContain("marea.reports");
    expect(await send(without, upload(gzip(reportJson())))).toEqual({
      status: 404,
      body: error("request.invalid", false),
    });
    const { app } = setup();
    const advertised = await fetchJson(app, request("/v1/capabilities", capabilitiesRequest));
    expect((JSON.parse(advertised.text) as { capabilities: string[] }).capabilities.at(-1)).toBe(
      "marea.reports",
    );
  });

  it("stores a report without credentials as unidentified, with the listener's address", async () => {
    const { app, authenticate, database } = setup();
    const input = upload(gzip(reportJson()));
    rememberRemoteAddress(input, "198.51.100.4");
    const response = await app.fetch(input);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(await response.json()).toEqual(receipt(false));
    expect(authenticate).not.toHaveBeenCalled();
    expect(
      database.readOne("SELECT student_id, remote_address, message FROM marea_problem_reports"),
    ).toEqual({ student_id: null, remote_address: "198.51.100.4", message: "No arranca" });
  });

  it("attaches a valid student session and ignores invalid or teacher credentials", async () => {
    const { app, authenticate, database } = setup();
    expect(await send(app, upload(gzip(reportJson()), {}, SESSION_TOKEN))).toEqual({
      status: 200,
      body: receipt(true),
    });
    expect(authenticate).toHaveBeenCalledWith(SESSION_TOKEN);
    expect(
      database.readOne("SELECT student_id, class_id, run_id FROM marea_problem_reports"),
    ).toEqual({ student_id: "s1", class_id: "class:one", run_id: "run:tie" });
    for (const [index, credential] of [
      [1, "invalid_session_token_000000000000000000000"],
      [2, TEACHER_TOKEN],
    ] as const)
      expect(await send(app, upload(numbered(index), {}, credential))).toMatchObject({
        status: 200,
        body: { identified: false },
      });
    expect(
      await send(app, upload(numbered(3), { authorization: "Basic dXNlcjpwYXNz" })),
    ).toMatchObject({ status: 200, body: { identified: false } });
    expect(authenticate).toHaveBeenCalledTimes(3);
  });

  it("returns the original receipt to a retry and refuses another report under its id", async () => {
    const { app } = setup();
    await app.fetch(upload(gzip(reportJson()), {}, SESSION_TOKEN));
    expect(await send(app, upload(gzip(reportJson())))).toEqual({
      status: 200,
      body: receipt(true),
    });
    expect(await send(app, upload(gzip(reportJson({ message: null }))))).toEqual({
      status: 409,
      body: error("request.invalid", false),
    });
  });

  it("refuses a client over its rate limit before reading its body", async () => {
    const { app } = setup();
    const { unidentifiedPerHour } = PROBLEM_REPORT_STORAGE_LIMITS;
    for (let index = 0; index < unidentifiedPerHour; index++)
      expect((await app.fetch(upload(numbered(index)))).status).toBe(200);
    const pull = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
    expect(await send(app, upload(body))).toEqual({
      status: 429,
      body: error("request.invalid", true),
    });
    expect(pull).not.toHaveBeenCalled();
    // A student behind the same address keeps reporting.
    expect((await app.fetch(upload(numbered(100), {}, SESSION_TOKEN))).status).toBe(200);
  });

  it("asks the client to retry later when the receiver refuses at the last moment", async () => {
    const { app } = setup(stub({ state: "rate-limited" }));
    expect(await send(app, upload(gzip(reportJson())))).toEqual({
      status: 429,
      body: error("request.invalid", true),
    });
  });

  it("asks the client to retry later when storage is full, and tells the operator why", async () => {
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app } = setup(stub({ state: "full", reason: "database" }));
    expect(await send(app, upload(gzip(reportJson())))).toEqual({
      status: 503,
      body: error("server.error", true),
    });
    expect(await send(app, upload(gzip(reportJson()), {}, SESSION_TOKEN))).toMatchObject({
      status: 503,
    });
    expect(write.mock.calls).toEqual([
      [
        '{"component":"problem-reports","event":"report-refused","reason":"database","identified":false}\n',
      ],
      [
        '{"component":"problem-reports","event":"report-refused","reason":"database","identified":true}\n',
      ],
    ]);
  });

  it("refuses for good a report too large for a sender whose account is gone", async () => {
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app } = setup(stub({ state: "too-large" }));
    expect(await send(app, upload(gzip(reportJson()), {}, SESSION_TOKEN))).toEqual({
      status: 413,
      body: error("request.invalid", false),
    });
    expect(write).not.toHaveBeenCalled();
  });

  it("answers a retry naming a stored report even over the rate limit", async () => {
    const { app, database } = setup();
    const named = (id: string) => ({ [PROBLEM_REPORT_ID_HEADER]: id });
    expect((await app.fetch(upload(gzip(reportJson()), named(REPORT_ID)))).status).toBe(200);
    for (let index = 1; index < PROBLEM_REPORT_STORAGE_LIMITS.unidentifiedPerHour; index++)
      expect((await app.fetch(upload(numbered(index)))).status).toBe(200);
    expect(await send(app, upload(gzip(reportJson())))).toMatchObject({ status: 429 });
    expect(await send(app, upload(gzip(reportJson()), named(REPORT_ID)))).toEqual({
      status: 200,
      body: receipt(false),
    });
    // The named report must be the one sent, and still the same report.
    expect(await send(app, upload(numbered(50), named(REPORT_ID)))).toEqual({
      status: 400,
      body: error("request.invalid", false),
    });
    expect(
      await send(app, upload(gzip(reportJson({ message: null })), named(REPORT_ID))),
    ).toMatchObject({ status: 409 });
    // A report the server does not have is a new report, subject to the rate limit.
    expect(await send(app, upload(numbered(51), named(OTHER_REPORT_ID)))).toMatchObject({
      status: 429,
    });
    expect(database.readOne("SELECT COUNT(*) AS count FROM marea_problem_reports")).toEqual({
      count: 20n,
    });
  });

  it("refuses a body whose report is not the one its header names", async () => {
    const { app, database } = setup();
    expect(
      await send(app, upload(gzip(reportJson()), { [PROBLEM_REPORT_ID_HEADER]: OTHER_REPORT_ID })),
    ).toEqual({ status: 400, body: error("request.invalid", false) });
    expect(database.readOne("SELECT COUNT(*) AS count FROM marea_problem_reports")).toEqual({
      count: 0n,
    });
  });

  it("counts failed unidentified uploads against their address for an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(NOW));
    const { app, store } = setup();
    const admits = vi.spyOn(store, "admits");
    const from = (input: Request, address = "198.51.100.4") => {
      rememberRemoteAddress(input, address);
      return app.fetch(input);
    };
    const failed = () => admits.mock.calls.at(-1)?.[2];
    for (const [input, status] of [
      [upload(gzip(reportJson()), { "content-type": "application/json" }), 415],
      [upload(gzip(reportJson({ format: "other" }))), 400],
      // A student's failure is not charged to the address.
      [upload(gzip(reportJson({ format: "other" })), {}, SESSION_TOKEN), 400],
      [upload(gzip(reportJson())), 200],
      [upload(gzip(reportJson({ message: null }))), 409],
      [
        upload(gzip(reportJson()), { "content-length": String(MAX_PROBLEM_REPORT_UPLOAD_BYTES) }),
        413,
      ],
    ] as const)
      expect((await from(input)).status).toBe(status);
    expect((await from(upload(numbered(1)))).status).toBe(200);
    expect(failed()).toBe(4);
    // Other addresses and students are not charged.
    await from(upload(numbered(2)), "198.51.100.5");
    expect(failed()).toBe(0);
    await from(upload(numbered(3), {}, SESSION_TOKEN));
    expect(admits.mock.calls.at(-1)).toEqual([
      { userId: "s1", classId: "class:one" },
      "198.51.100.4",
      0,
    ]);
    vi.setSystemTime(Date.parse(NOW) + 3_600_000);
    await from(upload(numbered(4)));
    expect(failed()).toBe(0);
  });

  it("reads less from senders without a session", async () => {
    const { app } = setup();
    const header = { "content-length": String(UNIDENTIFIED_UPLOAD_LIMITS.compressedBytes + 1) };
    expect((await app.fetch(upload(gzip(reportJson()), header))).status).toBe(413);
    // The same declaration is within a student's limit; only the body then disagrees with it.
    expect((await app.fetch(upload(gzip(reportJson()), header, SESSION_TOKEN))).status).toBe(400);
  });

  it("answers a body that stops sending, frees its slot and counts the failure", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { app, store } = setup();
    const admits = vi.spyOn(store, "admits");
    const stalled = app.fetch(upload(new ReadableStream<Uint8Array>({ pull: () => undefined })));
    await vi.advanceTimersByTimeAsync(UNIDENTIFIED_UPLOAD_LIMITS.stallMs);
    const response = await stalled;
    expect(response.status).toBe(408);
    expect(await response.json()).toEqual(error("request.invalid", true));
    expect((await app.fetch(upload(gzip(reportJson())))).status).toBe(200);
    expect(admits.mock.calls.map((call) => call[2])).toEqual([0, 1]);
  });

  it("rejects the wrong type, an oversized body, an invalid report and a foreign host", async () => {
    const { app, database } = setup();
    for (const [input, status] of [
      [upload(gzip(reportJson()), { "content-type": "application/json" }), 415],
      [
        upload(gzip(reportJson()), {
          "content-length": String(MAX_PROBLEM_REPORT_UPLOAD_BYTES + 1),
        }),
        413,
      ],
      [upload(gzip(reportJson({ format: "other" }))), 400],
      [upload(gzip(reportJson()), { host: "other.test" }), 403],
    ] as const)
      expect(await send(app, input)).toEqual({ status, body: error("request.invalid", false) });
    expect(database.readOne("SELECT COUNT(*) AS count FROM marea_problem_reports")).toEqual({
      count: 0n,
    });
  });

  it("keeps separate upload slots, and one unidentified upload per address", async () => {
    const { app } = setup();
    const releases: (() => void)[] = [];
    const pending = (index: number, address: string, credential?: string) => {
      const input = upload(
        new ReadableStream<Uint8Array>({
          start(controller) {
            releases.push(() => {
              controller.enqueue(numbered(index));
              controller.close();
            });
          },
        }),
        {},
        credential,
      );
      rememberRemoteAddress(input, address);
      return app.fetch(input);
    };
    const busy = { status: 503, body: error("server.error", true) };
    const first = pending(1, "a");
    expect(await send(app, rememberedUpload(numbered(2), "a"))).toEqual(busy);
    const others = [pending(3, "b"), pending(4, "c")];
    expect(await send(app, rememberedUpload(numbered(5), "d"))).toEqual(busy);
    // Busy anonymous slots never block a student, who has two, even from a sending address.
    const students = [pending(6, "a", SESSION_TOKEN), pending(7, "a", SESSION_TOKEN)];
    expect(await send(app, upload(numbered(8), {}, SESSION_TOKEN))).toEqual(busy);
    for (const release of releases) release();
    for (const response of await Promise.all(
      [first, ...others, ...students].map(async (response) => response),
    ))
      expect(response.status).toBe(200);
    // Every slot is free again.
    const again = [
      pending(9, "a"),
      pending(10, "a", SESSION_TOKEN),
      pending(11, "a", SESSION_TOKEN),
    ];
    for (const release of releases.slice(5)) release();
    for (const response of await Promise.all(again.map(async (response) => response)))
      expect(response.status).toBe(200);
  });
});
