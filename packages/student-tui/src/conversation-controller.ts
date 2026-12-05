import { createQuestionChannel } from "./question-channel.js";
import type { QuestionsRequest } from "./parity/questions.js";
import { trackTurnOperation } from "./turn-failure.boundary.js";
import { AutomaticRetries, withoutSettledRetry } from "./automatic-retry.js";
import { withoutAnswerTail } from "./answer-restart.js";
import {
  finishTool,
  startTool,
  withFailure,
  withoutStaleQuestions,
} from "./conversation-snapshot.js";
import type {
  ConversationAction,
  ConversationApproval,
  ConversationApprovalDecision,
  ConversationAttemptId,
  ConversationController,
  ConversationControllerOptions,
  ConversationMessage,
  ConversationMessageId,
  ConversationPendingTurn,
  ConversationSnapshot,
  ConversationToolCall,
  ConversationToolFinish,
  ConversationToolStart,
  ConversationUsage,
  TurnFailureInfo,
} from "./conversation-contracts.js";

const MAX_MESSAGE_LENGTH = 8_192;
type TurnPhase = "active" | "cancelled" | "completed" | "failed";

interface ActiveTurn {
  readonly abortController: AbortController;
  readonly attemptId: ConversationAttemptId;
  readonly messageId: ConversationMessageId;
  readonly text: string;
  phase: TurnPhase;
  settled: boolean;
  tools: readonly ConversationToolCall[];
}

interface FailedTurn {
  readonly messageId: ConversationMessageId;
  readonly text: string;
}

interface PendingApproval {
  readonly messageId: ConversationMessageId;
  readonly resolve: (decision: ConversationApprovalDecision) => void;
}

function appendMessage(
  messages: readonly ConversationMessage[],
  message: ConversationMessage,
): readonly ConversationMessage[] {
  return Object.freeze([...messages, Object.freeze(message)]);
}

/**
 * A tutor startup that failed never blocks the conversation: the student can always retry it or
 * write a question instead, unless the session itself is gone.
 */
function startupFailure(failure: TurnFailureInfo | undefined): TurnFailureInfo | undefined {
  if (failure?.recoverable === false) return failure;
  return {
    ...(failure ?? { detail: "", hasPrefix: false, kind: "unexpected", recoverable: true }),
    retryable: true,
    startup: true,
  };
}

function initialFailure(initialTurn: ConversationPendingTurn | undefined) {
  if (initialTurn?.failure === undefined) return undefined;
  return initialTurn.kind === "startup" ? startupFailure(initialTurn.failure) : initialTurn.failure;
}

function initialSnapshot({
  initialMessages = [],
  initialTurn,
}: ConversationControllerOptions): ConversationSnapshot {
  const messages: ConversationMessage[] = [...initialMessages];
  if (initialTurn !== undefined) {
    if (initialTurn.kind !== "startup")
      messages.push({ author: "student", text: initialTurn.text });
    if (initialTurn.assistantText.length > 0) {
      messages.push({ author: "marea", text: initialTurn.assistantText });
    }
  }
  return Object.freeze(
    withFailure(
      {
        approval: null,
        messages: Object.freeze(messages.map((message) => Object.freeze(message))),
        status:
          initialTurn?.failure !== undefined
            ? "failed"
            : initialTurn === undefined
              ? "ready"
              : "streaming",
      },
      initialFailure(initialTurn),
    ),
  );
}

export function createConversationController(
  options: ConversationControllerOptions,
): ConversationController {
  let active = true;
  let exitRequested = false;
  let nextGeneratedMessageId = 0;
  let nextGeneratedAttemptId = 0;
  let turn: ActiveTurn | null = null;
  let failedTurn: FailedTurn | null =
    options.initialTurn?.failure === undefined
      ? null
      : { messageId: options.initialTurn.messageId, text: options.initialTurn.text };
  let pendingResume: ConversationPendingTurn | null =
    options.initialTurn?.failure === undefined ? (options.initialTurn ?? null) : null;
  let pendingApproval: PendingApproval | null = null;
  const automaticRetries = new AutomaticRetries(options.automaticRetries);
  const startupMessageId =
    options.initialTurn?.kind === "startup" ? options.initialTurn.messageId : null;
  let current = initialSnapshot(options);
  const questions = createQuestionChannel();

  const nextMessageId = (): ConversationMessageId => {
    nextGeneratedMessageId += 1;
    return options.nextMessageId?.() ?? `message:${String(nextGeneratedMessageId)}`;
  };

  const nextAttemptId = (): ConversationAttemptId => {
    nextGeneratedAttemptId += 1;
    return options.nextAttemptId?.() ?? `attempt:${String(nextGeneratedAttemptId)}`;
  };

  const update = (snapshot: ConversationSnapshot): boolean => {
    if (snapshot.status !== "questions") questions.cancel();
    current = Object.freeze(withoutStaleQuestions(withoutSettledRetry(snapshot)));
    options.view.render(current);
    return true;
  };

  const resolveApproval = (
    decision: ConversationApprovalDecision,
    status: ConversationSnapshot["status"],
    failure: TurnFailureInfo | undefined,
  ): boolean => {
    if (pendingApproval === null) return false;
    const pending = pendingApproval;
    pendingApproval = null;
    pending.resolve(decision);
    return update(withFailure({ ...current, approval: null, status }, failure));
  };

  const settleTurn = (settledTurn: ActiveTurn): void => {
    // The submission barrier keeps this turn installed until its operation
    // settles, so a settled turn cannot be replaced before this callback.
    if (
      settledTurn.settled &&
      (settledTurn.phase === "cancelled" ||
        settledTurn.phase === "completed" ||
        settledTurn.phase === "failed")
    ) {
      turn = null;
    }
  };

  const markFailed = (failed: ActiveTurn, failure: TurnFailureInfo | undefined): void => {
    if (failed.phase !== "active") {
      // A terminal notification can race with the onMessage promise rejection.
      // Still release the slot once that promise has settled, but never replace
      // the already-visible cancelled/ready/failed status.
      settleTurn(failed);
      return;
    }
    failed.phase = "failed";
    failedTurn = { messageId: failed.messageId, text: failed.text };
    // An unclassified rejection carries no failure key; the presentation
    // renders its generic message and the key stays absent (no stale data).
    const shown = failed.messageId === startupMessageId ? startupFailure(failure) : failure;
    const snapshot = withFailure({ ...current, approval: null, status: "failed" }, shown);
    if (pendingApproval?.messageId === failed.messageId) {
      resolveApproval("rejected", "failed", shown);
    } else {
      update(snapshot);
    }
    settleTurn(failed);
  };

  /**
   * The same resume `/retry` performs, started by Marea itself: the failed message continues
   * from its checkpoint and keeps the text already shown. Cancellation never reaches here, and
   * a turn that is waiting for the student's decision is not retried behind their back.
   */
  const retryAutomatically = (
    failed: ActiveTurn,
    failure: TurnFailureInfo | undefined,
  ): boolean => {
    if (
      failed.phase !== "active" ||
      exitRequested ||
      pendingApproval?.messageId === failed.messageId
    )
      return false;
    const attempt = automaticRetries.next(failure);
    if (attempt === null) return false;
    // The retry installs a new attempt; the failed one is simply dropped.
    return runTurn(failed.text, failed.messageId, false, attempt);
  };

  const runTurn = (
    text: string,
    messageId: ConversationMessageId,
    appendStudent: boolean,
    automaticRetry?: number,
  ): boolean => {
    if (automaticRetry === undefined) automaticRetries.reset();
    const activeTurn: ActiveTurn = {
      abortController: new AbortController(),
      attemptId: nextAttemptId(),
      messageId,
      phase: "active",
      settled: false,
      text,
      // A new attempt shows only its own tool rows.
      tools: [],
    };
    turn = activeTurn;
    failedTurn = null;
    const messages = appendStudent
      ? appendMessage(current.messages, { author: "student", text })
      : current.messages;
    update({
      approval: null,
      automaticRetry,
      messages,
      status: "streaming",
    });

    let operation: Promise<void>;
    try {
      operation = options.onMessage(
        text,
        activeTurn.abortController.signal,
        messageId,
        activeTurn.attemptId,
      );
    } catch {
      operation = Promise.reject(new Error());
    }
    trackTurnOperation(
      operation,
      () => {
        activeTurn.settled = true;
        settleTurn(activeTurn);
      },
      (failure) => {
        activeTurn.settled = true;
        if (retryAutomatically(activeTurn, failure)) return;
        markFailed(activeTurn, failure);
      },
    );
    return true;
  };

  const submit = (text: string): boolean => {
    const normalized = text.trim();
    if (normalized === "/exit") return exit();
    if (normalized === "/retry") return retry();
    if (
      !active ||
      exitRequested ||
      pendingResume !== null ||
      turn !== null ||
      normalized.length === 0 ||
      normalized.length > MAX_MESSAGE_LENGTH
    )
      return false;
    return runTurn(normalized, nextMessageId(), true);
  };

  const retry = (): boolean => {
    if (!active) return false;
    // Only a failed snapshot carries a failure; starting a turn clears it.
    if (current.failure?.retryable !== true) return false;
    if (turn !== null) return false;
    // Every failed snapshot is created together with a retryable turn.
    // eslint-disable-next-line @typescript-eslint/non-nullable-type-assertion-style
    const retryable = failedTurn as FailedTurn;
    return runTurn(retryable.text, retryable.messageId, false);
  };

  const resumeTurn = (): boolean => {
    if (!active) return false;
    if (pendingResume === null) return false;
    const pending = pendingResume;
    pendingResume = null;
    return runTurn(pending.text, pending.messageId, false);
  };

  const matchesTurn = (
    candidate: ActiveTurn | null,
    messageId?: ConversationMessageId,
    attemptId?: ConversationAttemptId,
  ): candidate is ActiveTurn =>
    candidate?.phase === "active" &&
    (messageId === undefined || candidate.messageId === messageId) &&
    (attemptId === undefined || candidate.attemptId === attemptId);

  const cancel = (
    messageId?: ConversationMessageId,
    attemptId?: ConversationAttemptId,
  ): boolean => {
    if (!active || !matchesTurn(turn, messageId, attemptId)) return false;
    const cancelledTurn = turn;
    cancelledTurn.phase = "cancelled";
    failedTurn = null;
    cancelledTurn.abortController.abort();
    if (!resolveApproval("rejected", "cancelled", undefined)) {
      update({ ...current, approval: null, status: "cancelled" });
    }
    settleTurn(cancelledTurn);
    // The turn remains installed until its onMessage promise settles. This is
    // the submission barrier that prevents overlap with a cancelled stream.
    return true;
  };

  function exit(): boolean {
    if (!active || exitRequested) return false;
    exitRequested = true;
    cancel();
    options.onExit();
    return true;
  }

  const complete = (
    messageId?: ConversationMessageId,
    attemptId?: ConversationAttemptId,
  ): boolean => {
    const completedTurn = turn;
    if (!matchesTurn(completedTurn, messageId, attemptId)) return false;
    completedTurn.phase = "completed";
    failedTurn = null;
    if (!resolveApproval("rejected", "ready", undefined)) {
      update({ ...current, approval: null, status: "ready" });
    }
    settleTurn(completedTurn);
    // Completion uses the same settlement barrier as cancellation and failure.
    // The slot remains occupied until the operation's promise settles.
    return true;
  };

  const fail = (messageId?: ConversationMessageId, attemptId?: ConversationAttemptId): boolean => {
    const failed = turn;
    if (!matchesTurn(failed, messageId, attemptId)) return false;
    markFailed(failed, undefined);
    return true;
  };

  options.view.render(current);

  return Object.freeze({
    appendAssistantText(
      text: string,
      messageId?: ConversationMessageId,
      attemptId?: ConversationAttemptId,
    ): boolean {
      const currentTurn = turn;
      if (!matchesTurn(currentTurn, messageId, attemptId) || text.length === 0) return false;
      const last = current.messages.at(-1);
      const messages =
        last?.author === "marea"
          ? Object.freeze([
              ...current.messages.slice(0, -1),
              Object.freeze({ author: "marea" as const, text: last.text + text }),
            ])
          : appendMessage(current.messages, { author: "marea", text });
      return update({ ...current, activity: undefined, messages });
    },
    restartAssistantText(
      discardedLength: number,
      messageId?: ConversationMessageId,
      attemptId?: ConversationAttemptId,
    ): boolean {
      const last = current.messages.at(-1);
      if (!matchesTurn(turn, messageId, attemptId) || last?.author !== "marea") return false;
      return update({
        ...current,
        messages: withoutAnswerTail(current.messages.slice(0, -1), last.text, discardedLength),
      });
    },
    cancel,
    complete,
    dispose(): boolean {
      if (!active) return false;
      cancel();
      active = false;
      options.view.dispose();
      return true;
    },
    fail,
    handle(action: ConversationAction): boolean {
      if (action.type === "submit") return submit(action.text);
      if (action.type === "retry") return retry();
      if (action.type === "cancel") return cancel();
      if (action.type === "exit") {
        return exit();
      }
      if (action.type === "approve" || action.type === "approve-all" || action.type === "reject") {
        if (action.interruptId !== undefined && action.interruptId !== current.approval?.approvalId)
          return false;
        return resolveApproval(
          action.type === "approve"
            ? "approved"
            : action.type === "approve-all"
              ? { decision: "approved", remaining: true }
              : action.reason === undefined
                ? "rejected"
                : { decision: "rejected", reason: action.reason.slice(0, 2048) },
          "streaming",
          undefined,
        );
      }
      if (!questions.answer(action.interruptId, action.values)) return false;
      return update({ ...current, status: "streaming" });
    },
    requestQuestions(
      request: QuestionsRequest,
      messageId?: ConversationMessageId,
      attemptId?: ConversationAttemptId,
    ) {
      if (
        !matchesTurn(turn, messageId, attemptId) ||
        current.status === "approval" ||
        current.status === "questions"
      )
        return Promise.reject(new Error("The conversation cannot request questions now."));
      const result = questions.request(request);
      update({ ...current, questions: request, status: "questions" });
      return result;
    },
    requestApproval(
      approval: ConversationApproval,
      messageId?: ConversationMessageId,
      attemptId?: ConversationAttemptId,
    ): Promise<ConversationApprovalDecision> {
      const currentTurn = turn;
      if (!matchesTurn(currentTurn, messageId, attemptId)) {
        return Promise.reject(new Error("The conversation cannot request an approval now."));
      }
      if (pendingApproval !== null || current.status === "questions") {
        return Promise.reject(new Error("The conversation cannot request an approval now."));
      }
      const result = Promise.withResolvers<ConversationApprovalDecision>();
      pendingApproval = { messageId: currentTurn.messageId, resolve: result.resolve };
      update({ ...current, approval: Object.freeze(approval), status: "approval" });
      return result.promise;
    },
    resumeTurn,
    reportUsage: (usage: ConversationUsage): boolean => update({ ...current, usage }),
    reportPrograms: (programs: number): boolean => update({ ...current, programs }),
    snapshot: () => current,
    thinking(
      messageId?: ConversationMessageId,
      attemptId?: ConversationAttemptId,
      activity: "thinking" | "loadingSkills" = "thinking",
    ): boolean {
      if (!matchesTurn(turn, messageId, attemptId)) return false;
      return update({ ...current, activity });
    },
    toolFinished(
      finish: ConversationToolFinish,
      messageId?: ConversationMessageId,
      attemptId?: ConversationAttemptId,
    ): boolean {
      if (!matchesTurn(turn, messageId, attemptId)) return false;
      turn.tools = finishTool(turn.tools, finish);
      return update({ ...current, activity: undefined, tools: turn.tools });
    },
    toolStarted(
      call: ConversationToolStart,
      messageId?: ConversationMessageId,
      attemptId?: ConversationAttemptId,
    ): boolean {
      if (!matchesTurn(turn, messageId, attemptId)) return false;
      turn.tools = startTool(turn.tools, call);
      return update({ ...current, activity: undefined, tools: turn.tools });
    },
  });
}
