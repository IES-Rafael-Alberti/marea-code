import type { ProblemReportEnvelope, ProblemReportReceipt } from "@marea/protocol";

/** Reports older than this are deleted when a report arrives and when the server starts. */
export const PROBLEM_REPORT_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
/** Reports without a valid student session, per remote address and rolling hour. */
export const UNIDENTIFIED_REPORTS_PER_HOUR = 10;
/** Reports of one signed-in student per rolling day. */
export const IDENTIFIED_REPORTS_PER_DAY = 30;
/** Compressed bytes of every stored report together, well below the 256 MiB backup limit. */
export const MAX_STORED_PROBLEM_REPORT_BYTES = 64 * 1_048_576;
/** Uploads read and decompressed at the same time; more wait for the client to retry. */
export const MAX_CONCURRENT_PROBLEM_REPORT_UPLOADS = 2;

/** A report that passed the size and envelope checks, before it is stored. */
export interface ProblemReportUpload {
  readonly envelope: ProblemReportEnvelope;
  readonly clientVersion: string | null;
  readonly clientPlatform: string | null;
  /** The body exactly as the client sent it. */
  readonly compressed: Uint8Array;
  readonly rawBytes: number;
  /** SHA-256 of the decompressed JSON, used to tell a retry from a different report. */
  readonly sha256: string;
}

export interface ReceivedProblemReport extends ProblemReportUpload {
  /** Present only for a valid student session. */
  readonly student: { readonly userId: string; readonly classId: string | null } | null;
  readonly remoteAddress: string | null;
}

export type ProblemReportOutcome =
  | { readonly state: "stored" | "repeated"; readonly receipt: ProblemReportReceipt }
  | { readonly state: "conflict" | "rate-limited" | "full" };

/** Everything indexed about a stored report; the report itself is read separately. */
export interface ProblemReportSummary {
  readonly reportId: string;
  readonly receivedAt: string;
  readonly createdAt: string;
  readonly identified: boolean;
  readonly studentId: string | null;
  readonly studentDisplayName: string | null;
  readonly classId: string | null;
  readonly runId: string | null;
  readonly remoteAddress: string | null;
  readonly message: string | null;
  readonly clientVersion: string | null;
  readonly clientPlatform: string | null;
  readonly compressedBytes: number;
  readonly rawBytes: number;
}

export interface StoredProblemReport extends ProblemReportSummary {
  /** The decompressed report, exactly as the client sent it. */
  readonly json: string;
}

export interface ProblemReportReceiver {
  receive(report: ReceivedProblemReport): ProblemReportOutcome;
}
