export const MESSAGE_KEYS = Object.freeze([
  "dashboard.validation.name",
  "dashboard.validation.login",
  "dashboard.validation.id",

  "bootstrap.checking-connection",
  "bootstrap.connection-failed",
  "bootstrap.connection-failed-at",
  "bootstrap.login-required",
  "bootstrap.ready",
  "bootstrap.resuming-session",
  "bootstrap.starting-session",
  "errors.auth.invalid",
  "errors.protocol.incompatible",
  "errors.request.invalid",
  "errors.run.unavailable",
  "errors.server.error",
  "student.auth.class",
  "student.auth.display-name-label",
  "student.auth.enroll",
  "student.auth.external",
  "student.auth.external-complete",
  "student.auth.external-failed",
  "student.auth.external-open",
  "student.auth.invitation-label",
  "student.auth.login",
  "student.auth.login-label",
  "student.auth.method",
  "student.auth.method-rejected",
  "student.auth.password-label",
  "student.auth.required",
  "student.cli.help",
  "student.cli.logout-done",
  "student.cli.invalid-language",
  "student.cli.language-save-failed",
  "student.cli.server-url-missing",
  "student.cli.connecting",
  "student.cli.class-configuration-required",
  "student.cli.run-unavailable",
  "student.cli.connection-timeout",
  "student.cli.response-invalid",
  "student.cli.terminal-required",
  "student.cli.renderer-failed",
  "student.cli.local-state-invalid",
  "student.cli.local-state-newer",
  "student.cli.local-state-recovered",
  "student.cli.failure-code",
  "student.cli.unexpected-error",
  "student.cli.report-hint",
  "student.report.usage",
  "student.report.message-hint",
  "student.report.message-question",
  "student.report.message-write",
  "student.report.message-skip",
  "student.report.message-confirm",
  "student.report.message-confirm-yes",
  "student.report.message-confirm-no",
  "student.report.message-label",
  "student.report.message-required",
  "student.report.collecting",
  "student.report.saved",
  "student.report.failed",
  "student.report.sending",
  "student.report.sent",
  "student.report.sent-unidentified",
  "student.report.not-sent-no-server",
  "student.report.not-sent-unreachable",
  "student.report.not-sent-unsupported",
  "student.report.not-sent-rejected",
  "student.report.not-sent-too-large",
  "student.report.resend-hint",
  "student.report.send-invalid",
  "student.feedback.ack-hint",
  "student.feedback.acknowledged",
  "student.feedback.empty",
  "student.feedback.failed",
  "student.feedback.heading",
  "student.feedback.login-required",
  "student.git.cancel",
  "student.git.cancelled",
  "student.git.confirm",
  "student.git.create",
  "student.git.dubious-ownership",
  "student.git.missing",
  "student.git.not-root",
  "student.git.not-root-home",
  "student.git.not-root-instruction",
  "student.git.not-root-exit",
  "student.git.not-root-create",
  "student.approval.summary.write",
  "student.approval.summary.edit_file",
  "student.approval.summary.execute",
  "student.approval.summary.delete",
  "student.version.mismatch",
  "student.version.recommendation",
  "student.version.question",
  "student.version.continue",
  "student.version.exit",
  "student.resume.continue",
  "student.resume.earlier",
  "student.resume.new",
  "student.resume.today",
  "student.resume.yesterday",
  "student.version.declined",
  "student.version.terminal-required",
  "student.conversation.approve",
  "student.conversation.input-placeholder",
  "student.conversation.marea-label",
  "student.conversation.reject",
  "student.conversation.retry",
  "student.conversation.status-cancelled",
  "student.conversation.status-failed",
  "student.conversation.student-label",
  "student.conversation.title",
  "student.tui.approval.approve",
  "student.tui.approval.approve-all",
  "student.tui.approval.approved-all",
  "student.tui.approval.position",
  "student.tui.approval.remaining",
  "student.tui.approval.approved",
  "student.tui.approval.cancelled",
  "student.tui.approval.collapse",
  "student.tui.approval.edit-after",
  "student.tui.approval.edit-before",
  "student.tui.approval.edit-all",
  "student.tui.approval.edit-one",
  "student.tui.approval.background-note",
  "student.tui.approval.execute-warning",
  "student.tui.approval.expand",
  "student.tui.approval.lines",
  "student.tui.approval.lines.one",
  "student.tui.approval.lines.other",
  "student.tui.approval.reason-placeholder",
  "student.tui.approval.reject",
  "student.tui.approval.rejected",
  "student.tui.approval.rejected-with-reason",
  "student.tui.approval.title",
  "student.tui.banner.branch",
  "student.tui.banner.directory",
  "student.tui.banner.footer",
  "student.tui.banner.model",
  "student.tui.banner.repository",
  "student.tui.command.details-description",
  "student.tui.command.exit-description",
  "student.tui.command.help-description",
  "student.tui.command.language-description",
  "student.tui.command.retry-description",
  "student.tui.command.usage-description",
  "student.tui.composer.placeholder",
  "student.tui.failure.recovery-pending",
  "student.tui.failure.startup-failed",
  "student.tui.failure.startup-next",
  "student.tui.failure.startup-read-only",
  "student.tui.failure.deadline-exceeded",
  "student.tui.failure.budget-exhausted",
  "student.tui.failure.concurrency-limited",
  "student.tui.failure.provider-interrupted",
  "student.tui.failure.resume-detail",
  "student.tui.failure.action-not-prepared",
  "student.tui.failure.invalid-response",
  "student.tui.failure.model-failed",
  "student.tui.failure.credit-exhausted",
  "student.tui.failure.request-rejected",
  "student.tui.failure.model-unavailable",
  "student.tui.failure.empty-response",
  "student.tui.failure.context-exceeded",
  "student.tui.failure.materials-exceed-context",
  "student.tui.failure.log-location",
  "student.tui.failure.session-continued-elsewhere",
  "student.tui.failure.session-ended-by-teacher",
  "student.tui.failure.session-expired",
  "student.tui.help",
  "student.tui.hint.approval",
  "student.tui.hint.questions",
  "student.tui.hint.ready",
  "student.tui.hint.turn",
  "student.tui.notice.clipboard",
  "student.tui.notice.quit-hint",
  "student.tui.notice.draft-kept",
  "student.tui.notice.no-outputs",
  "student.tui.notice.no-retry",
  "student.tui.notice.no-turn-outputs",
  "student.tui.notice.language-changed",
  "student.tui.notice.language-save-failed",
  "student.tui.notice.outputs-compact",
  "student.tui.notice.outputs-detailed",
  "student.tui.notice.retrying",
  "student.tui.notice.regenerated",
  "student.tui.question.cancelled",
  "student.tui.question.next",
  "student.tui.question.placeholder",
  "student.tui.question.previous",
  "student.tui.question.progress",
  "student.tui.question.required",
  "student.tui.question.send",
  "student.tui.question.sent",
  "student.tui.question.title",
  "student.tui.status.detail",
  "student.tui.status.background",
  "student.tui.status.finishing",
  "student.tui.status.preparing",
  "student.tui.status.ready",
  "student.tui.status.responding",
  "student.tui.status.retrying",
  "student.tui.status.reviewing",
  "student.tui.status.starting",
  "student.tui.status.thinking",
  "student.tui.status.loadingSkills",
  "student.tui.status.unrecoverable",
  "student.tui.status.waiting-answer",
  "student.tui.status.waiting-approval",
  "student.tui.tool.empty-output",
  "student.tui.tool.lines-read",
  "student.tui.tool.lines-read.one",
  "student.tui.tool.lines-read.other",
  "student.tui.tool.omitted-many",
  "student.tui.tool.omitted-many.one",
  "student.tui.tool.omitted-many.other",
  "student.tui.tool.omitted-one",
  "student.tui.tool.output",
  "student.tui.tool.question",
  "student.tui.tool.see-content",
  "student.tui.tool.see-output",
  "student.tui.tool.subagent",
  "student.tui.turn.driver-failed",
  "student.tui.turn.interrupted",
  "student.tui.turn.retry",
  "student.tui.turn.retry-started",
  "skills.allowed-tools.forbidden",
  "skills.criteria.duplicate",
  "skills.criteria.forbidden",
  "skills.frontmatter.invalid",
  "skills.frontmatter.missing",
  "skills.module.forbidden",
  "skills.name.invalid",
  "skills.name.mismatch",
] as const);

export type MessageKey = (typeof MESSAGE_KEYS)[number];

/** Parameters accepted by each message. Missing keys are intentionally not accepted. */
export interface MessageParameterMap {
  readonly "bootstrap.connection-failed-at": { readonly origin: string };
  readonly "student.cli.failure-code": { readonly code: string };
  readonly "student.git.dubious-ownership": { readonly path: string };
  readonly "student.git.not-root": { readonly current: string; readonly root: string };
  readonly "student.git.not-root-instruction": { readonly root: string };
  readonly "student.git.not-root-create": { readonly current: string };
  readonly "student.resume.earlier": {
    readonly date: string;
    readonly project: string;
    readonly time: string;
  };
  readonly "student.resume.today": { readonly project: string; readonly time: string };
  readonly "student.resume.yesterday": { readonly project: string; readonly time: string };
  readonly "student.version.mismatch": { readonly client: string; readonly server: string };
  readonly "student.cli.invalid-language": { readonly option: string };
  readonly "student.cli.connecting": { readonly server: string };
  readonly "student.auth.external": { readonly provider: string };
  readonly "student.auth.external-open": { readonly url: string };
  readonly "student.tui.notice.language-changed": { readonly language: string };
  readonly "student.feedback.ack-hint": { readonly command: string };
  readonly "student.report.saved": { readonly path: string };
  readonly "student.report.sent": { readonly reportId: string };
  readonly "student.report.sent-unidentified": { readonly reportId: string };
  readonly "student.report.not-sent-rejected": { readonly status: string };
  readonly "student.report.not-sent-too-large": { readonly path: string };
  readonly "student.report.resend-hint": { readonly command: string };
  readonly "student.report.send-invalid": { readonly path: string };
  readonly "student.tui.approval.lines": { readonly count: number };
  readonly "student.tui.approval.lines.one": { readonly count: number };
  readonly "student.tui.approval.lines.other": { readonly count: number };
  readonly "student.tui.approval.rejected-with-reason": { readonly reason: string };
  readonly "student.tui.approval.title": { readonly name: string };
  readonly "student.tui.failure.log-location": { readonly path: string };
  readonly "student.tui.approval.position": { readonly position: number; readonly total: number };
  readonly "student.tui.question.progress": { readonly index: number; readonly total: number };
  readonly "student.tui.status.detail": { readonly seconds: number };
  readonly "student.tui.tool.lines-read": { readonly count: number };
  readonly "student.tui.tool.lines-read.one": { readonly count: number };
  readonly "student.tui.tool.lines-read.other": { readonly count: number };
  readonly "student.tui.tool.omitted-many": { readonly count: number };
  readonly "student.tui.tool.omitted-many.one": { readonly count: number };
  readonly "student.tui.tool.omitted-many.other": { readonly count: number };
  readonly "skills.frontmatter.invalid": { readonly location: string; readonly action: string };
  readonly "skills.name.mismatch": { readonly name: string; readonly directory: string };
}

export type MessageParameters<K extends MessageKey = MessageKey> =
  K extends keyof MessageParameterMap ? Readonly<MessageParameterMap[K]> : undefined;

export type CompleteCatalog = Readonly<Record<MessageKey, string>>;
