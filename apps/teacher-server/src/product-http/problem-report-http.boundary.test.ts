import { MAX_PROBLEM_REPORT_UPLOAD_BYTES } from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AuthenticatedIdentity } from "../identity/contracts.js";
import { TeacherDomainError } from "../identity/errors.js";
import { SqliteProblemReportStore } from "../platform/persistence/sqlite-problem-report-store.js";
import {
  UNIDENTIFIED_REPORTS_PER_HOUR,
  type ProblemReportReceiver,
} from "../problem-reports/contracts.js";
import {
  gzip,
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
  for (const database of open.splice(0)) database.close();
});

function setup(reports?: ProblemReportReceiver) {
  const database = reportDatabase();
  open.push(database);
  const base = createServices(new RecordingProvider());
  const authenticate = vi.fn((token: string) => {
    if (token === SESSION_TOKEN) return { identity: student, principal: student };
    if (token === TEACHER_TOKEN) return { identity: teacher, principal: teacher };
    throw new TeacherDomainError("auth.invalid");
  });
  const app = createApplication({
    ...base,
    identity: { ...base.identity, authenticate },
    problemReports: reports ?? new SqliteProblemReportStore(database, { now: () => NOW }),
  });
  return { app, authenticate, database };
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

  it("asks a client over its rate limit to retry later", async () => {
    const { app } = setup();
    for (let index = 0; index < UNIDENTIFIED_REPORTS_PER_HOUR; index++)
      expect((await app.fetch(upload(numbered(index)))).status).toBe(200);
    expect(await send(app, upload(numbered(100)))).toEqual({
      status: 429,
      body: error("request.invalid", true),
    });
  });

  it("asks the client to retry later when storage is full", async () => {
    const { app } = setup({ receive: () => ({ state: "full" }) });
    expect(await send(app, upload(gzip(reportJson())))).toEqual({
      status: 503,
      body: error("server.error", true),
    });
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

  it("reads at most two uploads at once and frees each slot when it ends", async () => {
    const { app } = setup();
    const releases: (() => void)[] = [];
    const pending = (index: number) =>
      app.fetch(
        upload(
          new ReadableStream<Uint8Array>({
            start(controller) {
              releases.push(() => {
                controller.enqueue(numbered(index));
                controller.close();
              });
            },
          }),
        ),
      );
    const first = pending(1);
    const second = pending(2);
    expect(await send(app, upload(numbered(3)))).toEqual({
      status: 503,
      body: error("server.error", true),
    });
    for (const release of releases) release();
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    const third = pending(4);
    expect((await app.fetch(upload(numbered(5)))).status).toBe(200);
    releases[2]?.();
    expect((await third).status).toBe(200);
  });
});
