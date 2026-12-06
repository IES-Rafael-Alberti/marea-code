import { MAX_PROBLEM_REPORT_REQUEST_BYTES, PROBLEM_REPORT_DASHBOARD_PATH } from "@marea/protocol";
import { isJson, readRequest } from "@marea/transport-server";
import type { Hono, MiddlewareHandler } from "hono";

import type { AuthenticatedIdentity } from "../identity/contracts.js";
import { TeacherDomainError } from "../identity/errors.js";
import {
  ProblemReportDashboardError,
  type DashboardDownload,
  type ProblemReportDashboardService,
} from "../platform/problem-bundle/dashboard-service.boundary.js";
import { jsonResponse, protocolError } from "./response.js";

type Endpoint = Pick<ProblemReportDashboardService, "list" | "report" | "bundle">;

function attachment(download: DashboardDownload, type: string): Response {
  return new Response(download.bytes, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${download.name}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function failure(error: unknown): Response {
  // A bundle already being made (409) is worth retrying once it is ready.
  if (error instanceof ProblemReportDashboardError)
    return error.status === 503
      ? protocolError(503, "server.error", false)
      : protocolError(error.status, "request.invalid", error.status === 409);
  if (error instanceof TeacherDomainError) return protocolError(401, "auth.invalid", false);
  return protocolError(500, "server.error", false);
}

/** Administrator-only problem report routes; every body is a small JSON request. Without the
 * service (a server started without an installation) they answer 503 like the session export. */
export function registerProblemReportDashboardRoutes(options: {
  readonly app: Hono;
  readonly policy: MiddlewareHandler;
  readonly authenticate: (request: Request) => AuthenticatedIdentity;
  readonly service: Endpoint | undefined;
}): void {
  const endpoint = (): Endpoint => {
    if (options.service === undefined) throw new ProblemReportDashboardError(503);
    return options.service;
  };
  const actions = {
    list: (identity: AuthenticatedIdentity, body: Uint8Array) =>
      Promise.resolve(jsonResponse(endpoint().list(identity, body))),
    report: async (identity: AuthenticatedIdentity, body: Uint8Array) =>
      attachment(await endpoint().report(identity, body), "application/json"),
    bundle: async (identity: AuthenticatedIdentity, body: Uint8Array) =>
      attachment(await endpoint().bundle(identity, body), "application/zip"),
  };
  for (const [action, run] of Object.entries(actions))
    options.app.post(
      `${PROBLEM_REPORT_DASHBOARD_PATH}/${action}`,
      options.policy,
      async (context) => {
        try {
          const identity = options.authenticate(context.req.raw);
          if (!isJson(context.req.header("content-type")))
            throw new ProblemReportDashboardError(400);
          const input = await readRequest(context.req.raw, MAX_PROBLEM_REPORT_REQUEST_BYTES);
          if (input instanceof Response) return input;
          return await run(identity, new TextEncoder().encode(input));
        } catch (error) {
          return failure(error);
        }
      },
    );
}
