import { PROBLEM_REPORT_ID_HEADER, PROBLEM_REPORT_PATH } from "@marea/protocol";
import { parseBearerCredential } from "@marea/transport-server";
import type { Hono, MiddlewareHandler } from "hono";

import { AdmissionLedger } from "../problem-reports/admission-ledger.js";
import {
  IDENTIFIED_UPLOAD_LIMITS,
  PROBLEM_REPORT_ADMISSION,
  PROBLEM_REPORT_UPLOAD_SLOTS,
  UNIDENTIFIED_UPLOAD_LIMITS,
  type ProblemReportReceiver,
  type ProblemReportStudent,
} from "../problem-reports/contracts.js";
import { type ProblemReportEventSink, ThrottledLog } from "../problem-reports/throttled-log.js";
import { readProblemReportUpload } from "../problem-reports/upload.boundary.js";
import type { ProductIdentityService } from "./contracts.js";
import { remoteAddressOf } from "./remote-address.js";
import { jsonResponse, protocolError } from "./response.js";

const REJECTIONS = {
  conflict: () => protocolError(409, "request.invalid", false),
  "too-large": () => protocolError(413, "request.invalid", false),
  full: () => protocolError(503, "server.error", true),
} as const;
const busy = () => protocolError(503, "server.error", true);
const LOG_INTERVAL_MS = 60_000;

/** Refusals and evictions go to the server's standard error, one JSON line each. */
const writeEvent: ProblemReportEventSink = (record) => {
  process.stderr.write(`${JSON.stringify(record)}\n`);
};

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
  log: ThrottledLog,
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
    log.record({
      component: "problem-reports",
      event: "report-refused",
      reason: outcome.reason,
      identified: student !== null,
    });
  if (outcome.state === "stored")
    for (const { reportId, reason } of outcome.evicted)
      log.record({ component: "problem-reports", event: "report-evicted", reason, reportId });
  return "receipt" in outcome ? jsonResponse(outcome.receipt) : REJECTIONS[outcome.state]();
}

/**
 * Identified and unidentified uploads have separate slots, so anonymous senders cannot keep a
 * student from reporting, and one address holds at most one unidentified slot. Every upload whose
 * body is read counts against its sender, whatever its outcome; a sender over its count is
 * refused before its body is read. So is an unidentified upload while the unidentified share is
 * full, unless it names a report already stored, whose receipt is then returned.
 */
export function registerProblemReportRoute(options: {
  readonly app: Hono;
  readonly policy: MiddlewareHandler;
  readonly identity: Pick<ProductIdentityService, "authenticate">;
  readonly reports: ProblemReportReceiver;
}): void {
  const uploads = { identified: 0, unidentified: 0 };
  const sending = new Set<string | null | symbol>();
  const now = () => Date.now();
  const { senders } = PROBLEM_REPORT_ADMISSION;
  const admissions = {
    identified: new AdmissionLedger<string | null>(
      PROBLEM_REPORT_ADMISSION.identified,
      now,
      senders,
    ),
    unidentified: new AdmissionLedger<string | null>(
      PROBLEM_REPORT_ADMISSION.unidentified,
      now,
      senders,
    ),
  };
  const log = new ThrottledLog(writeEvent, now, LOG_INTERVAL_MS);
  options.app.post(PROBLEM_REPORT_PATH, options.policy, async (context) => {
    const request = context.req.raw;
    const student = studentOf(options.identity, request);
    const remoteAddress = remoteAddressOf(request);
    const kind = student === null ? "unidentified" : "identified";
    // An unidentified sender is known by its address; each student upload is its own sender.
    const sender = student === null ? remoteAddress : Symbol("student");
    if (uploads[kind] >= PROBLEM_REPORT_UPLOAD_SLOTS[kind] || sending.has(sender)) return busy();
    const claimed = request.headers.get(PROBLEM_REPORT_ID_HEADER);
    const retry = claimed !== null && options.reports.has(claimed);
    if (student === null && !retry && !options.reports.hasUnidentifiedRoom()) {
      log.record({
        component: "problem-reports",
        event: "report-refused",
        reason: "unidentified-share",
        identified: false,
      });
      return busy();
    }
    if (!admissions[kind].admit(student?.userId ?? remoteAddress))
      return protocolError(429, "request.invalid", true);
    uploads[kind] += 1;
    sending.add(sender);
    try {
      return await accept(options.reports, log, request, student, remoteAddress, claimed);
    } finally {
      uploads[kind] -= 1;
      sending.delete(sender);
    }
  });
}
