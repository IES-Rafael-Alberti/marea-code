import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

import {
  CURRENT_PROTOCOL_VERSION,
  MAX_PROBLEM_REPORT_BYTES,
  MAX_PROBLEM_REPORT_UPLOAD_BYTES,
} from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import { canonicalStateDirectory } from "./student-state-directory.boundary.js";
import {
  compressedReport,
  PROBE_BODY_CHARACTERS,
  probeReportServer,
  PRODUCTION_REPORT_SERVER,
  savedSessionToken,
  uploadProblemReport,
  type ReportServerRuntime,
  type ServerProbe,
} from "./report-upload.boundary.js";

const SERVER = "https://teacher.example";
const REPORT_ID = "report:00000000-0000-4000-8000-000000000001";
const TOKEN = "t".repeat(32);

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

describe("probeReportServer", () => {
  it("asks for capabilities and keeps the answer for the report", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(capabilities(["marea.reports"])));
    const probe = await probeReportServer(SERVER, "1.2.3", { fetch, now: clock(1_000, 1_250) });
    expect(probe).toEqual({
      description: {
        origin: SERVER,
        status: 200,
        milliseconds: 250,
        body: capabilities(["marea.reports"]),
      },
      capabilities: ["marea.reports"],
    });
    const [url, init] = fetch.mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe(`${SERVER}/v1/capabilities`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "content-type": "application/json" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const { requestId, ...body } = JSON.parse(init.body as string) as {
      readonly requestId: string;
    };
    expect(requestId).toMatch(/^request:[0-9a-f-]{36}$/u);
    expect(body).toEqual({
      clientVersion: "1.2.3",
      supportedProtocolVersions: [CURRENT_PROTOCOL_VERSION],
    });
  });

  it("announces nothing for an error status or an answer that is not capabilities", async () => {
    const refused = vi
      .fn()
      .mockResolvedValue(new Response(capabilities(["marea.reports"]), { status: 201 }));
    expect(
      (await probeReportServer(SERVER, "1.2.3", { fetch: refused, now: clock() })).capabilities,
    ).toEqual([]);
    const page = vi.fn().mockResolvedValue(new Response("<html>"));
    expect(
      (await probeReportServer(SERVER, "1.2.3", { fetch: page, now: clock() })).capabilities,
    ).toEqual([]);
  });

  it("keeps only the beginning of a long answer", async () => {
    const long = "x".repeat(PROBE_BODY_CHARACTERS + 1);
    const fetch = vi.fn().mockResolvedValue(new Response(long, { status: 500 }));
    const probe = await probeReportServer(SERVER, "1.2.3", { fetch, now: clock() });
    expect(probe.description.body).toBe("x".repeat(PROBE_BODY_CHARACTERS));
    expect(probe.description.status).toBe(500);
  });

  it("describes a server that cannot be reached", async () => {
    const fetch = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const probe = await probeReportServer(SERVER, "1.2.3", { fetch, now: clock(10, 40) });
    const { error, ...description } = probe.description;
    expect(description).toEqual({ origin: SERVER, milliseconds: 30 });
    expect(error).toMatchObject({ name: "TypeError", message: "fetch failed" });
    expect(probe.capabilities).toBeUndefined();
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

describe("compressedReport", () => {
  it("gzips the JSON report", () => {
    const body = compressedReport({ a: 1 }) ?? Buffer.alloc(0);
    expect(gunzipSync(body).toString("utf8")).toBe('{"a":1}');
  });

  it("refuses a report larger than a server reads once decompressed", () => {
    // `"…"` adds two characters to the text.
    expect(compressedReport("a".repeat(MAX_PROBLEM_REPORT_BYTES - 2))).toBeInstanceOf(Buffer);
    expect(compressedReport("a".repeat(MAX_PROBLEM_REPORT_BYTES - 1))).toBeUndefined();
  });
});

describe("uploadProblemReport", () => {
  const announced: ServerProbe = { description: {}, capabilities: ["marea.reports"] };
  const receipt = (identified: boolean) =>
    JSON.stringify({ reportId: REPORT_ID, receivedAt: "2026-12-06T10:00:00.000Z", identified });
  const runtime = (fetch: ReturnType<typeof vi.fn>): ReportServerRuntime => ({
    fetch: fetch as never,
    now: clock(),
  });

  it("posts the compressed report with the saved token", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(receipt(true)));
    const report = { reportId: REPORT_ID, message: "hola" };
    expect(
      await uploadProblemReport(
        { serverUrl: SERVER, probe: announced, report, token: TOKEN },
        runtime(fetch),
      ),
    ).toEqual({ kind: "sent", reportId: REPORT_ID, identified: true });
    const [url, init] = fetch.mock.calls[0] as [URL, RequestInit];
    expect(url.href).toBe(`${SERVER}/v1/reports`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      "content-type": "application/gzip",
      authorization: `Bearer ${TOKEN}`,
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(gunzipSync(init.body as Uint8Array).toString("utf8")).toBe(JSON.stringify(report));
  });

  it("sends without a token and reports an unidentified receipt", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(receipt(false)));
    expect(
      await uploadProblemReport(
        { serverUrl: SERVER, probe: announced, report: {}, token: undefined },
        runtime(fetch),
      ),
    ).toEqual({ kind: "sent", reportId: REPORT_ID, identified: false });
    expect((fetch.mock.calls[0] as [URL, RequestInit])[1].headers).toEqual({
      "content-type": "application/gzip",
    });
  });

  it("does not post to a server that was unreachable or does not accept reports", async () => {
    const fetch = vi.fn();
    const request = { serverUrl: SERVER, report: {}, token: undefined };
    expect(
      await uploadProblemReport(
        { ...request, probe: { description: {}, capabilities: undefined } },
        runtime(fetch),
      ),
    ).toEqual({ kind: "unreachable" });
    expect(
      await uploadProblemReport(
        { ...request, probe: { description: {}, capabilities: ["marea.other"] } },
        runtime(fetch),
      ),
    ).toEqual({ kind: "unsupported" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not post a report over the upload limit", async () => {
    const fetch = vi.fn();
    expect(
      await uploadProblemReport(
        {
          serverUrl: SERVER,
          probe: announced,
          report: "a".repeat(MAX_PROBLEM_REPORT_BYTES),
          token: undefined,
        },
        runtime(fetch),
      ),
    ).toEqual({ kind: "too-large" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a compressed body over the upload limit", async () => {
    vi.resetModules();
    vi.doMock("node:zlib", () => ({
      gzipSync: () => Buffer.alloc(MAX_PROBLEM_REPORT_UPLOAD_BYTES + 1),
    }));
    try {
      const fresh = await import("./report-upload.boundary.js");
      expect(fresh.compressedReport({})).toBeUndefined();
      vi.doMock("node:zlib", () => ({
        gzipSync: () => Buffer.alloc(MAX_PROBLEM_REPORT_UPLOAD_BYTES),
      }));
      vi.resetModules();
      const exact = await import("./report-upload.boundary.js");
      expect(exact.compressedReport({})).toHaveLength(MAX_PROBLEM_REPORT_UPLOAD_BYTES);
    } finally {
      vi.doUnmock("node:zlib");
      vi.resetModules();
    }
  });

  it("is unreachable when the upload cannot be delivered", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("reset"));
    expect(
      await uploadProblemReport(
        { serverUrl: SERVER, probe: announced, report: {}, token: undefined },
        runtime(fetch),
      ),
    ).toEqual({ kind: "unreachable" });
  });

  it.each([
    ["an error status with a receipt", () => new Response(receipt(true), { status: 429 })],
    ["an error status without a receipt", () => new Response("busy", { status: 503 })],
    ["a success that is not a receipt", () => new Response("{}", { status: 200 })],
  ])("is rejected with %s", async (_name, answer) => {
    const response = answer();
    const fetch = vi.fn().mockResolvedValue(response);
    expect(
      await uploadProblemReport(
        { serverUrl: SERVER, probe: announced, report: {}, token: undefined },
        runtime(fetch),
      ),
    ).toEqual({ kind: "rejected", status: response.status });
  });

  it("uses the real network by default", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    try {
      expect(
        await uploadProblemReport({
          serverUrl: SERVER,
          probe: announced,
          report: {},
          token: undefined,
        }),
      ).toEqual({ kind: "unreachable" });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      fetch.mockRestore();
    }
  });
});
