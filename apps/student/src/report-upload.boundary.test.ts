import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

import { CURRENT_PROTOCOL_VERSION } from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ANONYMOUS_REPORT_LIMITS,
  IDENTIFIED_REPORT_LIMITS,
  PROBLEM_REPORT_ID_HEADER,
} from "./report-server-contract.js";
import {
  fitReport,
  PROBE_BODY_BYTES,
  probeReportServer,
  PRODUCTION_REPORT_SERVER,
  readBounded,
  RECEIPT_BYTES,
  savedSessionToken,
  uploadProblemReport,
  type ReportServerRuntime,
  type ServerProbe,
} from "./report-upload.boundary.js";
import { canonicalStateDirectory } from "./student-state-directory.boundary.js";

const SERVER = "https://teacher.example";
const REPORT_ID = "report:00000000-0000-4000-8000-000000000001";
const TOKEN = "t".repeat(32);
const MIB = 1_048_576;

function clock(...times: number[]) {
  const pending = [...times];
  return () => new Date(pending.shift() ?? 0);
}

const capabilities = (list: readonly string[]) =>
  JSON.stringify({
    requestId: "request:00000000-0000-4000-8000-000000000002",
    serverVersion: "1.0.0",
    supportedProtocolVersions: [CURRENT_PROTOCOL_VERSION],
    capabilities: list,
  });

const runtimeWith = (fetch: ReturnType<typeof vi.fn>, now = clock()): ReportServerRuntime => ({
  fetch: fetch as never,
  now,
});

const sentRequest = (fetch: ReturnType<typeof vi.fn>) => fetch.mock.calls[0]?.[0] as Request;

/** A body sent in chunks, which says whether it was cancelled and how many chunks were pulled. */
function streamed(chunks: readonly string[]) {
  const state = { pulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[state.pulled];
      state.pulled += 1;
      if (chunk === undefined) controller.close();
      else controller.enqueue(new TextEncoder().encode(chunk));
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { response: new Response(body), state };
}

/** Real servers on this computer, for what only a real network does: redirects. */
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function listen(handler: Parameters<typeof createServer>[1]): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
}

/** A server that sends every request to another origin, and that other origin's hit count. */
async function redirecting(): Promise<{ readonly url: string; readonly hits: () => number }> {
  let hits = 0;
  const target = await listen((_request, response) => {
    hits += 1;
    response.end(capabilities(["marea.reports"]));
  });
  const url = await listen((request, response) => {
    response.writeHead(307, { location: `${target}${String(request.url)}` });
    response.end();
  });
  return { url, hits: () => hits };
}

describe("readBounded", () => {
  it("reads a whole body that fits", async () => {
    expect(await readBounded(new Response("abc"), 3)).toEqual({ text: "abc", complete: true });
    expect(await readBounded(new Response(null, { status: 204 }), 3)).toEqual({
      text: "",
      complete: true,
    });
  });

  it("stops at the limit and cancels the rest", async () => {
    const { response, state } = streamed(["ab", "cd", "ef", "gh"]);
    expect(await readBounded(response, 3)).toEqual({ text: "abc", complete: false });
    expect(state).toEqual({ pulled: 2, cancelled: true });
  });
});

describe("probeReportServer", () => {
  it("asks for capabilities like every other request, and keeps the answer", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(capabilities(["marea.reports"])));
    const probe = await probeReportServer(`${SERVER}/`, "1.2.3", runtimeWith(fetch, clock(1, 251)));
    expect(probe).toEqual({
      description: {
        origin: SERVER,
        status: 200,
        milliseconds: 250,
        body: capabilities(["marea.reports"]),
      },
      capabilities: ["marea.reports"],
    });
    const request = sentRequest(fetch);
    expect(request.url).toBe(`${SERVER}/v1/capabilities`);
    expect(request.method).toBe("POST");
    expect(request.redirect).toBe("error");
    expect(request.headers.get("content-type")).toBe("application/json");
    const { requestId, ...body } = (await request.json()) as { readonly requestId: string };
    expect(requestId).toMatch(/^request:[0-9a-f-]{36}$/u);
    expect(body).toEqual({
      clientVersion: "1.2.3",
      supportedProtocolVersions: [CURRENT_PROTOCOL_VERSION],
    });
  });

  it.each([
    ["credentials", "https://student:secret@teacher.example"],
    ["another scheme", "ftp://teacher.example"],
    ["no URL", "teacher"],
  ])("never contacts a server URL with %s", async (_name, url) => {
    const fetch = vi.fn();
    const probe = await probeReportServer(url, "1.2.3", runtimeWith(fetch));
    expect(probe).toEqual({
      description: { origin: null, error: "invalid server URL" },
      capabilities: undefined,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("announces nothing for an error status or an answer that is not capabilities", async () => {
    const refused = vi
      .fn()
      .mockResolvedValue(new Response(capabilities(["marea.reports"]), { status: 201 }));
    expect((await probeReportServer(SERVER, "1.2.3", runtimeWith(refused))).capabilities).toEqual(
      [],
    );
    const page = vi.fn().mockResolvedValue(new Response("<html>"));
    expect((await probeReportServer(SERVER, "1.2.3", runtimeWith(page))).capabilities).toEqual([]);
  });

  it("reads only the beginning of a long answer and trusts none of it", async () => {
    const padded = `${capabilities(["marea.reports"])}${" ".repeat(PROBE_BODY_BYTES)}`;
    const fetch = vi.fn().mockResolvedValue(new Response(padded));
    const probe = await probeReportServer(SERVER, "1.2.3", runtimeWith(fetch));
    expect(probe.description.body).toBe(padded.slice(0, PROBE_BODY_BYTES));
    expect(probe.description.truncated).toBe(true);
    expect(probe.capabilities).toEqual([]);
    const exact = vi.fn().mockResolvedValue(new Response("x".repeat(PROBE_BODY_BYTES)));
    const whole = await probeReportServer(SERVER, "1.2.3", runtimeWith(exact));
    expect(whole.description).not.toHaveProperty("truncated");
  });

  it("describes a server that cannot be reached", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const probe = await probeReportServer(SERVER, "1.2.3", runtimeWith(fetch, clock(10, 40)));
    const { error, ...description } = probe.description;
    expect(description).toEqual({ origin: SERVER, milliseconds: 30 });
    expect(error).toMatchObject({ name: "TypeError", message: "fetch failed" });
    expect(probe.capabilities).toBeUndefined();
  });

  it("never follows a redirect to another origin", async () => {
    const { url, hits } = await redirecting();
    const probe = await probeReportServer(url, "1.2.3", PRODUCTION_REPORT_SERVER);
    expect(probe.capabilities).toBeUndefined();
    expect(probe.description.origin).toBe(url);
    expect(hits()).toBe(0);
  });

  it("uses the real network and clock by default", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    try {
      const probe = await probeReportServer(SERVER, "1.2.3");
      expect(probe.capabilities).toBeUndefined();
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(PRODUCTION_REPORT_SERVER.now()).toBeInstanceOf(Date);
    } finally {
      fetch.mockRestore();
    }
  });
});

describe("savedSessionToken", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function stateWith(credential: string | undefined) {
    const root = mkdtempSync(join(tmpdir(), "marea-report-token-"));
    roots.push(root);
    const project = join(root, "project");
    mkdirSync(project);
    const stateRoot = join(root, "state");
    if (credential !== undefined) {
      const directory = canonicalStateDirectory(stateRoot, SERVER, project);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, "credential.json"), credential);
    }
    return { stateRoot, project };
  }

  it("reads the token saved for this server and project", async () => {
    const { stateRoot, project } = stateWith(JSON.stringify({ token: TOKEN }));
    expect(await savedSessionToken(stateRoot, SERVER, project)).toBe(TOKEN);
    expect(await savedSessionToken(stateRoot, "https://other.example", project)).toBeUndefined();
  });

  it.each([
    ["no credential", undefined],
    ["a damaged file", "{"],
    ["an invalid token", JSON.stringify({ token: "short" })],
    ["no token", JSON.stringify({})],
  ])("has none with %s", async (_name, credential) => {
    const { stateRoot, project } = stateWith(credential);
    expect(await savedSessionToken(stateRoot, SERVER, project)).toBeUndefined();
  });
});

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
    expect(fitReport({ state: "nope", installation: [file("i", "x")] }, limits)).toBeUndefined();
    expect(
      fitReport({ message: "m".repeat(20) }, { compressedBytes: 10, rawBytes: 100 }),
    ).toBeUndefined();
  });
});

describe("uploadProblemReport", () => {
  const announced: ServerProbe = { description: {}, capabilities: ["marea.reports"] };
  const report = { reportId: REPORT_ID, message: "hola" };
  const receipt = (identified: boolean, reportId = REPORT_ID) =>
    JSON.stringify({ reportId, receivedAt: "2026-12-06T10:00:00.000Z", identified });
  const upload = (
    fetch: ReturnType<typeof vi.fn>,
    overrides: Partial<Parameters<typeof uploadProblemReport>[0]> = {},
  ) =>
    uploadProblemReport(
      { serverUrl: SERVER, probe: announced, report, token: undefined, ...overrides },
      runtimeWith(fetch),
    );

  it("posts the compressed report once, with its id and the saved token", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(receipt(true)));
    expect(await upload(fetch, { token: TOKEN })).toEqual({
      kind: "sent",
      reportId: REPORT_ID,
      identified: true,
      trimmed: false,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const request = sentRequest(fetch);
    expect(request.url).toBe(`${SERVER}/v1/reports`);
    expect(request.method).toBe("POST");
    expect(request.redirect).toBe("error");
    expect(request.headers.get("content-type")).toBe("application/gzip");
    expect(request.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(request.headers.get(PROBLEM_REPORT_ID_HEADER)).toBe(REPORT_ID);
    expect(PROBLEM_REPORT_ID_HEADER).toBe("x-marea-report-id");
    expect(gunzipSync(Buffer.from(await request.arrayBuffer())).toString()).toBe(
      JSON.stringify(report),
    );
  });

  it("sends without a token and reports an unidentified receipt", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(receipt(false)));
    expect(await upload(fetch)).toEqual({
      kind: "sent",
      reportId: REPORT_ID,
      identified: false,
      trimmed: false,
    });
    expect(sentRequest(fetch).headers.has("authorization")).toBe(false);
  });

  it("fits a report without a session to the server's smaller anonymous limits", async () => {
    expect(ANONYMOUS_REPORT_LIMITS).toEqual({ compressedBytes: 4 * MIB, rawBytes: 16 * MIB });
    expect(IDENTIFIED_REPORT_LIMITS).toEqual({ compressedBytes: 16 * MIB, rawBytes: 32 * MIB });
    const large = { ...report, state: [{ path: "log", bytes: 1, text: "a".repeat(17 * MIB) }] };
    const identified = vi.fn().mockResolvedValue(new Response(receipt(true)));
    expect(await upload(identified, { report: large, token: TOKEN })).toMatchObject({
      trimmed: false,
    });
    const anonymous = vi.fn().mockResolvedValue(new Response(receipt(false)));
    expect(await upload(anonymous, { report: large })).toMatchObject({ trimmed: true });
  });

  it("does not post to a server that was unreachable, is invalid or does not accept reports", async () => {
    const fetch = vi.fn();
    const unreachable = { description: {}, capabilities: undefined };
    expect(await upload(fetch, { probe: unreachable })).toEqual({ kind: "unreachable" });
    expect(await upload(fetch, { serverUrl: "https://a:b@teacher.example" })).toEqual({
      kind: "unreachable",
    });
    const other = { description: {}, capabilities: ["marea.other"] };
    expect(await upload(fetch, { probe: other })).toEqual({ kind: "unsupported" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not post a report that cannot be made small enough", async () => {
    const fetch = vi.fn();
    const huge = { ...report, message: "a".repeat(17 * MIB) };
    expect(await upload(fetch, { report: huge })).toEqual({ kind: "too-large" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("is unreachable when the upload cannot be delivered", async () => {
    expect(await upload(vi.fn().mockRejectedValue(new Error("reset")))).toEqual({
      kind: "unreachable",
    });
  });

  it.each([
    [408, "too-slow"],
    [409, "conflict"],
    [413, "too-large"],
    [429, "rate-limited"],
    [503, "busy"],
  ])("explains status %i as %s", async (status, kind) => {
    const fetch = vi.fn().mockResolvedValue(new Response(receipt(true), { status }));
    expect(await upload(fetch)).toEqual({ kind });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another error status with a receipt", () => new Response(receipt(true), { status: 500 })],
    ["a success that is not a receipt", () => new Response("{}", { status: 200 })],
    [
      "the receipt of another report",
      () => new Response(receipt(true, REPORT_ID.replace("1", "2"))),
    ],
    [
      "a receipt with more after it",
      () => new Response(`${receipt(true)}${" ".repeat(RECEIPT_BYTES)}`),
    ],
  ])("is rejected with %s", async (_name, answer) => {
    const response = answer();
    expect(await upload(vi.fn().mockResolvedValue(response))).toEqual({
      kind: "rejected",
      status: response.status,
    });
  });

  it("never follows a redirect to another origin", async () => {
    const { url, hits } = await redirecting();
    expect(
      await uploadProblemReport(
        { serverUrl: url, probe: announced, report, token: undefined },
        PRODUCTION_REPORT_SERVER,
      ),
    ).toEqual({ kind: "unreachable" });
    expect(hits()).toBe(0);
  });

  it("uses the real network by default", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    try {
      expect(
        await uploadProblemReport({
          serverUrl: SERVER,
          probe: announced,
          report,
          token: undefined,
        }),
      ).toEqual({ kind: "unreachable" });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      fetch.mockRestore();
    }
  });
});
