import { PROBLEM_REPORT_ID_HEADER, PROBLEM_REPORT_PATH } from "@marea/protocol";
import { parseBearerCredential } from "@marea/transport-server";
import type { Hono, MiddlewareHandler } from "hono";

import { AdmissionLedger } from "../problem-reports/admission-ledger.js";
import {
  IDENTIFIED_UPLOAD_LIMITS,
  PROBLEM_REPORT_ADMISSION,
  PROBLEM_REPORT_ROW_BYTES,
  PROBLEM_REPORT_UPLOAD_SLOTS,
  UNIDENTIFIED_UPLOAD_LIMITS,
  type ProblemReportReceiver,
  type ProblemReportStudent,
  type ProblemReportUploadLimits,
} from "../problem-reports/contracts.js";
import { type ProblemReportEventSink, ThrottledLog } from "../problem-reports/throttled-log.js";
import { declaredLength, readProblemReportUpload } from "../problem-reports/upload.boundary.js";
import type { ProductIdentityService } from "./contracts.js";
import { remoteAddressOf } from "./remote-address.js";
import { jsonResponse, protocolError } from "./response.js";

const REJECTIONS = {
  conflict: () => protocolError(409, "request.invalid", false),
  "too-large": () => protocolError(413, "request.invalid", false),
} as const;
const busy = () => protocolError(503, "server.error", true);
const LOG_INTERVAL_MS = 60_000;

/** Refusals and deletions go to the server's standard error, one JSON line each. */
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
  limits: ProblemReportUploadLimits,
  student: ProblemReportStudent,
  remoteAddress: string | null,
  claimed: string | null,
): Promise<Response> {
  const parsed = await readProblemReportUpload(request, limits);
  if (!parsed.ok) return protocolError(parsed.status, "request.invalid", parsed.status === 408);
  if (claimed !== null && claimed !== parsed.upload.envelope.reportId)
    return protocolError(400, "request.invalid", false);
  const outcome = reports.receive({ ...parsed.upload, student, remoteAddress });
  if (outcome.state === "full") {
    log.record({
      component: "problem-reports",
      event: "report-refused",
      reason: outcome.reason,
      identified: student !== null,
    });
    // A student whose recent reports fill the share gains nothing by retrying soon.
    return outcome.reason === "student-share"
      ? protocolError(429, "request.invalid", false)
      : protocolError(503, "server.error", true);
  }
  // Admission bounds the uploads, and so these lines; they are never throttled.
  if (outcome.state === "stored" && outcome.evicted.length > 0)
    writeEvent({
      component: "problem-reports",
      event: "report-evicted",
      reportIds: outcome.evicted.map(({ reportId }) => reportId),
      reasons: [...new Set(outcome.evicted.map(({ reason }) => reason))],
    });
  return "receipt" in outcome ? jsonResponse(outcome.receipt) : REJECTIONS[outcome.state]();
}

/**
 * Identified and unidentified uploads have separate slots, so anonymous senders cannot keep a
 * student from reporting; one address, or one student, holds at most one slot. Every upload
 * the server starts to consider counts against its sender, whatever its outcome; a sender over
 * its count is refused before anything is looked up. A declared length over the upload limit is
 * refused next, and an unidentified upload that could not fit after that, unless it names a
 * report already stored, whose receipt is then returned. None of these bodies is read.
 */
export function registerProblemReportRoute(options: {
  readonly app: Hono;
  readonly policy: MiddlewareHandler;
  readonly identity: Pick<ProductIdentityService, "authenticate">;
  readonly reports: ProblemReportReceiver;
}): void {
  const uploads = { identified: 0, unidentified: 0 };
  const sending = new Set<string>();
  const now = () => Date.now();
  const { senders } = PROBLEM_REPORT_ADMISSION;
  const admissions = {
    identified: new AdmissionLedger<string>(PROBLEM_REPORT_ADMISSION.identified, now, senders),
    unidentified: new AdmissionLedger<string>(PROBLEM_REPORT_ADMISSION.unidentified, now, senders),
  };
  const log = new ThrottledLog(writeEvent, now, LOG_INTERVAL_MS);
  options.app.post(PROBLEM_REPORT_PATH, options.policy, async (context) => {
    const request = context.req.raw;
    const student = studentOf(options.identity, request);
    const remoteAddress = remoteAddressOf(request);
    const kind = student === null ? "unidentified" : "identified";
    const sender =
      student === null ? `address:${String(remoteAddress)}` : `student:${student.userId}`;
    if (uploads[kind] >= PROBLEM_REPORT_UPLOAD_SLOTS[kind] || sending.has(sender)) return busy();
    const refused = (reason: string) => {
      log.record({
        component: "problem-reports",
        event: "report-refused",
        reason,
        identified: student !== null,
      });
    };
    const refusal = admissions[kind].refusal(sender);
    if (refusal !== null) {
      refused(refusal);
      return protocolError(429, "request.invalid", true);
    }
    // Charged now, so refusals below cannot be repeated for free.
    admissions[kind].record(sender);
    const limits = student === null ? UNIDENTIFIED_UPLOAD_LIMITS : IDENTIFIED_UPLOAD_LIMITS;
    const declared = declaredLength(request);
    if (declared !== null && declared > limits.compressedBytes)
      return protocolError(413, "request.invalid", false);
    const claimed = request.headers.get(PROBLEM_REPORT_ID_HEADER);
    const retry = claimed !== null && options.reports.has(claimed);
    // An invalid length is answered with 400 once the upload is read.
    const bytes = PROBLEM_REPORT_ROW_BYTES + (Number.isNaN(declared) ? 0 : (declared ?? 0));
    if (student === null && !retry && !options.reports.hasUnidentifiedRoom(bytes)) {
      refused("unidentified-share");
      return busy();
    }
    uploads[kind] += 1;
    sending.add(sender);
    try {
      return await accept(options.reports, log, request, limits, student, remoteAddress, claimed);
    } finally {
      uploads[kind] -= 1;
      sending.delete(sender);
    }
  });
}
