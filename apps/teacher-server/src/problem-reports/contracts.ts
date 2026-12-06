import {
  MAX_PROBLEM_REPORT_BYTES,
  MAX_PROBLEM_REPORT_UPLOAD_BYTES,
  MAX_UNIDENTIFIED_PROBLEM_REPORT_BYTES,
  MAX_UNIDENTIFIED_PROBLEM_REPORT_UPLOAD_BYTES,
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
  compressedBytes: MAX_UNIDENTIFIED_PROBLEM_REPORT_UPLOAD_BYTES,
  rawBytes: MAX_UNIDENTIFIED_PROBLEM_REPORT_BYTES,
  stallMs: 15_000,
  // 4 MiB in a minute needs about 0.55 Mbit/s.
  totalMs: 60_000,
};

/**
 * Uploads read at the same time; unidentified ones never take a student's slot, and each remote
 * address has at most one unidentified upload in flight.
 */
export const PROBLEM_REPORT_UPLOAD_SLOTS = { identified: 2, unidentified: 3 } as const;

/**
 * Uploads each sender may start, counted in memory whatever their outcome: per remote address
 * without a session, per student with one. Generous enough for legitimate retries; a restart
 * forgets them. At most `senders` senders of each kind are tracked at once.
 */
export const PROBLEM_REPORT_ADMISSION = {
  unidentified: { attempts: 30, windowMs: 3_600_000 },
  identified: { attempts: 60, windowMs: 86_400_000 },
  senders: 10_000,
} as const;

/**
 * What stored reports may occupy. A report counts its compressed body, its message and a fixed
 * allowance for the other columns. Unidentified reports have their own smaller share, and an
 * identified report evicts the oldest unidentified ones when it needs their room.
 */
export interface ProblemReportStorageLimits {
  readonly retentionMs: number;
  readonly storedBytes: number;
  readonly storedReports: number;
  readonly unidentifiedBytes: number;
  readonly unidentifiedReports: number;
  /**
   * What one student's reports may occupy. A new report first evicts that student's oldest
   * reports, but never those received since the start of the previous server-local day, which
   * the daily bundle may still need.
   */
  readonly studentBytes: number;
  readonly studentReports: number;
  /** Database pages in use, so a backup stays below its 256 MiB limit. */
  readonly databaseBytes: number;
}

export const PROBLEM_REPORT_STORAGE_LIMITS: ProblemReportStorageLimits = {
  retentionMs: 30 * 24 * 60 * 60 * 1_000,
  storedBytes: 64 * MIB,
  storedReports: 1_000,
  unidentifiedBytes: 16 * MIB,
  unidentifiedReports: 200,
  // One largest upload with its message and row allowance fits; 16 MiB alone would not.
  studentBytes: 20 * MIB,
  studentReports: 40,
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

/** A report deleted to make room, and the limit that needed it. */
export interface ProblemReportEviction {
  readonly reportId: string;
  readonly reason: ProblemReportFullReason;
}

export type ProblemReportOutcome =
  | {
      readonly state: "stored";
      readonly receipt: ProblemReportReceipt;
      readonly evicted: readonly ProblemReportEviction[];
    }
  | { readonly state: "repeated"; readonly receipt: ProblemReportReceipt }
  | { readonly state: "conflict" | "too-large" }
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
  /** Whether a report with this id is stored, so a retry of it is answered even when full. */
  has(reportId: string): boolean;
  /**
   * False when an unidentified report of `bytes` (body, message and row allowance) could not be
   * stored even after deleting what it may delete, so its body need not be read.
   */
  hasUnidentifiedRoom(bytes: number): boolean;
  receive(report: ReceivedProblemReport): ProblemReportOutcome;
}
