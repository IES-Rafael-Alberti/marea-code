import type { ConversationTuiSession } from "@marea/student-tui";

import type {
  ApprovalPrompt,
  AuthenticationInput,
  AuthenticationOptions,
  AuthenticationReason,
  OpenSession,
  SelectableClass,
  SessionChoice,
  SessionUsage,
  StudentInterface,
  StudentViewEvent,
} from "./contracts.js";

export interface AuthenticationPrompt {
  authenticate(
    reason: AuthenticationReason,
    options: AuthenticationOptions,
  ): Promise<AuthenticationInput>;
  chooseClass(classes: readonly SelectableClass[]): Promise<string>;
  chooseSession(session: OpenSession): Promise<SessionChoice>;
}

export type StudentConversationPort = Pick<
  ConversationTuiSession,
  | "requestQuestions"
  | "appendAssistantText"
  | "restartAssistantText"
  | "cancel"
  | "complete"
  | "requestApproval"
  | "reportUsage"
  | "reportPrograms"
  | "thinking"
  | "toolFinished"
  | "toolStarted"
>;

export interface ConversationStudentInterfaceOptions {
  readonly authentication: AuthenticationPrompt;
  readonly withAuthentication?: <T>(operation: () => Promise<T>) => Promise<T>;
  readonly conversation: StudentConversationPort;
  readonly executeWarning?: string | undefined;
  readonly getExecuteWarning?: (() => string) | undefined;
  /** Said as well when the command will keep running in the background. */
  readonly getBackgroundNote?: (() => string) | undefined;
  /** Words the pending action in the interface language; without it the summary is shown as is. */
  readonly describeApproval?: ((prompt: ApprovalPrompt) => string) | undefined;
}

export interface ConversationExitSignal {
  readonly onExit: () => void;
  readonly wait: () => Promise<void>;
}

export function adaptConversationTuiSession(
  session: StudentConversationPort,
): StudentConversationPort {
  return Object.freeze({
    appendAssistantText: session.appendAssistantText.bind(session),
    restartAssistantText: session.restartAssistantText.bind(session),
    cancel: session.cancel.bind(session),
    complete: session.complete.bind(session),
    requestApproval: session.requestApproval.bind(session),
    reportUsage: session.reportUsage.bind(session),
    reportPrograms: session.reportPrograms.bind(session),
    ...(session.requestQuestions === undefined
      ? {}
      : { requestQuestions: session.requestQuestions.bind(session) }),
    thinking: session.thinking.bind(session),
    toolFinished: session.toolFinished.bind(session),
    toolStarted: session.toolStarted.bind(session),
  });
}

export function createConversationStudentInterface(
  options: ConversationStudentInterfaceOptions,
): StudentInterface {
  const withAuthentication = <T>(operation: () => Promise<T>): Promise<T> =>
    options.withAuthentication?.(operation) ?? operation();
  return Object.freeze({
    withAuthentication,
    authenticate: (reason: AuthenticationReason, authentication: AuthenticationOptions) =>
      options.authentication.authenticate(reason, authentication),
    chooseClass: (classes: readonly SelectableClass[]) =>
      withAuthentication(() => options.authentication.chooseClass(classes)),
    // Only startup asks this, before the conversation owns the terminal.
    chooseSession: (session: OpenSession) => options.authentication.chooseSession(session),
    askQuestions: async (
      request: import("@marea/deepagents-adapter").QuestionRequest &
        import("./contracts.js").TurnAttemptIdentity,
    ) => {
      if (options.conversation.requestQuestions === undefined)
        throw new Error("The conversation does not support questions.");
      return options.conversation.requestQuestions(
        { interruptId: request.interruptId, questions: request.questions },
        request.messageId,
        request.attemptId,
      );
    },
    confirmWrite: async (prompt: ApprovalPrompt) => {
      return options.conversation.requestApproval(
        {
          approvalId: prompt.approvalId,
          toolName: prompt.toolName ?? "write_file",
          arguments: prompt.arguments,
          warnings:
            prompt.toolName === "execute"
              ? [
                  options.getExecuteWarning?.() ??
                    options.executeWarning ??
                    "El comando se ejecutará con tus permisos del sistema; puede modificar archivos fuera del proyecto.",
                  ...(prompt.arguments?.background === "true" &&
                  options.getBackgroundNote !== undefined
                    ? [options.getBackgroundNote()]
                    : []),
                ]
              : [],
          content: prompt.content,
          path: prompt.path,
          summary: options.describeApproval?.(prompt) ?? prompt.summary,
          batch: prompt.batch,
        },
        prompt.messageId,
        prompt.attemptId,
      );
    },
    showUsage(usage: SessionUsage): void {
      options.conversation.reportUsage(usage);
    },
    showPrograms(running: number): void {
      options.conversation.reportPrograms(running);
    },
    present(event: StudentViewEvent): void {
      if (event.type === "assistant-text") {
        options.conversation.appendAssistantText(event.text, event.messageId, event.attemptId);
      } else if (event.type === "assistant-text-restarted") {
        options.conversation.restartAssistantText(
          event.discardedLength,
          event.messageId,
          event.attemptId,
        );
      } else if (event.type === "skills-loading") {
        options.conversation.thinking(event.messageId, event.attemptId, "loadingSkills");
      } else if (event.type === "thinking") {
        options.conversation.thinking(event.messageId, event.attemptId);
      } else if (event.type === "tool-started") {
        options.conversation.toolStarted(
          {
            arguments: event.arguments,
            callId: event.callId,
            name: event.name,
          },
          event.messageId,
          event.attemptId,
        );
      } else if (event.type === "tool-finished") {
        options.conversation.toolFinished(
          {
            callId: event.callId,
            failed: event.failed,
            result: event.result,
          },
          event.messageId,
          event.attemptId,
        );
      } else if (event.type === "turn-completed") {
        options.conversation.complete(event.messageId, event.attemptId);
      } else {
        options.conversation.cancel(event.messageId, event.attemptId);
      }
    },
  });
}

export function createConversationExitSignal(): ConversationExitSignal {
  const exit = Promise.withResolvers<undefined>();
  return Object.freeze({
    onExit(): void {
      exit.resolve(undefined);
    },
    wait: () => exit.promise,
  });
}
