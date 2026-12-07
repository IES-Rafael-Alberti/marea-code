import {
  ProblemBundleRequestSchema,
  ProblemReportDownloadRequestSchema,
  ProblemReportListRequestSchema,
  ProblemReportListResponseSchema,
  problemReportPreview,
  type ProblemReportListResponse,
} from "@marea/protocol";
import type * as z from "zod";

import type { AuthenticatedIdentity } from "../../identity/contracts.js";
import type { ServerSettingsStore } from "../../server-settings/contracts.js";
import type { SqliteProblemReportStore } from "../persistence/sqlite-problem-report-store.js";
import { bundleDay, type BundleDay } from "./day.js";

/** Carries only an HTTP status; nothing about the failure reaches the browser. */
export class ProblemReportDashboardError extends Error {
  public constructor(readonly status: 400 | 403 | 404 | 409 | 503) {
    super("Problem report request failed.");
  }
}

export interface ProblemReportDashboardDependencies {
  /** The bundle opens the installation's database file only to read it, as the command does. */
  readonly installationRoot: string;
  readonly settings: Pick<ServerSettingsStore, "read">;
  /** Absent below schema 19: the list is then empty. */
  readonly reports: Pick<SqliteProblemReportStore, "listReceived" | "read"> | undefined;
  readonly now: () => Date;
}

export interface DashboardDownload {
  readonly name: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

function decode<T>(schema: z.ZodType<T>, input: Uint8Array): T {
  try {
    return schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(input)));
  } catch {
    throw new ProblemReportDashboardError(400);
  }
}

/**
 * The server administrators' view of problem reports. A bundle covers every class of the server,
 * so a teacher who does not administer it is refused like any other server-wide setting.
 */
export class ProblemReportDashboardService {
  private building = false;

  public constructor(private readonly dependencies: ProblemReportDashboardDependencies) {}

  public list(identity: AuthenticatedIdentity, input: Uint8Array): ProblemReportListResponse {
    this.authorize(identity);
    const day = this.day(decode(ProblemReportListRequestSchema, input).day);
    const reports = this.dependencies.reports?.listReceived(day.from, day.to) ?? [];
    return ProblemReportListResponseSchema.parse({
      ...day,
      reports: reports.map((report) => ({
        reportId: report.reportId,
        receivedAt: report.receivedAt,
        identified: report.identified,
        studentName: report.studentDisplayName,
        ...problemReportPreview(report.message),
        clientVersion: report.clientVersion,
        clientPlatform: report.clientPlatform,
        rawBytes: report.rawBytes,
      })),
    });
  }

  /** One report exactly as the student's client sent it. */
  public async report(
    identity: AuthenticatedIdentity,
    input: Uint8Array,
  ): Promise<DashboardDownload> {
    this.authorize(identity);
    const { reportId } = decode(ProblemReportDownloadRequestSchema, input);
    const stored = await this.dependencies.reports?.read(reportId);
    if (stored === undefined) throw new ProblemReportDashboardError(404);
    return {
      name: `${reportId.replace(":", "-")}.json`,
      bytes: new TextEncoder().encode(stored.json),
    };
  }

  /** The same bundle as `marea-teacher report`; one at a time, as it can be large. */
  public async bundle(
    identity: AuthenticatedIdentity,
    input: Uint8Array,
  ): Promise<DashboardDownload> {
    this.authorize(identity);
    const request = decode(ProblemBundleRequestSchema, input);
    const day = this.day(request.day);
    if (this.building) throw new ProblemReportDashboardError(409);
    this.building = true;
    try {
      const message = request.message?.trim() ?? "";
      // Loaded on use: it opens database files, which the HTTP composition never needs.
      const { buildProblemBundle } = await import("./collect.boundary.js");
      return await buildProblemBundle({
        installation: this.dependencies.installationRoot,
        day,
        message: message === "" ? null : message,
        now: this.dependencies.now(),
      });
    } finally {
      this.building = false;
    }
  }

  private day(value: string | undefined): BundleDay {
    const day = bundleDay(value, this.dependencies.now());
    if (day === undefined) throw new ProblemReportDashboardError(400);
    return day;
  }

  private authorize(identity: AuthenticatedIdentity): void {
    if (
      identity.role !== "teacher" ||
      this.dependencies.settings.read()?.administrators.includes(identity.userId) !== true
    )
      throw new ProblemReportDashboardError(403);
  }
}
