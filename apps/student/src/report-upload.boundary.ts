import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import {
  CapabilitiesResponseSchema,
  CURRENT_PROTOCOL_VERSION,
  MAX_PROBLEM_REPORT_BYTES,
  MAX_PROBLEM_REPORT_UPLOAD_BYTES,
  PROBLEM_REPORT_CONTENT_TYPE,
  PROBLEM_REPORT_PATH,
  PROBLEM_REPORTS_CAPABILITY,
  ProblemReportReceiptSchema,
  SessionTokenSchema,
} from "@marea/protocol";

import { describeError } from "./client-log.boundary.js";
import { locateStateDirectory } from "./student-state-directory.boundary.js";

const PROBE_TIMEOUT_MS = 5_000;
const UPLOAD_TIMEOUT_MS = 60_000;
/** Enough of an unexpected answer to recognise it, without filling the report with a web page. */
export const PROBE_BODY_CHARACTERS = 16_384;

export interface ReportServerRuntime {
  readonly fetch: (input: URL, init: RequestInit) => Promise<Response>;
  readonly now: () => Date;
}

export const PRODUCTION_REPORT_SERVER: ReportServerRuntime = {
  fetch: (input, init) => globalThis.fetch(input, init),
  now: () => new Date(),
};

/** What the server said when asked for its capabilities, for the report and for the upload. */
export interface ServerProbe {
  /** Goes into the report as it is: status, timing and the answer, or the error. */
  readonly description: Readonly<Record<string, unknown>>;
  /** Undefined when the server could not be reached; empty when it answered something else. */
  readonly capabilities: readonly string[] | undefined;
}

function announcedCapabilities(status: number, body: string): readonly string[] {
  if (status !== 200) return [];
  try {
    return CapabilitiesResponseSchema.parse(JSON.parse(body)).capabilities;
  } catch {
    return [];
  }
}

export async function probeReportServer(
  serverUrl: string,
  clientVersion: string,
  runtime: ReportServerRuntime = PRODUCTION_REPORT_SERVER,
): Promise<ServerProbe> {
  const started = runtime.now().getTime();
  const elapsed = () => runtime.now().getTime() - started;
  try {
    const response = await runtime.fetch(new URL("/v1/capabilities", serverUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        requestId: `request:${randomUUID()}`,
        clientVersion,
        supportedProtocolVersions: [CURRENT_PROTOCOL_VERSION],
      }),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const body = (await response.text()).slice(0, PROBE_BODY_CHARACTERS);
    return {
      description: { origin: serverUrl, status: response.status, milliseconds: elapsed(), body },
      capabilities: announcedCapabilities(response.status, body),
    };
  } catch (error) {
    return {
      description: { origin: serverUrl, milliseconds: elapsed(), error: describeError(error) },
      capabilities: undefined,
    };
  }
}

/**
 * The session token saved for this server and project, so the teacher sees whose report it is.
 * A missing or damaged credential sends the report without one.
 */
export async function savedSessionToken(
  stateRoot: string,
  serverUrl: string,
  projectRoot: string,
): Promise<string | undefined> {
  try {
    const directory = locateStateDirectory(stateRoot, serverUrl, projectRoot);
    const content = JSON.parse(await readFile(join(directory, "credential.json"), "utf8")) as {
      readonly token?: unknown;
    };
    return SessionTokenSchema.parse(content.token);
  } catch {
    return undefined;
  }
}

export type UploadOutcome =
  | { readonly kind: "sent"; readonly reportId: string; readonly identified: boolean }
  | { readonly kind: "unreachable" | "unsupported" | "too-large" }
  | { readonly kind: "rejected"; readonly status: number };

export interface UploadRequest {
  readonly serverUrl: string;
  readonly probe: ServerProbe;
  /** The report exactly as saved. */
  readonly report: unknown;
  readonly token: string | undefined;
}

/** The report as the server reads it, or undefined when it is over either size limit. */
export function compressedReport(report: unknown): Buffer | undefined {
  const json = JSON.stringify(report);
  if (Buffer.byteLength(json) > MAX_PROBLEM_REPORT_BYTES) return undefined;
  const body = gzipSync(json);
  return body.length > MAX_PROBLEM_REPORT_UPLOAD_BYTES ? undefined : body;
}

/** Sends a saved report to a server that announced it accepts them. */
export async function uploadProblemReport(
  request: UploadRequest,
  runtime: ReportServerRuntime = PRODUCTION_REPORT_SERVER,
): Promise<UploadOutcome> {
  const { capabilities } = request.probe;
  if (capabilities === undefined) return { kind: "unreachable" };
  if (!capabilities.includes(PROBLEM_REPORTS_CAPABILITY)) return { kind: "unsupported" };
  const body = compressedReport(request.report);
  if (body === undefined) return { kind: "too-large" };
  let response: Response;
  try {
    response = await runtime.fetch(new URL(PROBLEM_REPORT_PATH, request.serverUrl), {
      method: "POST",
      headers: {
        "content-type": PROBLEM_REPORT_CONTENT_TYPE,
        ...(request.token === undefined ? {} : { authorization: `Bearer ${request.token}` }),
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS),
    });
  } catch {
    return { kind: "unreachable" };
  }
  try {
    const receipt = ProblemReportReceiptSchema.parse(await response.json());
    if (response.ok)
      return { kind: "sent", reportId: receipt.reportId, identified: receipt.identified };
  } catch {
    // An answer that is not a receipt is a rejection, whatever its status.
  }
  return { kind: "rejected", status: response.status };
}
