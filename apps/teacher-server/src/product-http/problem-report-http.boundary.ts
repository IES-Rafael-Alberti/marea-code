import { PROBLEM_REPORT_PATH } from "@marea/protocol";
import { parseBearerCredential } from "@marea/transport-server";
import type { Hono, MiddlewareHandler } from "hono";

import {
  MAX_CONCURRENT_PROBLEM_REPORT_UPLOADS,
  type ProblemReportReceiver,
  type ReceivedProblemReport,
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

/** A missing, invalid or non-student credential sends the report without an identity. */
function studentOf(
  identity: Pick<ProductIdentityService, "authenticate">,
  request: Request,
): ReceivedProblemReport["student"] {
  const token = parseBearerCredential(request.headers.get("authorization") ?? undefined);
  if (token === undefined) return null;
  try {
    const { userId, classId, role } = identity.authenticate(token).identity;
    return role === "student" ? { userId, classId } : null;
  } catch {
    return null;
  }
}

export function registerProblemReportRoute(options: {
  readonly app: Hono;
  readonly policy: MiddlewareHandler;
  readonly identity: Pick<ProductIdentityService, "authenticate">;
  readonly reports: ProblemReportReceiver;
}): void {
  let uploads = 0;
  options.app.post(PROBLEM_REPORT_PATH, options.policy, async (context) => {
    if (uploads >= MAX_CONCURRENT_PROBLEM_REPORT_UPLOADS)
      return protocolError(503, "server.error", true);
    uploads += 1;
    try {
      const request = context.req.raw;
      const student = studentOf(options.identity, request);
      const parsed = await readProblemReportUpload(request);
      if (!parsed.ok) return protocolError(parsed.status, "request.invalid", false);
      const outcome = options.reports.receive({
        ...parsed.upload,
        student,
        remoteAddress: remoteAddressOf(request),
      });
      return "receipt" in outcome ? jsonResponse(outcome.receipt) : REJECTIONS[outcome.state]();
    } finally {
      uploads -= 1;
    }
  });
}
