import {
  MAX_PROBLEM_REPORT_UPLOAD_BYTES,
  PROBLEM_REPORT_ID_HEADER,
  type ProblemReportReceipt,
} from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AuthenticatedIdentity } from "../identity/contracts.js";
import { TeacherDomainError } from "../identity/errors.js";
import { SqliteProblemReportStore } from "../platform/persistence/sqlite-problem-report-store.js";
import {
  PROBLEM_REPORT_STORAGE_LIMITS,
  PROBLEM_REPORT_ADMISSION,
  UNIDENTIFIED_UPLOAD_LIMITS,
  type ProblemReportReceiver,
  type ProblemReportStorageLimits,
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
const second: AuthenticatedIdentity = { ...student, userId: "s2" };
const third: AuthenticatedIdentity = { ...student, userId: "s3" };
const SECOND_TOKEN = "second_student_session_token_00000000000000";
const THIRD_TOKEN = "third_student_session_token_000000000000000";
const open: NodeSqliteTestDatabase[] = [];
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const database of open.splice(0)) database.close();
});

function setup(reports?: ProblemReportReceiver, limits: Partial<ProblemReportStorageLimits> = {}) {
  const database = reportDatabase();
  open.push(database);
  const store = new SqliteProblemReportStore(
    database,
    { now: () => NOW },
    { ...PROBLEM_REPORT_STORAGE_LIMITS, ...limits },
  );
  const base = createServices(new RecordingProvider());
  const authenticate = vi.fn((token: string) => {
    if (token === SESSION_TOKEN) return { identity: student, principal: student };
    if (token === TEACHER_TOKEN) return { identity: teacher, principal: teacher };
    if (token === SECOND_TOKEN) return { identity: second, principal: second };
    if (token === THIRD_TOKEN) return { identity: third, principal: third };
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

function rememberedUpload(
  body: BodyInit,
  address: string,
  headers: Readonly<Record<string, string>> = {},
): Request {
  const input = upload(body, headers);
  rememberRemoteAddress(input, address);
  return input;
}

const named = (id: string) => ({ [PROBLEM_REPORT_ID_HEADER]: id });

/** A receiver that admits everything and answers every report with `outcome`. */
function stub(outcome: ReturnType<ProblemReportReceiver["receive"]>): ProblemReportReceiver {
  return { has: () => false, hasUnidentifiedRoom: () => true, receive: () => outcome };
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

  it("counts every upload an address starts, whatever its outcome, for an hour", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(NOW));
    const { app, store } = setup();
    const from = (input: Request, address = "198.51.100.4") => {
      rememberRemoteAddress(input, address);
      return app.fetch(input);
    };
    const attempts: number = PROBLEM_REPORT_ADMISSION.unidentified.attempts;
    expect(attempts).toBe(30);
    const outcomes = [
      [upload(gzip(reportJson()), { "content-type": "application/json" }), 415],
      [upload(gzip(reportJson({ format: "other" }))), 400],
      [upload(gzip(reportJson())), 200],
      [upload(gzip(reportJson()), named(REPORT_ID)), 200],
      [upload(gzip(reportJson({ message: null }))), 409],
    ] as const;
    for (const [input, status] of outcomes) expect((await from(input)).status).toBe(status);
    for (let index = outcomes.length; index < attempts; index++)
      expect((await from(upload(numbered(index)))).status).toBe(200);
    const pull = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const has = vi.spyOn(store, "has");
    const room = vi.spyOn(store, "hasUnidentifiedRoom");
    expect(await send(app, rememberedUpload(body, "198.51.100.4", named(REPORT_ID)))).toEqual({
      status: 429,
      body: error("request.invalid", true),
    });
    // The sender's count is checked before anything is looked up or read.
    expect(pull).not.toHaveBeenCalled();
    expect(has).not.toHaveBeenCalled();
    expect(room).not.toHaveBeenCalled();
    expect(write.mock.calls).toEqual([
      [
        '{"component":"problem-reports","event":"report-refused","reason":"sender-limit","identified":false,"suppressed":0}\n',
      ],
    ]);
    // Even a retry of a stored report counts.
    expect((await from(upload(gzip(reportJson()), named(REPORT_ID)))).status).toBe(429);
    // Other addresses and a student behind the same address keep reporting.
    expect((await from(upload(numbered(100)), "198.51.100.5")).status).toBe(200);
    expect((await from(upload(numbered(101), {}, SESSION_TOKEN))).status).toBe(200);
    vi.setSystemTime(Date.parse(NOW) + 3_600_000);
    expect((await from(upload(numbered(102)))).status).toBe(200);
  });

  it("counts every upload a student starts for a day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(NOW));
    const { app } = setup(stub({ state: "conflict" }));
    const { attempts } = PROBLEM_REPORT_ADMISSION.identified;
    expect(attempts).toBe(60);
    for (let index = 0; index < attempts; index++)
      expect((await app.fetch(upload(numbered(index), {}, SESSION_TOKEN))).status).toBe(409);
    expect((await app.fetch(upload(numbered(100), {}, SESSION_TOKEN))).status).toBe(429);
    expect((await app.fetch(upload(numbered(101)))).status).toBe(409);
    vi.setSystemTime(Date.parse(NOW) + 86_399_999);
    expect((await app.fetch(upload(numbered(102), {}, SESSION_TOKEN))).status).toBe(429);
    vi.setSystemTime(Date.parse(NOW) + 86_400_000);
    expect((await app.fetch(upload(numbered(103), {}, SESSION_TOKEN))).status).toBe(409);
  });

  it("asks the client to retry later when storage is full, and tells the operator why", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(NOW));
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app } = setup(stub({ state: "full", reason: "database" }));
    expect(await send(app, upload(gzip(reportJson())))).toEqual({
      status: 503,
      body: error("server.error", true),
    });
    // One line per reason and minute, then how many were left out.
    await app.fetch(upload(gzip(reportJson()), {}, SESSION_TOKEN));
    vi.setSystemTime(Date.parse(NOW) + 60_000);
    await app.fetch(upload(gzip(reportJson()), {}, SESSION_TOKEN));
    expect(write.mock.calls).toEqual([
      [
        '{"component":"problem-reports","event":"report-refused","reason":"database","identified":false,"suppressed":0}\n',
      ],
      [
        '{"component":"problem-reports","event":"report-refused","reason":"database","identified":true,"suppressed":1}\n',
      ],
    ]);
  });

  it("tells a student whose recent reports fill their share not to retry", async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app } = setup(stub({ state: "full", reason: "student-share" }));
    expect(await send(app, upload(gzip(reportJson()), {}, SESSION_TOKEN))).toEqual({
      status: 429,
      body: error("request.invalid", false),
    });
  });

  it("tells the operator, on every upload, which reports were deleted to make room", async () => {
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    let evicted: { reportId: string; reason: "stored" | "database" }[] = [
      { reportId: "report:a", reason: "stored" },
      { reportId: "report:b", reason: "database" },
      { reportId: "report:c", reason: "stored" },
    ];
    const { app } = setup({
      has: () => false,
      hasUnidentifiedRoom: () => true,
      receive: () => ({ state: "stored", receipt: receipt(true) as ProblemReportReceipt, evicted }),
    });
    expect(await send(app, upload(gzip(reportJson()), {}, SESSION_TOKEN))).toEqual({
      status: 200,
      body: receipt(true),
    });
    await app.fetch(upload(gzip(reportJson()), {}, SESSION_TOKEN));
    evicted = [];
    await app.fetch(upload(gzip(reportJson()), {}, SESSION_TOKEN));
    const line =
      '{"component":"problem-reports","event":"report-evicted","reportIds":["report:a","report:b","report:c"],"reasons":["stored","database"]}\n';
    expect(write.mock.calls).toEqual([[line], [line]]);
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

  it("refuses unidentified bodies unread while their share is full, except a stored report's retry", async () => {
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app } = setup(undefined, { unidentifiedReports: 1 });
    expect((await app.fetch(upload(gzip(reportJson()), named(REPORT_ID)))).status).toBe(200);
    const pull = vi.fn();
    const body = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
    expect(await send(app, upload(body))).toEqual({
      status: 503,
      body: error("server.error", true),
    });
    expect(pull).not.toHaveBeenCalled();
    expect(write.mock.calls).toEqual([
      [
        '{"component":"problem-reports","event":"report-refused","reason":"unidentified-share","identified":false,"suppressed":0}\n',
      ],
    ]);
    expect(await send(app, upload(gzip(reportJson()), named(REPORT_ID)))).toEqual({
      status: 200,
      body: receipt(false),
    });
    // A name the server does not have is no retry, and students still report.
    expect(await send(app, upload(numbered(1), named(OTHER_REPORT_ID)))).toMatchObject({
      status: 503,
    });
    expect((await app.fetch(upload(numbered(2), {}, SESSION_TOKEN))).status).toBe(200);
  });

  it("refuses unread an unidentified body whose declared length cannot fit", async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app } = setup(undefined, { unidentifiedBytes: 2_048 });
    const attempt = async (length: string) => {
      const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
        controller.enqueue(gzip(reportJson()));
        controller.close();
      });
      const body = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
      const response = await app.fetch(upload(body, { "content-length": length }));
      return { status: response.status, read: pull.mock.calls.length > 0 };
    };
    expect(await attempt("1025")).toEqual({ status: 503, read: false });
    // These are read, and then their length does not match the body.
    expect(await attempt("1024")).toEqual({ status: 400, read: true });
    expect(await attempt("abc")).toEqual({ status: 400, read: true });
    // One over the upload limit is refused as too large, not as full.
    const over = String(UNIDENTIFIED_UPLOAD_LIMITS.compressedBytes + 1);
    const roomy = setup(undefined, {
      unidentifiedBytes: UNIDENTIFIED_UPLOAD_LIMITS.compressedBytes + 1_024,
    });
    const response = await roomy.app.fetch(upload(gzip(reportJson()), { "content-length": over }));
    expect(response.status).toBe(413);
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

  it("reads less from senders without a session", async () => {
    const { app } = setup();
    const header = { "content-length": String(UNIDENTIFIED_UPLOAD_LIMITS.compressedBytes + 1) };
    expect((await app.fetch(upload(gzip(reportJson()), header))).status).toBe(413);
    // The same declaration is within a student's limit; only the body then disagrees with it.
    expect((await app.fetch(upload(gzip(reportJson()), header, SESSION_TOKEN))).status).toBe(400);
  });

  it("answers a body that stops sending and frees its slot", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { app } = setup();
    const stalled = app.fetch(upload(new ReadableStream<Uint8Array>({ pull: () => undefined })));
    await vi.advanceTimersByTimeAsync(UNIDENTIFIED_UPLOAD_LIMITS.stallMs);
    const response = await stalled;
    expect(response.status).toBe(408);
    expect(await response.json()).toEqual(error("request.invalid", true));
    expect((await app.fetch(upload(gzip(reportJson())))).status).toBe(200);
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
    // Busy anonymous slots never block students, who have two, one each, even from "a".
    const students = [pending(6, "a", SESSION_TOKEN)];
    expect(await send(app, upload(numbered(7), {}, SESSION_TOKEN))).toEqual(busy);
    students.push(pending(8, "a", SECOND_TOKEN));
    expect(await send(app, upload(numbered(12), {}, THIRD_TOKEN))).toEqual(busy);
    for (const release of releases) release();
    for (const response of await Promise.all(
      [first, ...others, ...students].map(async (response) => response),
    ))
      expect(response.status).toBe(200);
    // Every slot is free again.
    const again = [
      pending(9, "a"),
      pending(10, "a", SESSION_TOKEN),
      pending(11, "a", SECOND_TOKEN),
    ];
    for (const release of releases.slice(5)) release();
    for (const response of await Promise.all(again.map(async (response) => response)))
      expect(response.status).toBe(200);
  });
});
