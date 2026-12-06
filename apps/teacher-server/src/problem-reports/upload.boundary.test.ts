import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  IDENTIFIED_UPLOAD_LIMITS,
  PROBLEM_REPORT_UPLOAD_SLOTS,
  UNIDENTIFIED_UPLOAD_LIMITS,
  type ProblemReportUploadLimits,
} from "./contracts.js";
import { CREATED_AT, gzip, REPORT_ID, reportJson } from "./problem-reports.fixture.js";
import { readProblemReportUpload } from "./upload.boundary.js";

const BODY = gzip(reportJson());
/** Small limits so every boundary is exercised cheaply; the defaults are pinned below. */
const LIMITS: ProblemReportUploadLimits = {
  compressedBytes: BODY.byteLength,
  rawBytes: 4_000,
  stallMs: 15_000,
  totalMs: 60_000,
};

afterEach(() => {
  vi.useRealTimers();
});

function upload(
  body: BodyInit | null,
  headers: Readonly<Record<string, string>> = { "content-type": "application/gzip" },
  limits: ProblemReportUploadLimits = LIMITS,
) {
  return readProblemReportUpload(
    new Request("http://teacher.test/v1/reports", {
      method: "POST",
      body,
      headers,
      duplex: "half",
    } as RequestInit),
    limits,
  );
}

const declared = (length: string) => ({
  "content-type": "application/gzip",
  "content-length": length,
});

/** A report padded so that its JSON is exactly `bytes` long. */
function reportOfSize(bytes: number): string {
  const base = reportJson({ padding: "" });
  return reportJson({ padding: "x".repeat(bytes - base.length) });
}

function chunked(chunks: readonly Uint8Array[], cancel = vi.fn()) {
  let index = 0;
  return {
    cancel,
    stream: new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks[index++];
        if (chunk === undefined) controller.close();
        else controller.enqueue(chunk);
      },
      cancel,
    }),
  };
}

/** Exposes a promise's value once it settles, so a test can tell it is still pending. */
function pending<T>(promise: Promise<T>): { value: T | undefined } {
  const state: { value: T | undefined } = { value: undefined };
  void promise.then((value) => {
    state.value = value;
  });
  return state;
}

describe("readProblemReportUpload", () => {
  it("allows a signed-in student the protocol limits and anyone else less", () => {
    expect(IDENTIFIED_UPLOAD_LIMITS).toEqual({
      compressedBytes: 16_777_216,
      rawBytes: 33_554_432,
      stallMs: 15_000,
      totalMs: 300_000,
    });
    expect(UNIDENTIFIED_UPLOAD_LIMITS).toEqual({
      compressedBytes: 4_194_304,
      rawBytes: 16_777_216,
      stallMs: 15_000,
      totalMs: 60_000,
    });
    expect(PROBLEM_REPORT_UPLOAD_SLOTS).toEqual({ identified: 2, unidentified: 3 });
  });

  it("returns the checked envelope, client, sizes and digest of a valid report", async () => {
    const json = reportJson();
    expect(await upload(BODY)).toEqual({
      ok: true,
      upload: {
        envelope: JSON.parse(json) as object,
        clientVersion: "0.1.0-preview.53",
        clientPlatform: "linux-x64",
        compressed: Buffer.from(BODY),
        rawBytes: Buffer.byteLength(json),
        sha256: createHash("sha256").update(json).digest("hex"),
      },
    });
    const parsed = await upload(BODY);
    expect(parsed.ok && parsed.upload.envelope).toMatchObject({
      reportId: REPORT_ID,
      createdAt: CREATED_AT,
    });
  });

  it("accepts only the gzip content type, in any case and with parameters", async () => {
    for (const contentType of ["application/json", "application/gzipx", "text/plain"])
      expect(await upload(BODY, { "content-type": contentType })).toEqual({
        ok: false,
        status: 415,
      });
    expect(await upload(BODY, {})).toEqual({ ok: false, status: 415 });
    expect((await upload(BODY, { "content-type": " Application/GZIP ; charset=binary" })).ok).toBe(
      true,
    );
  });

  it("refuses a declared length over the upload limit before reading the body", async () => {
    const { stream, cancel } = chunked([BODY]);
    const pulled = vi.spyOn(stream, "getReader");
    expect(await upload(stream, declared(String(BODY.byteLength + 1)))).toEqual({
      ok: false,
      status: 413,
    });
    expect(pulled).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect((await upload(BODY, declared(String(BODY.byteLength)))).ok).toBe(true);
  });

  it("accepts only a declared length of plain digits that matches the body", async () => {
    const length = BODY.byteLength;
    for (const header of [
      `0x${length.toString(16)}`,
      `${String(length)}x`,
      `+${String(length)}`,
      "abc",
      String(length - 1),
    ])
      expect(await upload(BODY, declared(header))).toEqual({ ok: false, status: 400 });
    // A shorter body than declared is incomplete.
    expect(
      await upload(BODY, declared(String(length)), { ...LIMITS, compressedBytes: length + 1 }),
    ).toMatchObject({ ok: true });
    expect(await upload(BODY.subarray(0, length - 1), declared(String(length)))).toEqual({
      ok: false,
      status: 400,
    });
  });

  it("stops reading and cancels a body that grows past the upload limit", async () => {
    const limits = { ...LIMITS, compressedBytes: 10 };
    const over = chunked([new Uint8Array(5), new Uint8Array(6), new Uint8Array(1)]);
    expect(await upload(over.stream, undefined, limits)).toEqual({ ok: false, status: 413 });
    expect(over.cancel).toHaveBeenCalledOnce();
    // Exactly the limit is read completely; it is then rejected only as an invalid gzip stream.
    const exact = chunked([new Uint8Array(5), new Uint8Array(5)]);
    expect(await upload(exact.stream, undefined, limits)).toEqual({ ok: false, status: 400 });
    expect(exact.cancel).not.toHaveBeenCalled();
  });

  it("still answers when cancelling the oversized body fails", async () => {
    const cancel = vi.fn(() => Promise.reject(new Error("hostile cancel")));
    const { stream } = chunked([new Uint8Array(BODY.byteLength + 1)], cancel);
    expect(await upload(stream)).toEqual({ ok: false, status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("gives up on a body that stops sending and cancels it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const cancel = vi.fn();
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(BODY.subarray(0, 10));
      },
      cancel,
    });
    const result = pending(upload(stalled));
    await vi.advanceTimersByTimeAsync(14_999);
    expect(result.value).toBeUndefined();
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => {
      expect(result.value).toEqual({ ok: false, status: 408 });
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("keeps reading a slow body that still sends, up to the overall limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let send = (): void => undefined;
    const slow = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          send = () => {
            controller.enqueue(new Uint8Array(1));
          };
        },
      },
      { highWaterMark: 0 },
    );
    const result = pending(upload(slow));
    for (let elapsed = 0; elapsed < 59_999; elapsed += 10_000) {
      send();
      await vi.advanceTimersByTimeAsync(Math.min(10_000, 59_999 - elapsed));
    }
    expect(result.value).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(() => {
      expect(result.value).toEqual({ ok: false, status: 408 });
    });
  });

  it("answers a timeout even when the cancelled stream fails its pending read", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let fail = (): void => undefined;
    const reader = {
      read: () =>
        new Promise<never>((_resolve, reject) => {
          fail = () => {
            reject(new Error("cancelled"));
          };
        }),
      cancel: vi.fn(() => {
        fail();
        return Promise.resolve();
      }),
    };
    const request = new Request("http://teacher.test/v1/reports", {
      method: "POST",
      headers: { "content-type": "application/gzip" },
    });
    Object.defineProperty(request, "body", { value: { getReader: () => reader } });
    const result = pending(readProblemReportUpload(request, LIMITS));
    await vi.advanceTimersByTimeAsync(15_000);
    await vi.waitFor(() => {
      expect(result.value).toEqual({ ok: false, status: 408 });
    });
    expect(reader.cancel).toHaveBeenCalledOnce();
  });

  it("stops the deadline as soon as the body has arrived, whatever the outcome", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    expect((await upload(BODY)).ok).toBe(true);
    expect(await upload(new Uint8Array(BODY.byteLength + 1))).toEqual({ ok: false, status: 413 });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects a missing or broken body as invalid", async () => {
    expect(await upload(null)).toEqual({ ok: false, status: 400 });
    // Even a complete report is refused when the connection then fails.
    let sent = false;
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) controller.error(new Error("connection reset"));
        else controller.enqueue(BODY);
        sent = true;
      },
    });
    expect(await upload(broken)).toEqual({ ok: false, status: 400 });
  });

  it("decompresses up to the given limit and refuses one byte more", async () => {
    const limits = { ...LIMITS, compressedBytes: 1_000_000 };
    const exact = await upload(gzip(reportOfSize(4_000)), undefined, limits);
    expect(exact.ok && exact.upload.rawBytes).toBe(4_000);
    expect(await upload(gzip(reportOfSize(4_001)), undefined, limits)).toEqual({
      ok: false,
      status: 413,
    });
  });

  it("rejects bodies that are not gzip, UTF-8, JSON or a report envelope", async () => {
    for (const body of [
      new TextEncoder().encode(reportJson()),
      BODY.subarray(0, 20),
      new Uint8Array(gzipSync(Buffer.from([0x7b, 0xff, 0x7d]))),
      // A valid envelope with one invalid UTF-8 byte inside a string value.
      new Uint8Array(
        gzipSync(
          Buffer.concat(
            reportJson({ padding: "@" })
              .split("@")
              .flatMap((part, index) => [
                ...(index === 0 ? [] : [Buffer.from([0xff])]),
                Buffer.from(part),
              ]),
          ),
        ),
      ),
      gzip("{not json"),
      gzip(""),
      gzip(reportJson({ formatVersion: 2 })),
      gzip("null"),
    ])
      expect(await upload(body, undefined, { ...LIMITS, compressedBytes: 1_000_000 })).toEqual({
        ok: false,
        status: 400,
      });
  });

  it("keeps short client texts and ignores anything else", async () => {
    const client = async (value: object | string | undefined) => {
      const parsed = await upload(gzip(reportJson({ client: value })), undefined, {
        ...LIMITS,
        compressedBytes: 1_000_000,
      });
      return parsed.ok ? [parsed.upload.clientVersion, parsed.upload.clientPlatform] : parsed;
    };
    expect(await client({ version: "v".repeat(128), platform: "win32-x64" })).toEqual([
      "v".repeat(128),
      "win32-x64",
    ]);
    expect(await client({ version: "v".repeat(129), platform: 7 })).toEqual([null, null]);
    expect(await client({ platform: "darwin-arm64" })).toEqual([null, "darwin-arm64"]);
    expect(await client("0.1.0")).toEqual([null, null]);
    expect(await client(undefined)).toEqual([null, null]);
  });
});
