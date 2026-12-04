import type {
  CanonicalRunEvent,
  CloseRunRequest,
  OpenRunRequest,
  StudentRunSnapshot,
  RunStartupState,
} from "@marea/protocol";

import type { AuthenticatedIdentity } from "../identity/contracts.js";
import type { TeachingSnapshotContent } from "../teaching/configuration/configuration-schema.js";
import type { PrivateProviderRoute } from "../model-gateway/route-policy.js";
export type { PrivateProviderRoute } from "../model-gateway/route-policy.js";

export interface AuthorizedRunLease {
  readonly providerRoute: PrivateProviderRoute;
  readonly runId: string;
  readonly studentId: string;
}

export interface AuthorizeRunLeaseInput {
  readonly leaseTokenHash: string;
  readonly now: string;
}

export interface RunSnapshotCapture {
  readonly providerRoute: PrivateProviderRoute;
  readonly snapshot: StudentRunSnapshot;
  readonly teaching?: TeachingSnapshotContent;
}

export interface RunSnapshotSource {
  capture(snapshotId: string, identity: AuthenticatedIdentity): RunSnapshotCapture;
  /** Optional slow work before a capture, outside the opening transaction. */
  prepare?(identity: AuthenticatedIdentity): Promise<void>;
}

/** The computer a student client works at; older clients do not say. */
export interface RunDevice {
  readonly id: string;
  /** The student chose to take the run over from the computer that had it. */
  readonly takesOver: boolean;
}

export interface OpenStoredRunInput {
  readonly activatedEventId: string;
  readonly device?: RunDevice | undefined;
  /** Software version of the student's client; kept per run for the teacher dashboard only. */
  readonly clientVersion?: string | undefined;
  readonly clientSessionId: string;
  readonly expiresAt: string;
  readonly fingerprint: string;
  readonly idempotencyKey: string;
  readonly intent: OpenRunRequest["intent"];
  readonly issuedAt: string;
  readonly leaseId: string;
  readonly leaseTokenHash: string;
  readonly openedAt: string;
  readonly projectDisplayName: string;
  readonly proposedRunId: string;
  readonly requestId: string;
  readonly resumeRunId?: string;
  /** Called once, inside the transaction, only when creating a genuinely new run. */
  readonly captureSnapshot: () => RunSnapshotCapture;
  /** May refuse compatibility before any lease is rotated; the whole open must roll back. */
  readonly acceptSnapshot?: (snapshot: StudentRunSnapshot) => void;
  readonly student: AuthenticatedIdentity;
}

export interface OpenStoredRunResult {
  readonly startupState?: RunStartupState;
  readonly highestDurableSequence: number;
  readonly runId: string;
  readonly snapshot: StudentRunSnapshot;
}

export interface AppendEventsInput {
  readonly events: readonly CanonicalRunEvent[];
  readonly leaseTokenHash: string;
  readonly now: string;
}

export interface CloseStoredRunInput {
  readonly closedAt: string;
  readonly closingEventId: string;
  readonly leaseTokenHash: string;
  readonly reason: CloseRunRequest["reason"];
}

export interface CloseAuthenticatedRunInput {
  /** The class of the authenticated student session; a run of another class is unavailable. */
  readonly classId: string;
  readonly closedAt: string;
  readonly closingEventId: string;
  readonly device?: RunDevice | undefined;
  readonly reason: CloseRunRequest["reason"];
  readonly runId: string;
  readonly studentId: string;
}

export interface RenewStoredLeaseInput {
  /** The class of the authenticated student session; a run of another class is unavailable. */
  readonly classId: string;
  readonly device?: RunDevice | undefined;
  readonly expiresAt: string;
  readonly issuedAt: string;
  readonly leaseId: string;
  readonly leaseTokenHash: string;
  readonly runId: string;
  readonly studentId: string;
}

export interface RenewStoredLeaseResult {
  readonly expiresAt: string;
  readonly issuedAt: string;
  readonly runId: string;
}

export interface CloseStoredRunResult {
  readonly alreadyClosed: boolean;
  readonly runId: string;
}

export interface RunSessionRepository {
  appendEvents(input: AppendEventsInput): number;
  authorizeLease(input: AuthorizeRunLeaseInput): AuthorizedRunLease;
  closeRunAuthenticated(input: CloseAuthenticatedRunInput): CloseStoredRunResult;
  closeRun(input: CloseStoredRunInput): CloseStoredRunResult;
  openRun(input: OpenStoredRunInput): OpenStoredRunResult;
  renewLease(input: RenewStoredLeaseInput): RenewStoredLeaseResult;
}
