import {
  MAX_PROBLEM_REPORT_UPLOAD_BYTES,
  PROBLEM_REPORT_ID_HEADER,
  type ProblemReportReceipt,
} from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UNIDENTIFIED_UPLOAD_LIMITS } from "../problem-reports/contracts.js";
import { gzip, OTHER_REPORT_ID, reportJson } from "../problem-reports/problem-reports.fixture.js";
import {
  cleanUp,
  error,
  NOW,
  numbered,
  receipt,
  send,
  setup,
  stub,
  upload,
} from "./problem-report-http.fixture.js";
import {
  capabilitiesRequest,
  createApplication,
  fetchJson,
  request,
  SESSION_TOKEN,
  TEACHER_TOKEN,
} from "./product-http.fixture.js";
import { rememberRemoteAddress } from "./remote-address.js";

afterEach(cleanUp);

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

  it("never passes a teacher on as the student who sent the report", async () => {
    const receive = vi.fn(() => ({ state: "conflict" }) as const);
    const { app } = setup({ has: () => false, hasUnidentifiedRoom: () => true, receive });
    await app.fetch(upload(gzip(reportJson()), {}, TEACHER_TOKEN));
    expect(receive).toHaveBeenCalledWith(expect.objectContaining({ student: null }));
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

  it("asks the client to retry later when storage is full, and tells the operator why", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(NOW));
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app } = setup(stub({ state: "full", reason: "database" }));
    expect(await send(app, upload(gzip(reportJson())))).toEqual({
      status: 503,
      body: error("server.error", true),
    });
    // One line per reason, kind of sender and minute, then how many were left out.
    await app.fetch(upload(gzip(reportJson())));
    await app.fetch(upload(gzip(reportJson()), {}, SESSION_TOKEN));
    vi.setSystemTime(Date.parse(NOW) + 60_000);
    await app.fetch(upload(gzip(reportJson())));
    const line = (identified: boolean, suppressed: number) => [
      `{"component":"problem-reports","event":"report-refused","reason":"database","identified":${String(identified)},"suppressed":${String(suppressed)}}\n`,
    ];
    expect(write.mock.calls).toEqual([line(false, 0), line(true, 0), line(false, 1)]);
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
});
