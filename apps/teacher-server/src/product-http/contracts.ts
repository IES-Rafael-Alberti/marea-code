import type { UnhandledErrorSink } from "./unhandled-error-log.boundary.js";
import type { ServerSettingsEndpoint } from "../server-settings/contracts.js";
import type { EducationalInsightsService } from "../educational-insights/service.js";
import type { ReviewedEvidenceService } from "../reviewed-evidence/service.js";
import type { UsageHealthService } from "../usage-health/service.js";
import type { DashboardProfileEndpoint } from "../dashboard-profiles/contracts.js";
import type { InferenceProvider } from "@marea/plugin-api";
import type {
  ActiveRunDashboardQuery,
  ActiveRunDashboardResponse,
  AppendRunEventsRequest,
  AppendRunEventsResponse,
  ClassBootstrapOutcome,
  ClassBootstrapRequest,
  CloseRunRequest,
  CloseRunResponse,
  CredentialLoginRequest,
  CredentialLoginResponse,
  CredentialLogoutResponse,
  EnrollStudentRequest,
  EnrollStudentResponse,
  OpenRunRequest,
  OpenRunResponse,
  RenewRunLeaseRequest,
  RenewRunLeaseResponse,
  RunSkillRequest,
  RunSkillResponse,
} from "@marea/protocol";

import type { ProblemReportReceiver } from "../problem-reports/contracts.js";
import type { DashboardQueryContext } from "../dashboard-api/contracts.js";
import type { ModelGatewayClock, ModelGatewayRetryScheduler } from "../model-gateway/contracts.js";
import type { AuthenticatedIdentity, AuthenticatedSession } from "../identity/contracts.js";
import type { AuthorizedRunLease, RunDevice } from "../sessions/contracts.js";
import type { HistoryService } from "../sessions/history-service.js";
import type { NoticeService } from "../sessions/notice-service.js";
import type { EvaluationService } from "../evaluation/evaluation-service.js";
import type { RunClosureService } from "../sessions/run-closure-service.js";
import type { RunInferenceService } from "../model-gateway/run-inference-service.js";
import type { ProductTeachingConfigurationService } from "../teaching/configuration/dashboard-contracts.js";
import type { ProductSkillAuthoringService } from "../teaching/authoring/dashboard-contracts.js";
import type { Clock, SecretDigest } from "../identity/contracts.js";
import type { GovernanceService } from "../governance/contracts.js";
import type { GovernanceSessionResolver } from "../governance/authority.js";
import type { ExternalAccessService } from "../external-identity/access-service.js";
import type { ExternalIdentityService } from "../external-identity/service.js";
import type { ClassInvitationService } from "../class-invitations/service.js";

export interface ExternalIdentityServices {
  readonly signIn: Pick<ExternalIdentityService, "begin" | "complete" | "enabled" | "providers">;
  readonly access: Pick<ExternalAccessService, "execute">;
}

export interface ProductIdentityService {
  authenticate(token: string): AuthenticatedSession;
  enroll(request: EnrollStudentRequest): Promise<EnrollStudentResponse>;
  extendForRunActivity(token: string, runId: string): string | undefined;
  login(request: CredentialLoginRequest): Promise<CredentialLoginResponse>;
  logout(token: string, requestId: string): CredentialLogoutResponse;
  selectClass(token: string, classId: string): AuthenticatedIdentity;
}

export interface ProductClassroomService {
  load(identity: AuthenticatedIdentity, request: ClassBootstrapRequest): ClassBootstrapOutcome;
}

export interface ProductRunService {
  append(leaseToken: string, request: AppendRunEventsRequest): AppendRunEventsResponse;
  authorizeLease(leaseToken: string): AuthorizedRunLease;
  close(leaseToken: string, requestId: string, reason: CloseRunRequest["reason"]): CloseRunResponse;
  open(
    identity: AuthenticatedIdentity,
    request: OpenRunRequest,
    socraticSupport?: boolean,
    contextBudgetSupport?: boolean,
    device?: RunDevice,
  ): OpenRunResponse;
  /** Slow work a new run may need before `open`, such as summarizing long learning notes. */
  prepare?(identity: AuthenticatedIdentity, request: OpenRunRequest): Promise<void>;
  renew(
    identity: AuthenticatedIdentity,
    request: RenewRunLeaseRequest,
    device?: RunDevice,
  ): RenewRunLeaseResponse;
  closeAuthenticated(
    identity: AuthenticatedIdentity,
    request: CloseRunRequest,
    device?: RunDevice,
  ): CloseRunResponse;
}

export interface ProductDashboardService {
  query(context: DashboardQueryContext, query: ActiveRunDashboardQuery): ActiveRunDashboardResponse;
}

export interface InferenceProviderResolver {
  resolve(providerId: string): InferenceProvider | undefined;
}

export interface TeacherProductServices {
  /** The class invitation code; absent on compositions without the dashboard of a host. */
  readonly classInvitations?: Pick<ClassInvitationService, "execute">;
  readonly sessionExport?: import("../session-export/contracts.js").SessionExportEndpoint;
  readonly externalIdentity?: ExternalIdentityServices;
  readonly usageHealth?: UsageHealthService;
  readonly serverSettings?: ServerSettingsEndpoint;
  readonly observability?: ServerSettingsEndpoint;
  readonly educationalInsights?: EducationalInsightsService;
  readonly reviewedEvidence?: ReviewedEvidenceService;
  readonly profiles?: DashboardProfileEndpoint;
  readonly teachingConfiguration: ProductTeachingConfigurationService;
  readonly skillAuthoring: ProductSkillAuthoringService;
  readonly skillWorkspace?: Pick<
    import("../teaching/skills/workspace-service.boundary.js").SkillWorkspaceService,
    "execute"
  >;
  readonly evaluations: Pick<EvaluationService, "query" | "generate" | "approve" | "cancel">;
  readonly runClosure?: Pick<RunClosureService, "closeRun" | "closeClassRuns">;
  readonly modelUsage: Pick<RunInferenceService, "providerFor">;
  readonly notices: Pick<NoticeService, "publish" | "pending" | "acknowledge" | "lookup">;
  readonly history: Pick<HistoryService, "readRun" | "listSessions" | "listClassSessions">;
  readonly skills: { read(leaseToken: string, request: RunSkillRequest): RunSkillResponse };
  readonly classroom: ProductClassroomService;
  readonly dashboard: ProductDashboardService;
  readonly identity: ProductIdentityService;
  readonly modelClock: ModelGatewayClock;
  readonly providers: InferenceProviderResolver;
  readonly retry: ModelGatewayRetryScheduler;
  readonly runs: ProductRunService;
  /** Present once the database has the problem report table (schema 19). */
  readonly problemReports?: ProblemReportReceiver | undefined;
  /** Problem reports and the daily bundle for the server administrators. */
  readonly problemReportDashboard?:
    | Pick<
        import("../platform/problem-bundle/dashboard-service.boundary.js").ProblemReportDashboardService,
        "list" | "report" | "bundle"
      >
    | undefined;
}

export interface TeacherProductHttpOptions {
  readonly allowedHosts: readonly string[];
  readonly allowedOrigins: readonly string[];
  readonly dashboardCookieName?: string;
  readonly secureDashboardCookie?: boolean;
  readonly serverVersion: string;
  readonly services: TeacherProductServices;
  /** Operator-private destination of one line per unexpected 500; defaults to stderr. */
  readonly onUnhandledError?: UnhandledErrorSink;
  /** Administrator governance is composed only when the real SQL resolver is available. */
  readonly governance?: {
    readonly service: GovernanceService;
    readonly sessions: GovernanceSessionResolver;
    readonly digest: SecretDigest;
    readonly clock: Clock;
  };
}

export interface TeacherProductHttpApplication {
  fetch(request: Request): Response | Promise<Response>;
}
