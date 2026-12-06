import * as z from "zod";

import { ProblemReportIdSchema } from "./problem-reports.js";
import { UtcTimestampSchema } from "./runs.js";

/**
 * Dashboard routes for the server administrators: the problem reports received on a server-local
 * day, one of them as sent, and the day's bundle for Marea's developers (`.../bundle`, a ZIP).
 */
export const PROBLEM_REPORT_DASHBOARD_PATH = "/api/v1/dashboard/problem-reports";

/** A `YYYY-MM-DD` day in the server's time zone. */
export const ServerDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);

/** Without a day, the server's own today: the browser's calendar may be in another zone. */
export const ProblemReportListRequestSchema = z
  .object({ day: ServerDaySchema.optional() })
  .strict();

/** Characters (code points) of a student's message shown in the list; the report has it whole. */
export const MAX_PROBLEM_REPORT_PREVIEW = 280;

/** The start of `message` that the list shows, cut between characters, and whether it was cut. */
export function problemReportPreview(message: string | null): {
  readonly message: string | null;
  readonly messageTruncated: boolean;
} {
  if (message === null) return { message, messageTruncated: false };
  // One unit more than the longest preview holds always has more characters than it, if any.
  const characters = Array.from(message.slice(0, MAX_PROBLEM_REPORT_PREVIEW * 2 + 1));
  return characters.length > MAX_PROBLEM_REPORT_PREVIEW
    ? {
        message: characters.slice(0, MAX_PROBLEM_REPORT_PREVIEW).join(""),
        messageTruncated: true,
      }
    : { message, messageTruncated: false };
}

const NAME_LENGTH = 512;
const CLIENT_TEXT_LENGTH = 128;

export const ProblemReportListItemSchema = z
  .object({
    reportId: ProblemReportIdSchema,
    receivedAt: UtcTimestampSchema,
    identified: z.boolean(),
    studentName: z.string().max(NAME_LENGTH).nullable(),
    /** A preview: see `problemReportPreview`. */
    message: z
      .string()
      .max(MAX_PROBLEM_REPORT_PREVIEW * 2)
      .refine((value) => Array.from(value).length <= MAX_PROBLEM_REPORT_PREVIEW)
      .nullable(),
    messageTruncated: z.boolean(),
    clientVersion: z.string().max(CLIENT_TEXT_LENGTH).nullable(),
    clientPlatform: z.string().max(CLIENT_TEXT_LENGTH).nullable(),
    rawBytes: z.number().int().nonnegative(),
  })
  .strict()
  .readonly();

const MAX_LISTED_REPORTS = 1_000;
const ZONE_LENGTH = 128;
/** The most bytes JSON needs for one UTF-16 unit: a control character or a lone surrogate, `\u0000`. */
const ESCAPED_UNIT_BYTES = 6;
/** Room for every field name, punctuation, identifier, timestamp, flag and number. */
const FIXED_BYTES = 1_024;

/**
 * The longest list response: a thousand reports whose texts are all as long as allowed and made
 * of characters JSON escapes, plus the day's own fields.
 */
export const MAX_PROBLEM_REPORT_LIST_BYTES =
  MAX_LISTED_REPORTS *
    (FIXED_BYTES +
      ESCAPED_UNIT_BYTES *
        (NAME_LENGTH + MAX_PROBLEM_REPORT_PREVIEW * 2 + CLIENT_TEXT_LENGTH * 2)) +
  FIXED_BYTES +
  ESCAPED_UNIT_BYTES * ZONE_LENGTH;

/** The day as the server bounds it: its zone and UTC interval, end excluded. */
export const ProblemReportListResponseSchema = z
  .object({
    day: ServerDaySchema,
    zone: z.string().min(1).max(ZONE_LENGTH),
    from: UtcTimestampSchema,
    to: UtcTimestampSchema,
    reports: z.array(ProblemReportListItemSchema).max(MAX_LISTED_REPORTS).readonly(),
  })
  .strict()
  .readonly();

export const ProblemReportDownloadRequestSchema = z
  .object({ reportId: ProblemReportIdSchema })
  .strict();

export const MAX_PROBLEM_BUNDLE_MESSAGE = 16_384;

/** The administrator's own message travels with the bundle, as the command line's does. */
export const ProblemBundleRequestSchema = z
  .object({ day: ServerDaySchema, message: z.string().max(MAX_PROBLEM_BUNDLE_MESSAGE).optional() })
  .strict();

/**
 * The largest request body of these routes: a bundle request whose message is all characters
 * JSON escapes as `\u0000` (six bytes each), with room for the rest of the object.
 */
export const MAX_PROBLEM_REPORT_REQUEST_BYTES = MAX_PROBLEM_BUNDLE_MESSAGE * 6 + 1_024;

export type ProblemReportListItem = z.infer<typeof ProblemReportListItemSchema>;
export type ProblemReportListResponse = z.infer<typeof ProblemReportListResponseSchema>;
