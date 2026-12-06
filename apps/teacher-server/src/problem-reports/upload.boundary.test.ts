import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

import { MAX_PROBLEM_REPORT_BYTES, MAX_PROBLEM_REPORT_UPLOAD_BYTES } from "@marea/protocol";
import { describe, expect, it, vi } from "vitest";

import { CREATED_AT, gzip, REPORT_ID, reportJson } from "./problem-reports.fixture.js";
import { readProblemReportUpload } from "./upload.boundary.js";

function upload(
  body: BodyInit | null,
  headers: Readonly<Record<string, string>> = { "content-type": "application/gzip" },
) {
  return readProblemReportUpload(
    new Request("http://teacher.test/v1/reports", {
      method: "POST",
      body,
      headers,
      duplex: "half",
    } as RequestInit),
  );
}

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

describe("readProblemReportUpload", () => {
  it("returns the checked envelope, client, sizes and digest of a valid report", async () => {
    const json = reportJson();
    const body = gzip(json);
    expect(await upload(body)).toEqual({
      ok: true,
      upload: {
        envelope: JSON.parse(json) as object,
        clientVersion: "0.1.0-preview.53",
        clientPlatform: "linux-x64",
        compressed: Buffer.from(body),
        rawBytes: Buffer.byteLength(json),
        sha256: createHash("sha256").update(json).digest("hex"),
      },
    });
    const parsed = await upload(body);
    expect(parsed.ok && parsed.upload.envelope).toMatchObject({
      reportId: REPORT_ID,
      createdAt: CREATED_AT,
    });
  });

  it("accepts only the gzip content type, in any case and with parameters", async () => {
    const body = gzip(reportJson());
    for (const contentType of ["application/json", "application/gzipx", "text/plain"])
      expect(await upload(body, { "content-type": contentType })).toEqual({
        ok: false,
        status: 415,
      });
    expect(await upload(body, {})).toEqual({ ok: false, status: 415 });
    expect((await upload(body, { "content-type": " Application/GZIP ; charset=binary" })).ok).toBe(
      true,
    );
  });

  it("refuses a declared length over the upload limit before reading the body", async () => {
    const { stream, cancel } = chunked([gzip(reportJson())]);
    const pulled = vi.spyOn(stream, "getReader");
    expect(
      await upload(stream, {
        "content-type": "application/gzip",
        "content-length": String(MAX_PROBLEM_REPORT_UPLOAD_BYTES + 1),
      }),
    ).toEqual({ ok: false, status: 413 });
    expect(pulled).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    expect(
      (
        await upload(gzip(reportJson()), {
          "content-type": "application/gzip",
          "content-length": String(MAX_PROBLEM_REPORT_UPLOAD_BYTES),
        })
      ).ok,
    ).toBe(true);
  });

  it("stops reading and cancels a body that grows past the upload limit", async () => {
    const half = MAX_PROBLEM_REPORT_UPLOAD_BYTES / 2;
    const over = chunked([new Uint8Array(half), new Uint8Array(half + 1), new Uint8Array(1)]);
    expect(await upload(over.stream)).toEqual({ ok: false, status: 413 });
    expect(over.cancel).toHaveBeenCalledOnce();
    // Exactly the limit is read completely; it is then rejected only as an invalid gzip stream.
    const exact = chunked([new Uint8Array(half), new Uint8Array(half)]);
    expect(await upload(exact.stream)).toEqual({ ok: false, status: 400 });
    expect(exact.cancel).not.toHaveBeenCalled();
  });

  it("still answers when cancelling the oversized body fails", async () => {
    const cancel = vi.fn(() => Promise.reject(new Error("hostile cancel")));
    const { stream } = chunked([new Uint8Array(MAX_PROBLEM_REPORT_UPLOAD_BYTES + 1)], cancel);
    expect(await upload(stream)).toEqual({ ok: false, status: 413 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("rejects a missing or broken body as invalid", async () => {
    expect(await upload(null)).toEqual({ ok: false, status: 400 });
    const broken = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("connection reset"));
      },
    });
    expect(await upload(broken)).toEqual({ ok: false, status: 400 });
  });

  it("decompresses up to the report limit and refuses one byte more", async () => {
    const exact = await upload(gzip(reportOfSize(MAX_PROBLEM_REPORT_BYTES)));
    expect(exact.ok && exact.upload.rawBytes).toBe(MAX_PROBLEM_REPORT_BYTES);
    expect(await upload(gzip(reportOfSize(MAX_PROBLEM_REPORT_BYTES + 1)))).toEqual({
      ok: false,
      status: 413,
    });
  });

  it("rejects bodies that are not gzip, UTF-8, JSON or a report envelope", async () => {
    for (const body of [
      new TextEncoder().encode(reportJson()),
      gzip(reportJson()).subarray(0, 20),
      new Uint8Array(gzipSync(Buffer.from([0x7b, 0xff, 0x7d]))),
      gzip("{not json"),
      gzip(""),
      gzip(reportJson({ formatVersion: 2 })),
      gzip("null"),
    ])
      expect(await upload(body)).toEqual({ ok: false, status: 400 });
  });

  it("keeps short client texts and ignores anything else", async () => {
    const client = async (value: object | string | undefined) => {
      const parsed = await upload(gzip(reportJson({ client: value })));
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
