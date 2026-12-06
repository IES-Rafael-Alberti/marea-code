import * as z from "zod";

import { UtcTimestampSchema } from "./runs.js";

/** Servers announcing it accept problem reports at `PROBLEM_REPORT_PATH`. */
export const PROBLEM_REPORTS_CAPABILITY = "marea.reports";
export const PROBLEM_REPORT_PATH = "/v1/reports";
/**
 * Optional request header naming the body's `reportId`. A server that already stores that report
 * answers a retry with the original receipt even when the sender is over its rate limit.
 */
export const PROBLEM_REPORT_ID_HEADER = "x-marea-report-id";
export const PROBLEM_REPORT_FORMAT = "marea-problem-report";
/** The request body is the report as gzip-compressed JSON, with this content type. */
export const PROBLEM_REPORT_CONTENT_TYPE = "application/gzip";
/** The largest compressed body a server reads. */
export const MAX_PROBLEM_REPORT_UPLOAD_BYTES = 16 * 1_048_576;
/** The largest report once decompressed; the client keeps its file content well below it. */
export const MAX_PROBLEM_REPORT_BYTES = 32 * 1_048_576;
/**
 * The same limits for a sender without a valid session. Clients fit every upload to them, so an
 * expired token never makes a report too large and a resend is always the same body.
 */
export const MAX_UNIDENTIFIED_PROBLEM_REPORT_UPLOAD_BYTES = 4 * 1_048_576;
export const MAX_UNIDENTIFIED_PROBLEM_REPORT_BYTES = 16 * 1_048_576;

export const ProblemReportIdSchema = z
  .string()
  .regex(/^report:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u)
  .brand<"ProblemReportId">();

/**
 * The fields a server checks and indexes. Everything else in a report (client description, server
 * probe, environment, installation and state files) is kept exactly as the client sent it.
 */
export const ProblemReportEnvelopeSchema = z
  .object({
    format: z.literal(PROBLEM_REPORT_FORMAT),
    formatVersion: z.literal(1),
    reportId: ProblemReportIdSchema,
    createdAt: UtcTimestampSchema,
    message: z.string().max(16_384).nullable(),
  })
  .loose()
  .readonly();

/** `identified` says whether the server could attach the report to a signed-in student. */
export const ProblemReportReceiptSchema = z
  .object({
    reportId: ProblemReportIdSchema,
    receivedAt: UtcTimestampSchema,
    identified: z.boolean(),
  })
  .strict()
  .readonly();

export type ProblemReportId = z.infer<typeof ProblemReportIdSchema>;
export type ProblemReportEnvelope = z.infer<typeof ProblemReportEnvelopeSchema>;
export type ProblemReportReceipt = z.infer<typeof ProblemReportReceiptSchema>;
