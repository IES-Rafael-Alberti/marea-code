import { PROBLEM_REPORT_PATH } from "@marea/protocol";
import { parseBearerCredential } from "@marea/transport-server";
import type { Hono, MiddlewareHandler } from "hono";

import {
  IDENTIFIED_UPLOAD_LIMITS,
  PROBLEM_REPORT_UPLOAD_SLOTS,
  UNIDENTIFIED_UPLOAD_LIMITS,
  type ProblemReportReceiver,
  type ProblemReportStudent,
} from "../problem-reports/contracts.js";
import { readProblemReportUpload } from "../problem-reports/upload.boundary.js";
import type { ProductIdentityService } from "./contracts.js";
import { remoteAddressOf } from "./remote-address.js";
import { jsonResponse, protocolError } from "./response.js";

const REJECTIONS = {
  conflict: () => protocolError(409, "request.invalid", false),
  "rate-limited": () => protocolError(429, "request.invalid", true),
  full: () => protocolError(503, "server.error", true),
} as const;
const busy = () => protocolError(503, "server.error", true);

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

/**
 * Identified and unidentified uploads have separate slots, so anonymous senders cannot keep a
 * student from reporting. A sender over its rate limit is refused before its body is read.
 */
export function registerProblemReportRoute(options: {
  readonly app: Hono;
  readonly policy: MiddlewareHandler;
  readonly identity: Pick<ProductIdentityService, "authenticate">;
  readonly reports: ProblemReportReceiver;
}): void {
  const uploads = { identified: 0, unidentified: 0 };
  options.app.post(PROBLEM_REPORT_PATH, options.policy, async (context) => {
    const request = context.req.raw;
    const student = studentOf(options.identity, request);
    const remoteAddress = remoteAddressOf(request);
    const kind = student === null ? "unidentified" : "identified";
    if (uploads[kind] >= PROBLEM_REPORT_UPLOAD_SLOTS[kind]) return busy();
    if (!options.reports.admits(student, remoteAddress)) return REJECTIONS["rate-limited"]();
    uploads[kind] += 1;
    try {
      const parsed = await readProblemReportUpload(
        request,
        student === null ? UNIDENTIFIED_UPLOAD_LIMITS : IDENTIFIED_UPLOAD_LIMITS,
      );
      if (!parsed.ok) return protocolError(parsed.status, "request.invalid", parsed.status === 408);
      const outcome = options.reports.receive({ ...parsed.upload, student, remoteAddress });
      return "receipt" in outcome ? jsonResponse(outcome.receipt) : REJECTIONS[outcome.state]();
    } finally {
      uploads[kind] -= 1;
    }
  });
}
