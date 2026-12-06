import { MAX_PROBLEM_REPORT_BYTES, MAX_PROBLEM_REPORT_UPLOAD_BYTES } from "@marea/protocol";

/**
 * What the teacher server expects of a report upload beyond the shared protocol. The values match
 * `apps/teacher-server/src/problem-reports/contracts.ts`; they move into `@marea/protocol` when
 * both branches meet.
 */

/** Carries the report's id, so sending the same report again never stores it twice. */
export const PROBLEM_REPORT_ID_HEADER = "x-marea-report-id";

export interface ReportUploadLimits {
  /** The gzip-compressed body. */
  readonly compressedBytes: number;
  /** The JSON once decompressed. */
  readonly rawBytes: number;
}

/** A report sent with a session token. */
export const IDENTIFIED_REPORT_LIMITS: ReportUploadLimits = {
  compressedBytes: MAX_PROBLEM_REPORT_UPLOAD_BYTES,
  rawBytes: MAX_PROBLEM_REPORT_BYTES,
};

/** A report sent without a session. */
export const ANONYMOUS_REPORT_LIMITS: ReportUploadLimits = {
  compressedBytes: 4 * 1_048_576,
  rawBytes: 16 * 1_048_576,
};
