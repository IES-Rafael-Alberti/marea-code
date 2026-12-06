import { randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { fitReport } from "./report-upload.boundary.js";

const REPORT_ID = "report:00000000-0000-4000-8000-000000000001";
const MIB = 1_048_576;

describe("fitReport", () => {
  const roomy = { compressedBytes: MIB, rawBytes: MIB };
  const file = (path: string, text: string, extra: object = {}) => ({
    path,
    bytes: 1,
    text,
    ...extra,
  });
  const report = () => ({
    reportId: REPORT_ID,
    installation: [file("i", "I".repeat(100))],
    state: [
      null,
      file("a", "A".repeat(100)),
      { path: "x", bytes: 1 },
      file("b", "B".repeat(100), { truncated: true }),
    ],
  });

  it("compresses a report that fits as it is", () => {
    const fitted = fitReport(report(), roomy);
    expect(fitted?.trimmed).toBe(false);
    expect(gunzipSync(fitted?.body ?? Buffer.alloc(0)).toString()).toBe(JSON.stringify(report()));
  });

  it("leaves out the least useful content until it fits, and only in the upload", () => {
    const original = report();
    const raw = Buffer.byteLength(JSON.stringify(original));
    const fitted = fitReport(original, { ...roomy, rawBytes: raw - 50 });
    expect(fitted?.trimmed).toBe(true);
    const sent = JSON.parse(gunzipSync(fitted?.body ?? Buffer.alloc(0)).toString()) as ReturnType<
      typeof report
    >;
    expect(sent.state).toEqual([
      null,
      file("a", "A".repeat(100)),
      { path: "x", bytes: 1 },
      { path: "b", bytes: 1, omitted: "budget" },
    ]);
    expect(sent.installation).toEqual(original.installation);
    expect(original).toEqual(report());
  });

  it("leaves out installation content last, once the state has none left", () => {
    const raw = Buffer.byteLength(JSON.stringify(report()));
    const fitted = fitReport(report(), { ...roomy, rawBytes: raw - 230 });
    const sent = JSON.parse(gunzipSync(fitted?.body ?? Buffer.alloc(0)).toString()) as ReturnType<
      typeof report
    >;
    expect(sent.state.map((entry) => entry !== null && "text" in entry)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(sent.installation[0]).toEqual({ path: "i", bytes: 1, omitted: "budget" });
  });

  it("stops leaving out content once exactly enough is gone", () => {
    const raw = Buffer.byteLength(JSON.stringify(report()));
    // Leaving out b's text, quotes included, is exactly the excess.
    const fitted = fitReport(report(), { ...roomy, rawBytes: raw - 102 });
    const sent = JSON.parse(gunzipSync(fitted?.body ?? Buffer.alloc(0)).toString()) as ReturnType<
      typeof report
    >;
    expect(sent.state[1]).toEqual(file("a", "A".repeat(100)));
    expect(sent.state[3]).toEqual({ path: "b", bytes: 1, omitted: "budget" });
  });

  it("keeps the files it did not need for the next round", () => {
    const plain = {
      installation: [file("i", "I".repeat(100))],
      state: [null, 5, file("a", "A".repeat(100)), file("b", "B".repeat(100))],
    };
    const raw = Buffer.byteLength(JSON.stringify(plain));
    // The note that b's text was left out is longer than what that leaves the first round short.
    const fitted = fitReport(plain, { ...roomy, rawBytes: raw - 102 });
    expect(fitted?.trimmed).toBe(true);
    const sent = JSON.parse(gunzipSync(fitted?.body ?? Buffer.alloc(0)).toString()) as typeof plain;
    expect(sent.state).toEqual([
      null,
      5,
      { path: "a", bytes: 1, omitted: "budget" },
      { path: "b", bytes: 1, omitted: "budget" },
    ]);
    expect(sent.installation).toEqual(plain.installation);
  });

  it("sends a report exactly at its limits as it is", () => {
    const small = { message: "m" };
    const json = JSON.stringify(small);
    const limits = { rawBytes: Buffer.byteLength(json), compressedBytes: gzipSync(json).length };
    expect(fitReport(small, limits)).toEqual({ body: gzipSync(json), trimmed: false });
  });

  it("fits the compressed size too, keeping the most useful files", () => {
    const random = (seed: string) => `${seed}${randomBytes(15_000).toString("base64")}`;
    const big = {
      reportId: REPORT_ID,
      installation: [file("i", random("i"))],
      state: [file("a", random("a")), file("b", random("b")), file("c", random("c"))],
    };
    const whole = gzipSync(JSON.stringify(big)).length;
    const limit = whole - 5_000;
    const fitted = fitReport(big, { rawBytes: MIB, compressedBytes: limit });
    expect(fitted?.trimmed).toBe(true);
    expect(fitted?.body.length).toBeLessThanOrEqual(limit);
    const sent = JSON.parse(gunzipSync(fitted?.body ?? Buffer.alloc(0)).toString()) as typeof big;
    expect(sent.installation).toEqual(big.installation);
    expect(sent.state[0]).toEqual(big.state[0]);
    expect(sent.state[2]).toEqual({ path: "c", bytes: 1, omitted: "budget" });
  });

  it("gives up when nothing is left to leave out", () => {
    const limits = { compressedBytes: 10, rawBytes: 10 };
    expect(fitReport({ message: "m".repeat(20) }, limits)).toBeUndefined();
    expect(fitReport("m".repeat(20), limits)).toBeUndefined();
    expect(fitReport(null, { compressedBytes: 10, rawBytes: 100 })).toBeUndefined();
    expect(fitReport({ state: "nope", installation: [file("i", "x")] }, limits)).toBeUndefined();
    expect(
      fitReport({ message: "m".repeat(20) }, { compressedBytes: 10, rawBytes: 100 }),
    ).toBeUndefined();
  });
});
