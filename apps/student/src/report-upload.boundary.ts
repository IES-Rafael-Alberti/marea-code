import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import {
  CapabilitiesResponseSchema,
  CURRENT_PROTOCOL_VERSION,
  MAX_UNIDENTIFIED_PROBLEM_REPORT_BYTES,
  MAX_UNIDENTIFIED_PROBLEM_REPORT_UPLOAD_BYTES,
  PROBLEM_REPORT_CONTENT_TYPE,
  PROBLEM_REPORT_ID_HEADER,
  PROBLEM_REPORT_PATH,
  PROBLEM_REPORTS_CAPABILITY,
  ProblemReportReceiptSchema,
  ProtocolErrorResponseSchema,
  SessionTokenSchema,
} from "@marea/protocol";

import { describeError } from "./client-log.boundary.js";
import { createBinaryRequest, createRequest, parseBaseUrl } from "./http-request.js";
import { existingStateDirectory } from "./student-state-directory.boundary.js";

const PROBE_TIMEOUT_MS = 5_000;
/** The longest a signed-in student's upload may take on the server, receipt included. */
const UPLOAD_TIMEOUT_MS = 300_000;

export interface ReportUploadLimits {
  /** The gzip-compressed body. */
  readonly compressedBytes: number;
  /** The JSON once decompressed. */
  readonly rawBytes: number;
}

/**
 * What a server accepts from a student without a session (see the teacher server's
 * `UNIDENTIFIED_UPLOAD_LIMITS`). Every upload fits them, with a token or not: an expired token
 * can then never make a report too large, and a saved report is always sent as the same bytes,
 * which the server recognises however the student is signed in.
 */
export const REPORT_UPLOAD_LIMITS: ReportUploadLimits = {
  compressedBytes: MAX_UNIDENTIFIED_PROBLEM_REPORT_UPLOAD_BYTES,
  rawBytes: MAX_UNIDENTIFIED_PROBLEM_REPORT_BYTES,
};
/** Enough of an unexpected answer to recognise it, without filling the report with a web page. */
export const PROBE_BODY_BYTES = 16_384;
/** A receipt is a few short fields. */
export const RECEIPT_BYTES = 4_096;
/** Marea's own words for a server URL it cannot use, never text from outside. */
export const INVALID_SERVER_URL = "invalid server URL";
/** Aims a little below the compressed limit, since leaving text out changes how well it packs. */
const FIT_MARGIN = 0.9;

export interface ReportServerRuntime {
  readonly fetch: (request: Request) => Promise<Response>;
  readonly now: () => Date;
}

export const PRODUCTION_REPORT_SERVER: ReportServerRuntime = {
  fetch: (request) => globalThis.fetch(request),
  now: () => new Date(),
};

/**
 * At most `maxBytes` of a response body, read as it arrives; the rest is never downloaded.
 * `complete` says whether the whole body fitted.
 */
export async function readBounded(
  response: Response,
  maxBytes: number,
): Promise<{ readonly text: string; readonly complete: boolean }> {
  const reader = response.body?.getReader();
  if (reader === undefined) return { text: "", complete: true };
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { text: Buffer.concat(chunks).toString("utf8"), complete: true };
    chunks.push(value.subarray(0, maxBytes - total));
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return { text: Buffer.concat(chunks).toString("utf8"), complete: false };
    }
  }
}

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

// Stryker disable BlockStatement: an empty catch also returns undefined.
/** The server's origin, under the same rules as every other request to it. */
function serverBase(serverUrl: string): URL | undefined {
  try {
    return parseBaseUrl(serverUrl);
  } catch {
    return undefined;
  }
}
// Stryker restore BlockStatement

export async function probeReportServer(
  serverUrl: string,
  clientVersion: string,
  runtime: ReportServerRuntime = PRODUCTION_REPORT_SERVER,
): Promise<ServerProbe> {
  const base = serverBase(serverUrl);
  if (base === undefined)
    return { description: { origin: null, error: INVALID_SERVER_URL }, capabilities: undefined };
  const started = runtime.now().getTime();
  const elapsed = () => runtime.now().getTime() - started;
  try {
    const body = {
      requestId: `request:${randomUUID()}`,
      clientVersion,
      supportedProtocolVersions: [CURRENT_PROTOCOL_VERSION],
    };
    const signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
    const response = await runtime.fetch(createRequest(base, {}, "/v1/capabilities", body, signal));
    const { text, complete } = await readBounded(response, PROBE_BODY_BYTES);
    return {
      description: {
        origin: base.origin,
        status: response.status,
        milliseconds: elapsed(),
        body: text,
        ...(complete ? {} : { truncated: true }),
      },
      capabilities: complete ? announcedCapabilities(response.status, text) : [],
    };
  } catch (error) {
    return {
      description: { origin: base.origin, milliseconds: elapsed(), error: describeError(error) },
      capabilities: undefined,
    };
  }
}

/**
 * The session token saved for this server and project, so the teacher sees whose report it is.
 * A missing or damaged credential sends the report without one.
 */
// Stryker disable BlockStatement: an empty catch also returns undefined.
export async function savedSessionToken(
  stateRoot: string,
  serverUrl: string,
  projectRoot: string,
): Promise<string | undefined> {
  try {
    const directory = existingStateDirectory(stateRoot, serverUrl, projectRoot);
    const content = JSON.parse(await readFile(join(directory, "credential.json"), "utf8")) as {
      readonly token?: unknown;
    };
    return SessionTokenSchema.parse(content.token);
  } catch {
    return undefined;
  }
}
// Stryker restore BlockStatement

type TrimmableFile = Record<string, unknown>;

/** The files whose content can be left out, the least useful (the last collected) first. */
function trimmableFiles(report: unknown): TrimmableFile[] {
  const sections = report as { readonly state?: unknown; readonly installation?: unknown } | null;
  const files = (section: unknown): TrimmableFile[] =>
    Array.isArray(section)
      ? section
          .filter(
            (file): file is TrimmableFile =>
              typeof (file as { readonly text?: unknown } | null)?.text === "string",
          )
          .reverse()
      : [];
  return [...files(sections?.state), ...files(sections?.installation)];
}

/** Leaves out the content of files, least useful first, until about `excess` bytes are gone. */
function leaveOut(files: TrimmableFile[], excess: number): void {
  let removed = 0;
  for (const file of files.splice(0)) {
    if (removed >= excess) {
      files.push(file);
      continue;
    }
    removed += Buffer.byteLength(JSON.stringify(file.text));
    delete file.text;
    delete file.truncated;
    file.omitted = "budget";
  }
}

export interface FittedReport {
  /** The gzip-compressed JSON to send. */
  readonly body: Buffer;
  /** Some file content was left out of the upload; the saved report keeps it. */
  readonly trimmed: boolean;
}

/**
 * The report as the server reads it, within `limits`. When it is too large, the content of the
 * least useful files is left out, round by round, until it fits; undefined when nothing is left
 * to leave out.
 */
export function fitReport(
  report: unknown,
  limits: ReportUploadLimits = REPORT_UPLOAD_LIMITS,
): FittedReport | undefined {
  const copy: unknown = structuredClone(report);
  const files = trimmableFiles(copy);
  // Every round leaves out at least one more file, so the rounds always end.
  for (let trimmed = false; ; trimmed = true) {
    const json = JSON.stringify(copy);
    const raw = Buffer.byteLength(json);
    let excess = raw - limits.rawBytes;
    if (excess <= 0) {
      const body = gzipSync(json);
      if (body.length <= limits.compressedBytes) return { body, trimmed };
      excess = Math.ceil(raw * (1 - (FIT_MARGIN * limits.compressedBytes) / body.length));
    }
    if (files.length === 0) return undefined;
    leaveOut(files, excess);
  }
}

export type UploadOutcome =
  | {
      readonly kind: "sent";
      readonly reportId: string;
      readonly identified: boolean;
      readonly trimmed: boolean;
    }
  | {
      readonly kind:
        | "unreachable"
        | "unsupported"
        | "too-large"
        | "rate-limited"
        | "share-full"
        | "too-slow"
        | "busy"
        | "conflict";
    }
  | { readonly kind: "rejected"; readonly status: number };

export interface UploadRequest {
  readonly serverUrl: string;
  readonly probe: ServerProbe;
  /** The report exactly as saved. */
  readonly report: { readonly reportId: string };
  readonly token: string | undefined;
}

/** Answers the server gives before reading a report, each with its own advice. */
const REFUSALS: Readonly<Record<number, UploadOutcome>> = {
  408: { kind: "too-slow" },
  409: { kind: "conflict" },
  413: { kind: "too-large" },
  503: { kind: "busy" },
};

/**
 * A 429 that is not retryable means this student's recent reports already fill their share:
 * trying again soon cannot help. Any other 429 is a sender limit that passes.
 */
async function rateLimit(response: Response): Promise<UploadOutcome> {
  try {
    const { text } = await readBounded(response, RECEIPT_BYTES);
    const { error } = ProtocolErrorResponseSchema.parse(JSON.parse(text));
    return error.retryable ? { kind: "rate-limited" } : { kind: "share-full" };
  } catch {
    return { kind: "rate-limited" };
  }
}

async function receiptOutcome(
  response: Response,
  reportId: string,
  trimmed: boolean,
): Promise<UploadOutcome> {
  if (response.status === 429) return rateLimit(response);
  const refusal = REFUSALS[response.status];
  if (refusal !== undefined) return refusal;
  let answer;
  try {
    answer = await readBounded(response, RECEIPT_BYTES);
  } catch (error) {
    // The report may have arrived; sending it again is safe, since its id is the same.
    return failedDelivery(error);
  }
  try {
    const receipt = ProblemReportReceiptSchema.parse(JSON.parse(answer.text));
    if (response.ok && answer.complete && receipt.reportId === reportId)
      return { kind: "sent", reportId, identified: receipt.identified, trimmed };
  } catch {
    // An answer that is not this report's receipt is a rejection, whatever its status.
  }
  return { kind: "rejected", status: response.status };
}

/** A connection that failed: too slow when it ran out of time, unreachable otherwise. */
const failedDelivery = (error: unknown): UploadOutcome =>
  error instanceof Error && error.name === "TimeoutError"
    ? { kind: "too-slow" }
    : { kind: "unreachable" };

/**
 * Sends a saved report, once, to a server that announced it accepts them, always fitted to the
 * limits of a student without a session. A token only tells the server whose report it is.
 */
export async function uploadProblemReport(
  request: UploadRequest,
  runtime: ReportServerRuntime = PRODUCTION_REPORT_SERVER,
): Promise<UploadOutcome> {
  const { capabilities } = request.probe;
  const base = serverBase(request.serverUrl);
  if (capabilities === undefined || base === undefined) return { kind: "unreachable" };
  if (!capabilities.includes(PROBLEM_REPORTS_CAPABILITY)) return { kind: "unsupported" };
  const fitted = fitReport(request.report);
  if (fitted === undefined) return { kind: "too-large" };
  const { reportId } = request.report;
  const headers = {
    "content-type": PROBLEM_REPORT_CONTENT_TYPE,
    [PROBLEM_REPORT_ID_HEADER]: reportId,
    ...(request.token === undefined ? {} : { authorization: `Bearer ${request.token}` }),
  };
  const signal = AbortSignal.timeout(UPLOAD_TIMEOUT_MS);
  const outgoing = createBinaryRequest(base, PROBLEM_REPORT_PATH, fitted.body, headers, signal);
  let response: Response;
  try {
    response = await runtime.fetch(outgoing);
  } catch (error) {
    return failedDelivery(error);
  }
  return receiptOutcome(response, reportId, fitted.trimmed);
}
