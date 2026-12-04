import type { OperationRequest, OperationTurn } from "./operation-contracts.js";
import type { TurnFailureInfo, TurnFailureKind } from "@marea/student-tui";
import type {
  QuestionRequest,
  ToolFinishedEvent,
  ToolStartedEvent,
} from "@marea/deepagents-adapter";
import type {
  AppendRunEventsRequest,
  AppendRunEventsResponse,
  ApprovalId,
  CapabilitiesRequest,
  CapabilitiesResponse,
  CanonicalRunEvent,
  ClientSessionId,
  ClassBootstrapOutcome,
  ClassBootstrapRequest,
  ClassBootstrapResponse,
  ClassSelectRequest,
  ExternalAuthBeginRequest,
  ExternalAuthBeginResponse,
  ExternalAuthCompleteRequest,
  ExternalAuthCompleteResponse,
  ExternalAuthProvider,
  ExternalAuthProvidersRequest,
  ExternalAuthProvidersResponse,
  IdentityProviderId,
  CloseRunRequest,
  CloseRunResponse,
  CredentialLoginRequest,
  CredentialLoginResponse,
  EnrollStudentRequest,
  EnrollStudentResponse,
  EventId,
  IdempotencyKey,
  InvitationCode,
  OpenRunRequest,
  OpenRunResponse,
  RequestId,
  RenewRunLeaseRequest,
  RenewRunLeaseResponse,
  RunId,
  RunToken,
  RunSkillRequest,
  RunSkillResponse,
  SessionToken,
  Sha256Digest,
  SnapshotId,
  StudentRunSnapshot,
} from "@marea/protocol";

export interface CredentialStore {
  clear(): Promise<void>;
  load(): Promise<SessionToken | null>;
  save(token: SessionToken): Promise<void>;
}

export interface IdSource {
  readonly approvalEffect: (approvalId: ApprovalId) => string;
  readonly attempt: () => string;
  readonly clientSession: () => ClientSessionId;
  readonly event: () => EventId;
  readonly idempotency: () => IdempotencyKey;
  readonly request: () => RequestId;
}

export interface Clock {
  now(): string;
}

export type AuthenticationInput =
  | {
      readonly kind: "enroll";
      readonly invitationCode: InvitationCode;
      readonly displayName: string;
      readonly login: string;
      readonly password: string;
    }
  | {
      readonly kind: "login";
      readonly login: string;
      readonly password: string;
    }
  | {
      readonly kind: "external";
      readonly providerId: IdentityProviderId;
    };

export type AuthenticationReason = "missing" | "rejected";

/** Sign-in methods the teacher server offers besides its own accounts. */
export interface AuthenticationOptions {
  readonly providers: readonly ExternalAuthProvider[];
}

export interface SelectableClass {
  readonly classId: string;
  readonly displayName: string;
}

/** The authorization response a provider sends back to the student's own machine. */
export interface ExternalAuthorizationCallback {
  readonly code: string;
  readonly state: string;
}

/**
 * Receives a provider's authorization response on a loopback address of this machine.
 * `start` receives the loopback redirect and returns the provider page the student opens.
 */
export interface ExternalAuthorization {
  authorize(
    start: (
      redirectUri: string,
    ) => Promise<string | { readonly authorizationUrl: string; readonly expiresAt: string }>,
  ): Promise<ExternalAuthorizationCallback>;
}

/** Remembers which class this project folder last chose, so a new session need not ask. */
export interface ClassPreferenceStore {
  load(): Promise<string | null>;
  save(classId: string): Promise<void>;
}
export type ApprovalDecision = "approved" | "rejected";
export type ApprovalReply =
  | ApprovalDecision
  | { readonly decision: "rejected"; readonly reason: string }
  /** Approves this action and the remaining actions of the same batch; never questions. */
  | { readonly decision: "approved"; readonly remaining: true };
export type QuestionReply =
  { readonly type: "answers"; readonly values: readonly string[] } | { readonly type: "cancel" };
export interface AgentQuestionTurn extends Omit<AgentMessageTurn, "text"> {
  readonly request: QuestionRequest;
  readonly values: readonly string[];
}

export interface TurnAttemptIdentity {
  readonly attemptId: string;
  readonly messageId: string;
}

export interface ApprovalPrompt extends TurnAttemptIdentity {
  readonly toolName?: string;
  readonly arguments?: Readonly<Record<string, string>>;
  readonly approvalId: ApprovalId;
  readonly content: string;
  readonly path: string;
  readonly summary: string;
  /** Where this action sits in a batch of several approvals from one model message. */
  readonly batch?: ApprovalBatchPosition | undefined;
}

export interface ApprovalBatchPosition {
  /** 1-based position of this action. */
  readonly position: number;
  readonly total: number;
  /** One line per action after this one, in order. */
  readonly remaining: readonly string[];
}

export type StudentViewEvent =
  | (TurnAttemptIdentity & { readonly type: "thinking" | "skills-loading" })
  | (TurnAttemptIdentity & { readonly type: "assistant-text"; readonly text: string })
  | (TurnAttemptIdentity & {
      readonly type: "assistant-text-restarted";
      readonly discardedLength: number;
    })
  | (TurnAttemptIdentity & {
      readonly type: "tool-started";
      readonly callId: string;
      readonly name: string;
      readonly arguments: Readonly<Record<string, string>>;
    })
  | (TurnAttemptIdentity & {
      readonly type: "tool-finished";
      readonly callId: string;
      readonly failed: boolean;
      readonly result: string;
    })
  | (TurnAttemptIdentity & { readonly type: "turn-cancelled" })
  | (TurnAttemptIdentity & { readonly type: "turn-completed" });

/** A session the student left without closing it. */
export interface OpenSession {
  readonly projectDisplayName: string;
  readonly openedAt: string;
}

export type SessionChoice = "continue" | "new";

export interface StudentInterface {
  /** Asks what to do with a session left open; without it Marea goes on with that session. */
  chooseSession?(session: OpenSession): Promise<SessionChoice>;
  /** Keeps terminal ownership for the entire sign-in, including browser and class selection. */
  withAuthentication?<T>(operation: () => Promise<T>): Promise<T>;
  /** Shows the session's token usage; interfaces without a usage line ignore it. */
  showUsage?(usage: SessionUsage): void;
  /** How many approved commands keep running in the background. */
  showPrograms?(running: number): void;
  authenticate(
    reason: AuthenticationReason,
    options: AuthenticationOptions,
  ): Promise<AuthenticationInput>;
  chooseClass(classes: readonly SelectableClass[]): Promise<string>;
  confirmWrite(prompt: ApprovalPrompt): Promise<ApprovalReply>;
  askQuestions?(request: QuestionRequest & TurnAttemptIdentity): Promise<QuestionReply>;
  present(event: StudentViewEvent): void;
}

export type AuthenticationResult<T> =
  { readonly authenticated: true; readonly value: T } | { readonly authenticated: false };

/** A turn cannot start or continue because no active run exists. */
export class NoActiveRunError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NoActiveRunError";
  }
}

export type { TurnFailureInfo, TurnFailureKind };

/**
 * A turn attempt failed after persisting `prefix` of assistant text. The
 * classifier reads the prefix length and the cause; prose is never parsed.
 */
export class TurnAttemptFailed extends Error {
  readonly prefix: string;
  declare readonly cause: Error;

  constructor(prefix: string, cause: Error) {
    super("The student turn attempt failed.");
    this.name = "TurnAttemptFailed";
    this.prefix = prefix;
    this.cause = cause;
  }
}

export interface StudentServer {
  heartbeat?(token: RunToken): Promise<void>;
  readSkill(token: RunToken, request: RunSkillRequest): Promise<RunSkillResponse>;
  appendRunEvents(
    token: RunToken,
    request: AppendRunEventsRequest,
  ): Promise<AppendRunEventsResponse>;
  bootstrap(
    token: SessionToken,
    request: ClassBootstrapRequest,
  ): Promise<AuthenticationResult<ClassBootstrapOutcome>>;
  selectClass(
    token: SessionToken,
    request: ClassSelectRequest,
  ): Promise<AuthenticationResult<ClassBootstrapResponse>>;
  externalProviders?(request: ExternalAuthProvidersRequest): Promise<ExternalAuthProvidersResponse>;
  beginExternal?(request: ExternalAuthBeginRequest): Promise<ExternalAuthBeginResponse>;
  completeExternal?(request: ExternalAuthCompleteRequest): Promise<ExternalAuthCompleteResponse>;
  capabilities(request: CapabilitiesRequest): Promise<CapabilitiesResponse>;
  closeRun(token: RunToken, request: CloseRunRequest): Promise<CloseRunResponse>;
  closeRunAuthenticated(token: SessionToken, request: CloseRunRequest): Promise<CloseRunResponse>;
  enroll(request: EnrollStudentRequest): Promise<EnrollStudentResponse>;
  login(request: CredentialLoginRequest): Promise<CredentialLoginResponse>;
  openRun(token: SessionToken, request: OpenRunRequest): Promise<OpenRunResponse>;
  renewLease(token: SessionToken, request: RenewRunLeaseRequest): Promise<RenewRunLeaseResponse>;
}

export interface WorkspaceWrite {
  readonly digest: Sha256Digest;
  readonly operation: "created" | "updated";
  readonly path: string;
}

export interface GuardedWorkspaceWriter {
  writeApproved(
    effectId: string,
    path: string,
    content: string,
    expectedDigest?: Sha256Digest,
  ): Promise<WorkspaceWrite>;
}

export type AgentEvent =
  | (OperationRequest & { readonly type: "operation-approval-required" })
  | { readonly type: "assistant-text-delta"; readonly text: string }
  /** The last `discardedLength` characters of the turn's text belong to an interrupted answer. */
  | { readonly type: "assistant-text-restarted"; readonly discardedLength: number }
  | { readonly type: "questions-required"; readonly request: QuestionRequest }
  | ToolStartedEvent
  | ToolFinishedEvent
  | {
      readonly type: "write-approval-required";
      readonly approvalId: ApprovalId;
      readonly path: string;
      readonly content: string;
      readonly summary: string;
    }
  | {
      readonly type: "approval-batch-required";
      readonly reviewId: string;
      readonly actions: readonly BatchAction[];
    }
  | { readonly type: "turn-completed" }
  | { readonly type: "turn-cancelled" };

/** One action of a model message that asked for several approvals at once, in call order. */
export type BatchAction =
  | { readonly index: number; readonly kind: "operation"; readonly request: OperationRequest }
  | {
      readonly index: number;
      readonly kind: "write";
      readonly approvalId: ApprovalId;
      readonly path: string;
      readonly content: string;
      readonly summary: string;
    }
  | { readonly index: number; readonly kind: "questions"; readonly request: QuestionRequest };

/** The student's decision on one batch action, with what Marea already did for it. */
export type BatchDecision =
  | {
      readonly kind: "operation";
      readonly decision: ApprovalDecision;
      readonly reason?: string | undefined;
      readonly result: string | null;
    }
  | {
      readonly kind: "write";
      readonly decision: ApprovalDecision;
      readonly reason?: string | undefined;
      readonly effect: WorkspaceWrite | null;
    }
  | { readonly kind: "questions"; readonly values: readonly string[] };

export interface AgentBatchTurn extends Omit<AgentMessageTurn, "text"> {
  readonly reviewId: string;
  readonly actions: readonly BatchAction[];
  readonly decisions: readonly BatchDecision[];
}

export interface AgentMessageTurn {
  /** Exact assistant-text prefix already persisted for this turn. */
  readonly assistantText?: string;
  readonly messageId: string;
  readonly runId: RunId;
  readonly snapshot: StudentRunSnapshot;
  readonly text: string;
}

export interface AgentApprovalTurn {
  readonly reason?: string | undefined;
  readonly approvalId: ApprovalId;
  /** Exact assistant-text prefix already persisted for this turn. */
  readonly assistantText?: string;
  readonly content: string;
  readonly decision: ApprovalDecision;
  readonly effect: WorkspaceWrite | null;
  readonly messageId: string;
  readonly path: string;
  readonly runId: RunId;
  readonly snapshot: StudentRunSnapshot;
  readonly summary: string;
}

export interface AgentRuntime {
  prepare?(turn: Pick<AgentMessageTurn, "runId" | "snapshot">, signal: AbortSignal): Promise<void>;
  resumeOperation?(turn: OperationTurn, signal: AbortSignal): AsyncIterable<AgentEvent>;
  resumeQuestions?(turn: AgentQuestionTurn, signal: AbortSignal): AsyncIterable<AgentEvent>;
  /** Resumes a batch once every action has a decision; present when batches can occur. */
  resumeBatch?(turn: AgentBatchTurn, signal: AbortSignal): AsyncIterable<AgentEvent>;
  streamStartup?(
    turn: Omit<AgentMessageTurn, "text">,
    signal: AbortSignal,
  ): AsyncIterable<AgentEvent>;
  resumeApproval(turn: AgentApprovalTurn, signal: AbortSignal): AsyncIterable<AgentEvent>;
  streamMessage(turn: AgentMessageTurn, signal: AbortSignal): AsyncIterable<AgentEvent>;
  /** Forgets the tutor's memory of a run that is closed; it will never be resumed. */
  forgetRun?(runId: RunId): Promise<void>;
}

export interface StoredEffect {
  readonly effectId: string;
  readonly result: WorkspaceWrite;
}

export interface StoredApproval {
  readonly reason?: string | undefined;
  readonly approvalId: ApprovalId;
  readonly decision: ApprovalDecision;
}

export interface StoredPendingApproval {
  readonly approvalId: ApprovalId;
  readonly content: string;
  readonly effectId: string;
  readonly messageId: string;
  readonly path: string;
  readonly summary: string;
}

export interface StoredEvent {
  readonly key: string;
  readonly value: CanonicalRunEvent;
}

export interface StoredDeliveryEnvelope {
  readonly events: readonly StoredEvent[];
}

export interface StoredTurn {
  readonly lastFailure?: TurnFailureInfo | undefined;
  readonly kind?: "startup" | undefined;
  readonly messageId: string;
  readonly state: "started" | "completed" | "cancelled";
  readonly studentText?: string | undefined;
  readonly text?: string | undefined;
}

export interface PendingStudentTurn {
  readonly failure?: TurnFailureInfo | undefined;
  readonly kind?: "startup";
  readonly assistantText: string;
  readonly messageId: string;
  readonly text: string;
}

export type LegacyValue =
  | boolean
  | null
  | number
  | string
  | readonly LegacyValue[]
  | { readonly [key: string]: LegacyValue };

export type StoredRunPhase = "opening" | "active" | "closing" | "closed";
export type StoredCloseReason = "student-exit" | "cancelled" | "composition-failed" | "fatal-error";
export type StoredOpenIntent = OpenRunRequest["intent"];
export const CURRENT_STUDENT_STATE_VERSION = 2 as const;

export interface StoredRun {
  readonly clientSessionId: ClientSessionId;
  readonly closeReason: StoredCloseReason | null;
  readonly closeRequestId: RequestId | null;
  readonly approvals: readonly StoredApproval[];
  readonly effects: readonly StoredEffect[];
  readonly eventKeys: readonly string[];
  readonly leaseExpiresAt?: string | null;
  readonly leaseIssuedAt?: string | null;
  readonly idempotencyKey: IdempotencyKey;
  readonly legacy?: Readonly<Record<string, LegacyValue>> | undefined;
  readonly nextSequence: number;
  readonly openIntent: StoredOpenIntent;
  readonly outbox: readonly StoredEvent[];
  readonly pendingApprovals?: readonly StoredPendingApproval[];
  readonly pendingDelivery?: StoredDeliveryEnvelope | null;
  readonly phase: StoredRunPhase;
  readonly projectDisplayName: string;
  readonly runId: RunId | null;
  readonly runToken: RunToken | null;
  readonly snapshot: StudentRunSnapshot | null;
  readonly snapshotId: SnapshotId | null;
  readonly turns: readonly StoredTurn[];
  /** Tokens this session has used so far, kept across restarts. */
  readonly usage?: SessionUsage | undefined;
}

/** What `/usage` shows: session totals and the input of the latest model call. */
export interface SessionUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly lastInputTokens: number;
  /** The model's context window, when the teacher's server reports it. */
  readonly contextWindowTokens?: number | undefined;
}

export interface StudentState {
  readonly run: StoredRun | null;
  /** Runs the server confirmed closed whose tutor memory is still to be forgotten. */
  readonly closedRuns?: readonly RunId[] | undefined;
  readonly legacy?: Readonly<Record<string, LegacyValue>> | undefined;
  readonly version: typeof CURRENT_STUDENT_STATE_VERSION;
}

export interface StudentStateStore {
  load(): Promise<StudentState>;
  save(state: StudentState): Promise<void>;
}

export class StoredTurnFailure extends Error {
  constructor(readonly failure: TurnFailureInfo) {
    super("The stored turn requires intervention.");
    this.name = "StoredTurnFailure";
  }
}
