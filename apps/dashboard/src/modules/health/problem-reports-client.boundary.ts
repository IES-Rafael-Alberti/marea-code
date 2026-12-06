import {
  MAX_PROBLEM_REPORT_LIST_BYTES,
  PROBLEM_REPORT_DASHBOARD_PATH,
  ProblemBundleRequestSchema,
  ProblemReportDownloadRequestSchema,
  ProblemReportListRequestSchema,
  ProblemReportListResponseSchema,
  type ProblemReportListResponse,
} from "@marea/protocol";
import { readBoundedJson } from "../../bounded-json.boundary.js";
import { dashboardPost } from "../../dashboard-post.js";
import type { DashboardFetch } from "../active-runs/active-runs-client.boundary.js";
import { UsageHealthRequestError } from "../usage-health-client.boundary.js";

export interface ProblemReportsPort {
  /** Without a day, the server's own today. */
  list(day: string | undefined, signal: AbortSignal): Promise<ProblemReportListResponse>;
  /** One report exactly as the student's client sent it. */
  report(reportId: string, signal: AbortSignal): Promise<Blob>;
  /** The day's bundle for Marea's developers. */
  bundle(day: string, message: string, signal: AbortSignal): Promise<Blob>;
}

/** Cookie-authenticated administrator requests; refusals carry only their HTTP status. */
export function createProblemReportsClient(fetchRequest: DashboardFetch): ProblemReportsPort {
  const post = async (action: string, body: object, signal: AbortSignal) => {
    const response = await fetchRequest(
      `${PROBLEM_REPORT_DASHBOARD_PATH}/${action}`,
      dashboardPost(body, signal),
    );
    if (!response.ok) throw new UsageHealthRequestError(response.status);
    return response;
  };
  const file = async (response: Response, type: string) => {
    if (response.headers.get("content-type") !== type) throw new Error("Invalid download.");
    return response.blob();
  };
  return {
    async list(day, signal) {
      const request = ProblemReportListRequestSchema.parse({ day });
      const response = await post("list", request, signal);
      if (response.body === null) throw new Error("Missing problem reports.");
      const result = ProblemReportListResponseSchema.parse(
        await readBoundedJson(response.body, MAX_PROBLEM_REPORT_LIST_BYTES),
      );
      if (day !== undefined && result.day !== day) throw new Error("Problem reports mismatch.");
      return result;
    },
    async report(reportId, signal) {
      const body = ProblemReportDownloadRequestSchema.parse({ reportId });
      return file(await post("report", body, signal), "application/json");
    },
    async bundle(day, message, signal) {
      const body = ProblemBundleRequestSchema.parse({
        day,
        ...(message.trim() === "" ? {} : { message }),
      });
      return file(await post("bundle", body, signal), "application/zip");
    },
  };
}

/** Hands a downloaded file to the browser under `name`. */
export function saveDownload(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
