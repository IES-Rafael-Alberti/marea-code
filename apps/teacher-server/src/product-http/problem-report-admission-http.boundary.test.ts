import { afterEach, describe, expect, it, vi } from "vitest";

import {
  IDENTIFIED_UPLOAD_LIMITS,
  PROBLEM_REPORT_ADMISSION,
  UNIDENTIFIED_UPLOAD_LIMITS,
} from "../problem-reports/contracts.js";
import {
  gzip,
  OTHER_REPORT_ID,
  REPORT_ID,
  reportJson,
} from "../problem-reports/problem-reports.fixture.js";
import {
  cleanUp,
  error,
  named,
  NOW,
  numbered,
  receipt,
  rememberedUpload,
  SECOND_TOKEN,
  send,
  setup,
  holder,
  stub,
  THIRD_TOKEN,
  upload,
} from "./problem-report-http.fixture.js";
import { SESSION_TOKEN } from "./product-http.fixture.js";
import { rememberRemoteAddress } from "./remote-address.js";

afterEach(cleanUp);

describe("problem report upload admission", () => {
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
    const write = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app } = setup(stub({ state: "conflict" }));
    const { attempts } = PROBLEM_REPORT_ADMISSION.identified;
    expect(attempts).toBe(60);
    for (let index = 0; index < attempts; index++)
      expect((await app.fetch(upload(numbered(index), {}, SESSION_TOKEN))).status).toBe(409);
    expect((await app.fetch(upload(numbered(100), {}, SESSION_TOKEN))).status).toBe(429);
    expect(write.mock.calls).toEqual([
      [
        '{"component":"problem-reports","event":"report-refused","reason":"sender-limit","identified":true,"suppressed":0}\n',
      ],
    ]);
    expect((await app.fetch(upload(numbered(101)))).status).toBe(409);
    vi.setSystemTime(Date.parse(NOW) + 86_399_999);
    expect((await app.fetch(upload(numbered(102), {}, SESSION_TOKEN))).status).toBe(429);
    vi.setSystemTime(Date.parse(NOW) + 86_400_000);
    expect((await app.fetch(upload(numbered(103), {}, SESSION_TOKEN))).status).toBe(409);
  });

  it("treats only a request naming a stored report as its retry", async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const receive = vi.fn(() => ({ state: "conflict" }) as const);
    const { app } = setup({ has: () => true, hasUnidentifiedRoom: () => false, receive });
    // Without the header there is nothing to retry, whatever the receiver knows.
    expect((await app.fetch(upload(gzip(reportJson())))).status).toBe(503);
    expect(receive).not.toHaveBeenCalled();
    expect((await app.fetch(upload(gzip(reportJson()), named(REPORT_ID)))).status).toBe(409);
    expect(receive).toHaveBeenCalledOnce();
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
  });

  it("refuses for good a declared length over the upload limit, before checking for room", async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app, store } = setup(undefined, { unidentifiedReports: 0 });
    const room = vi.spyOn(store, "hasUnidentifiedRoom");
    const over = String(UNIDENTIFIED_UPLOAD_LIMITS.compressedBytes + 1);
    expect(await send(app, upload(gzip(reportJson()), { "content-length": over }))).toEqual({
      status: 413,
      body: error("request.invalid", false),
    });
    expect(room).not.toHaveBeenCalled();
    // A student may declare that much; the body then disagrees with it.
    expect(
      (await app.fetch(upload(gzip(reportJson()), { "content-length": over }, SESSION_TOKEN)))
        .status,
    ).toBe(400);
  });

  it("reads a body declared at exactly the upload limit of either kind of sender", async () => {
    const { app } = setup();
    for (const [length, credential] of [
      [UNIDENTIFIED_UPLOAD_LIMITS.compressedBytes, undefined],
      [IDENTIFIED_UPLOAD_LIMITS.compressedBytes, SESSION_TOKEN],
    ] as const)
      // Past the early 413 and the room check, the shorter body disagrees with its length.
      expect(
        await send(
          app,
          upload(gzip(reportJson()), { "content-length": String(length) }, credential),
        ),
      ).toEqual({ status: 400, body: error("request.invalid", false) });
  });

  it("charges early refusals of oversized declarations, without reading or querying", async () => {
    const { app, store } = setup();
    const queries = [
      vi.spyOn(store, "has"),
      vi.spyOn(store, "hasUnidentifiedRoom"),
      vi.spyOn(store, "receive"),
    ];
    const pull = vi.fn();
    const over = { "content-length": String(UNIDENTIFIED_UPLOAD_LIMITS.compressedBytes + 1) };
    const oversized = () =>
      app.fetch(
        rememberedUpload(
          new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 }),
          "198.51.100.7",
          over,
        ),
      );
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { attempts } = PROBLEM_REPORT_ADMISSION.unidentified;
    for (let index = 0; index < attempts; index++) expect((await oversized()).status).toBe(413);
    expect((await oversized()).status).toBe(429);
    expect(pull).not.toHaveBeenCalled();
    for (const query of queries) expect(query).not.toHaveBeenCalled();
  });

  it("charges refusals for lack of room, so a full store cannot be probed for free", async () => {
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const { app, store } = setup(undefined, { unidentifiedReports: 0 });
    const room = vi.spyOn(store, "hasUnidentifiedRoom");
    const { attempts } = PROBLEM_REPORT_ADMISSION.unidentified;
    for (let index = 0; index < attempts; index++)
      expect((await app.fetch(rememberedUpload(numbered(index), "198.51.100.9"))).status).toBe(503);
    expect(room).toHaveBeenCalledTimes(attempts);
    const has = vi.spyOn(store, "has");
    expect((await app.fetch(rememberedUpload(numbered(99), "198.51.100.9"))).status).toBe(429);
    expect(room).toHaveBeenCalledTimes(attempts);
    expect(has).not.toHaveBeenCalled();
  });

  it("keeps separate upload slots, and one unidentified upload per address", async () => {
    const { app } = setup();
    const { releases, hold: pending } = holder(app);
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

  it("never confuses an address with a student's id when holding slots", async () => {
    const { app } = setup();
    const { releases, hold: held } = holder(app);
    // Each pair below would share one key if either prefix were missing.
    const uploads = [
      held(1, "s1"),
      held(2, "x", SESSION_TOKEN),
      held(3, "student:s1"),
      held(4, "y", THIRD_TOKEN),
    ];
    for (const release of releases) release();
    for (const response of await Promise.all(uploads.map(async (response) => response)))
      expect(response.status).toBe(200);
  });
});
