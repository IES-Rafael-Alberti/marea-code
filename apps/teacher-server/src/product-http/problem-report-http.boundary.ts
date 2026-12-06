import { PROBLEM_REPORT_ID_HEADER, PROBLEM_REPORT_PATH } from "@marea/protocol";
import { parseBearerCredential } from "@marea/transport-server";
import type { Hono, MiddlewareHandler } from "hono";

import {
  IDENTIFIED_UPLOAD_LIMITS,
  PROBLEM_REPORT_UPLOAD_SLOTS,
  UNIDENTIFIED_UPLOAD_LIMITS,
  type ProblemReportFullReason,
  type ProblemReportReceiver,
  type ProblemReportStudent,
} from "../problem-reports/contracts.js";
import { FailedUploads } from "../problem-reports/failed-uploads.js";
import { readProblemReportUpload } from "../problem-reports/upload.boundary.js";
import type { ProductIdentityService } from "./contracts.js";
import { remoteAddressOf } from "./remote-address.js";
import { jsonResponse, protocolError } from "./response.js";

const REJECTIONS = {
  conflict: () => protocolError(409, "request.invalid", false),
  "rate-limited": () => protocolError(429, "request.invalid", true),
  "too-large": () => protocolError(413, "request.invalid", false),
  full: () => protocolError(503, "server.error", true),
} as const;
const busy = () => protocolError(503, "server.error", true);
const HOUR_MS = 3_600_000;
/** Answers to an unidentified upload that count against its address like a stored report. */
const FAILED = new Set([400, 408, 409, 413, 415]);

/** One operator-private line per report refused for lack of room; it carries no report content. */
interface ProblemReportRefusalRecord {
  readonly component: "problem-reports";
  readonly event: "report-refused";
  readonly reason: ProblemReportFullReason;
  readonly identified: boolean;
}

function logRefusal(record: ProblemReportRefusalRecord): void {
  process.stderr.write(`${JSON.stringify(record)}\n`);
}

/** A missing, invalid or non-student credential sends the report without an identity. */
function studentOf(
  identity: Pick<ProductIdentityService, "authenticate">,
  request: Request,
): ProblemReportStudent {
  const token = parseBearerCredential(request.headers.get("authorization") ?? undefined);
  if (token === undefined) return null;
  try {
    const { userId, classId, role } = identity.authenticate(token).identity;
    return role === "student" ? { userId, classId } : null;
  } catch {
    return null;
  }
}

async function accept(
  reports: ProblemReportReceiver,
  request: Request,
  student: ProblemReportStudent,
  remoteAddress: string | null,
  claimed: string | null,
): Promise<Response> {
  const parsed = await readProblemReportUpload(
    request,
    student === null ? UNIDENTIFIED_UPLOAD_LIMITS : IDENTIFIED_UPLOAD_LIMITS,
  );
  if (!parsed.ok) return protocolError(parsed.status, "request.invalid", parsed.status === 408);
  if (claimed !== null && claimed !== parsed.upload.envelope.reportId)
    return protocolError(400, "request.invalid", false);
  const outcome = reports.receive({ ...parsed.upload, student, remoteAddress });
  if (outcome.state === "full")
    logRefusal({
      component: "problem-reports",
      event: "report-refused",
      reason: outcome.reason,
      identified: student !== null,
    });
  return "receipt" in outcome ? jsonResponse(outcome.receipt) : REJECTIONS[outcome.state]();
}

/**
 * Identified and unidentified uploads have separate slots, so anonymous senders cannot keep a
 * student from reporting, and one address holds at most one unidentified slot. A sender over its
 * rate limit is refused before its body is read, unless it names a report already stored: that
 * retry is answered with the original receipt.
 */
export function registerProblemReportRoute(options: {
  readonly app: Hono;
  readonly policy: MiddlewareHandler;
  readonly identity: Pick<ProductIdentityService, "authenticate">;
  readonly reports: ProblemReportReceiver;
}): void {
  const uploads = { identified: 0, unidentified: 0 };
  const sending = new Set<string | null | symbol>();
  const failures = new FailedUploads(HOUR_MS, () => Date.now());
  options.app.post(PROBLEM_REPORT_PATH, options.policy, async (context) => {
    const request = context.req.raw;
    const student = studentOf(options.identity, request);
    const remoteAddress = remoteAddressOf(request);
    const kind = student === null ? "unidentified" : "identified";
    // An unidentified sender is known by its address; each student upload is its own sender.
    const sender = student === null ? remoteAddress : Symbol("student");
    if (uploads[kind] >= PROBLEM_REPORT_UPLOAD_SLOTS[kind] || sending.has(sender)) return busy();
    const claimed = request.headers.get(PROBLEM_REPORT_ID_HEADER);
    const failed = student === null ? failures.count(remoteAddress) : 0;
    const retry = claimed !== null && options.reports.has(claimed);
    if (!retry && !options.reports.admits(student, remoteAddress, failed))
      return REJECTIONS["rate-limited"]();
    uploads[kind] += 1;
    sending.add(sender);
    try {
      const response = await accept(options.reports, request, student, remoteAddress, claimed);
      if (student === null && FAILED.has(response.status)) failures.record(remoteAddress);
      return response;
    } finally {
      uploads[kind] -= 1;
      sending.delete(sender);
    }
  });
}
