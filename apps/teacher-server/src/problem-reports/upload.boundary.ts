import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import { PROBLEM_REPORT_CONTENT_TYPE, ProblemReportEnvelopeSchema } from "@marea/protocol";
import * as z from "zod";

import type { ProblemReportUpload, ProblemReportUploadLimits } from "./contracts.js";

type Rejection = 400 | 408 | 413 | 415;
export type UploadResult =
  | { readonly ok: true; readonly upload: ProblemReportUpload }
  | { readonly ok: false; readonly status: Rejection };

const gunzipAsync = promisify(gunzip);
const ClientText = z.string().max(128).nullable().catch(null);
const ClientSchema = z.object({
  client: z
    .object({ version: ClientText, platform: ClientText })
    .catch({ version: null, platform: null }),
});

function isGzip(contentType: string | null): boolean {
  // Stryker disable next-line OptionalChaining: splitting a string always yields a first element.
  return contentType?.split(";")[0]?.trim().toLowerCase() === PROBLEM_REPORT_CONTENT_TYPE;
}

/** A declared length must be plain digits; the body must then have exactly that length. */
export function declaredLength(request: Request): number | null {
  const header = request.headers.get("content-length");
  if (header === null) return null;
  return /^\d+$/u.test(header) ? Number(header) : Number.NaN;
}

/**
 * Reads at most `limits.compressedBytes`, cancelling the stream as soon as it sends more, stops
 * sending for `limits.stallMs` or is still sending after `limits.totalMs`, so a slow or endless
 * body cannot hold an upload slot.
 */
async function readBounded(
  request: Request,
  limits: ProblemReportUploadLimits,
): Promise<Uint8Array | Rejection> {
  const declared = declaredLength(request);
  if ((declared ?? 0) > limits.compressedBytes) return 413;
  const reader = (request.body ?? new Blob().stream()).getReader();
  const stop = () => {
    void reader.cancel().catch(() => {
      // The answer must not depend on a hostile stream's cancel hook.
    });
  };
  const timeout = new AbortController();
  const expire = () => {
    timeout.abort();
    stop();
  };
  const overall = setTimeout(expire, limits.totalMs);
  let stall = setTimeout(expire, limits.stallMs);
  const chunks: Uint8Array[] = [];
  let total = 0;
  let broken = false;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      clearTimeout(stall);
      stall = setTimeout(expire, limits.stallMs);
      total += chunk.value.byteLength;
      if (total > limits.compressedBytes) {
        stop();
        return 413;
      }
      chunks.push(chunk.value);
    }
  } catch {
    // A stream may fail its pending read when cancelled at the deadline, or when the client leaves.
    broken = true;
  } finally {
    clearTimeout(overall);
    clearTimeout(stall);
  }
  if (timeout.signal.aborted) return 408;
  if (broken) return 400;
  if (declared !== null && declared !== total) return 400;
  return Buffer.concat(chunks, total);
}

/** Decompresses into at most `rawBytes`, failing as soon as it would exceed it. */
async function decompress(compressed: Uint8Array, rawBytes: number): Promise<Buffer | Rejection> {
  try {
    return await gunzipAsync(compressed, { maxOutputLength: rawBytes });
  } catch (error) {
    return (error as { readonly code?: unknown }).code === "ERR_BUFFER_TOO_LARGE" ? 413 : 400;
  }
}

function parseJson(bytes: Buffer): unknown {
  // Stryker disable BlockStatement: emptying this catch still returns undefined, which no envelope accepts.
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return undefined;
  }
  // Stryker restore BlockStatement
}

/** Checks a gzip-compressed problem report without ever holding more than `limits`. */
export async function readProblemReportUpload(
  request: Request,
  limits: ProblemReportUploadLimits,
): Promise<UploadResult> {
  if (!isGzip(request.headers.get("content-type"))) return { ok: false, status: 415 };
  const compressed = await readBounded(request, limits);
  if (typeof compressed === "number") return { ok: false, status: compressed };
  const raw = await decompress(compressed, limits.rawBytes);
  if (typeof raw === "number") return { ok: false, status: raw };
  const value = parseJson(raw);
  const envelope = ProblemReportEnvelopeSchema.safeParse(value);
  if (!envelope.success) return { ok: false, status: 400 };
  const { client } = ClientSchema.parse(value);
  return {
    ok: true,
    upload: {
      envelope: envelope.data,
      clientVersion: client.version,
      clientPlatform: client.platform,
      compressed,
      rawBytes: raw.byteLength,
      sha256: createHash("sha256").update(raw).digest("hex"),
    },
  };
}
