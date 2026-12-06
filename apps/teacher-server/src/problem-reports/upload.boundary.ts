import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import {
  MAX_PROBLEM_REPORT_BYTES,
  MAX_PROBLEM_REPORT_UPLOAD_BYTES,
  PROBLEM_REPORT_CONTENT_TYPE,
  ProblemReportEnvelopeSchema,
} from "@marea/protocol";
import * as z from "zod";

import type { ProblemReportUpload } from "./contracts.js";

type Rejection = 400 | 413 | 415;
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

/** Reads at most `maxBytes`, cancelling the stream as soon as it sends more. */
async function readBounded(request: Request, maxBytes: number): Promise<Uint8Array | Rejection> {
  if (Number(request.headers.get("content-length")) > maxBytes) return 413;
  const reader = (request.body ?? new Blob().stream()).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      total += chunk.value.byteLength;
      if (total > maxBytes) {
        void reader.cancel().catch(() => {
          // The answer must not depend on a hostile stream's cancel hook.
        });
        return 413;
      }
      chunks.push(chunk.value);
    }
    // Stryker disable next-line BlockStatement: an undefined body then fails decompression with the same 400.
  } catch {
    return 400;
  }
  return Buffer.concat(chunks, total);
}

/** Decompresses into at most `MAX_PROBLEM_REPORT_BYTES`, failing as soon as it would exceed it. */
async function decompress(compressed: Uint8Array): Promise<Buffer | Rejection> {
  try {
    return await gunzipAsync(compressed, { maxOutputLength: MAX_PROBLEM_REPORT_BYTES });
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

/** Checks a gzip-compressed problem report without ever holding more than the protocol limits. */
export async function readProblemReportUpload(request: Request): Promise<UploadResult> {
  if (!isGzip(request.headers.get("content-type"))) return { ok: false, status: 415 };
  const compressed = await readBounded(request, MAX_PROBLEM_REPORT_UPLOAD_BYTES);
  if (typeof compressed === "number") return { ok: false, status: compressed };
  const raw = await decompress(compressed);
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
