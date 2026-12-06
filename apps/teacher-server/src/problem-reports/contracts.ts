import {
  MAX_PROBLEM_REPORT_BYTES,
  MAX_PROBLEM_REPORT_UPLOAD_BYTES,
  type ProblemReportEnvelope,
  type ProblemReportReceipt,
} from "@marea/protocol";

const MIB = 1_048_576;

/**
 * How much one upload may hold once read and decompressed, and how long it may take: a body that
 * sends nothing for `stallMs`, or is still arriving after `totalMs`, is abandoned.
 */
export interface ProblemReportUploadLimits {
  readonly compressedBytes: number;
  readonly rawBytes: number;
  readonly stallMs: number;
  readonly totalMs: number;
}

/** A signed-in student may send everything the protocol allows, over a slow link. */
export const IDENTIFIED_UPLOAD_LIMITS: ProblemReportUploadLimits = {
  compressedBytes: MAX_PROBLEM_REPORT_UPLOAD_BYTES,
  rawBytes: MAX_PROBLEM_REPORT_BYTES,
  stallMs: 15_000,
  totalMs: 300_000,
};

/** Anyone can send without a session, so those uploads cost less memory, CPU and time. */
export const UNIDENTIFIED_UPLOAD_LIMITS: ProblemReportUploadLimits = {
  compressedBytes: 4 * MIB,
  rawBytes: 16 * MIB,
  stallMs: 15_000,
  totalMs: 120_000,
};

/**
 * Uploads read at the same time; unidentified ones never take a student's slot, and each remote
 * address has at most one unidentified upload in flight.
 */
export const PROBLEM_REPORT_UPLOAD_SLOTS = { identified: 2, unidentified: 3 } as const;

/**
 * What stored reports may occupy. A report counts its compressed body, its message and a fixed
 * allowance for the other columns. Unidentified reports have their own smaller share, and an
 * identified report evicts the oldest unidentified ones when it needs their room.
 */
export interface ProblemReportStorageLimits {
  readonly retentionMs: number;
  /** Unidentified reports, stored or failed, per remote address and rolling hour. */
  readonly unidentifiedPerHour: number;
  /** Reports of one signed-in student per rolling day. */
  readonly identifiedPerDay: number;
  readonly storedBytes: number;
  readonly storedReports: number;
  readonly unidentifiedBytes: number;
  readonly unidentifiedReports: number;
  /** What one student's reports may occupy; a new report first evicts that student's oldest. */
  readonly studentBytes: number;
  /** Database pages in use, so a backup stays below its 256 MiB limit. */
  readonly databaseBytes: number;
}

export const PROBLEM_REPORT_STORAGE_LIMITS: ProblemReportStorageLimits = {
  retentionMs: 30 * 24 * 60 * 60 * 1_000,
  unidentifiedPerHour: 20,
  identifiedPerDay: 30,
  storedBytes: 64 * MIB,
  storedReports: 1_000,
  unidentifiedBytes: 16 * MIB,
  unidentifiedReports: 200,
  // One largest upload with its message and row allowance fits; 16 MiB alone would not.
  studentBytes: 20 * MIB,
  databaseBytes: 192 * MIB,
};

/** The allowance for the columns besides the body and the message. */
export const PROBLEM_REPORT_ROW_BYTES = 1_024;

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

/** Present only for a valid student session. */
export type ProblemReportStudent = {
  readonly userId: string;
  readonly classId: string | null;
} | null;

export interface ReceivedProblemReport extends ProblemReportUpload {
  readonly student: ProblemReportStudent;
  readonly remoteAddress: string | null;
}

/** Which limit refused a report that the store had no room for. */
export type ProblemReportFullReason =
  "unidentified-share" | "student-share" | "stored" | "database";

export type ProblemReportOutcome =
  | { readonly state: "stored" | "repeated"; readonly receipt: ProblemReportReceipt }
  | { readonly state: "conflict" | "rate-limited" | "too-large" }
  | { readonly state: "full"; readonly reason: ProblemReportFullReason };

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
  /** Whether a report with this id is stored, so a retry of it is answered whatever the rate. */
  has(reportId: string): boolean;
  /**
   * False when the sender is already over its rate limit, so its body need not be read.
   * `failedUploads` are the sender's recent uploads that were never stored.
   */
  admits(
    student: ProblemReportStudent,
    remoteAddress: string | null,
    failedUploads: number,
  ): boolean;
  receive(report: ReceivedProblemReport): ProblemReportOutcome;
}
