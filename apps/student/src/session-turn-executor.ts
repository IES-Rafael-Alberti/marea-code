import { TurnProgress } from "./turn-progress.js";
import type { TurnDiagnosticsOptions } from "./turn-diagnostic-report.js";
import { resolvedReply } from "./approval-reply.js";
import { finishTurn, failTurn, startupStream } from "./turn-outcome.boundary.js";
import { withEvidence } from "./evidence-framing.js";
import { resolveOperation } from "./session-operation.js";
import { batchEvents, isBatchApproval, type BatchDependencies } from "./session-batch.js";
import { presentTool, questionEvents } from "./session-interactions.js";
import type { OperationExecutor } from "./operation-contracts.js";
import type { ProjectEvidence } from "./project-evidence.js";
import { interactionAfterAbort } from "./turn-interaction.js";
import { TeacherActivity } from "./teacher-activity.js";
import { studentVisibleEvents } from "./student-visible-events.js";
import {
  EffectIdSchema,
  MessageIdSchema,
  STARTUP_MESSAGE_ID,
  type EffectId,
  type MessageId,
  type RunId,
  type RunToken,
  type StudentRunSnapshot,
  boundApprovalSummary,
} from "@marea/protocol";
import type {
  AgentApprovalTurn,
  AgentEvent,
  AgentRuntime,
  ApprovalBatchPosition,
  ApprovalReply,
  GuardedWorkspaceWriter,
  IdSource,
  StoredPendingApproval,
  StoredTurn,
  StudentInterface,
  TurnAttemptIdentity,
  WorkspaceWrite,
} from "./contracts.js";
import { StoredTurnFailure } from "./contracts.js";
import { attemptFailure } from "./turn-failure.boundary.js";
import { appendText, restartText } from "./turn-text.js";
import { LocalSession } from "./local-session.js";
import { StartupReadOnlyError } from "./local-startup.js";
type WriteApprovalEvent = Extract<AgentEvent, { readonly type: "write-approval-required" }>;
type ApprovalRequest = Omit<WriteApprovalEvent, "type">;
export interface ActiveRun {
  readonly runId: RunId;
  readonly runToken: RunToken;
  readonly snapshot: StudentRunSnapshot;
}
export type StableTurnIdentity = TurnAttemptIdentity & { readonly messageId: MessageId };
export interface SessionTurnExecutorOptions {
  readonly liveProgress?: boolean | undefined;
  readonly diagnostics?: TurnDiagnosticsOptions | undefined;
  readonly evidence?: ProjectEvidence | undefined;
  readonly operations?: OperationExecutor | undefined;
  readonly agent: AgentRuntime;
  readonly flushOutbox: () => Promise<void>;
  readonly ids: IdSource;
  readonly localSession: LocalSession;
  readonly requireActiveRun: () => Promise<ActiveRun>;
  readonly studentInterface: StudentInterface;
  readonly workspace: GuardedWorkspaceWriter;
}

export class SessionTurnExecutor {
  constructor(private readonly options: SessionTurnExecutorOptions) {}

  async sendMessage(
    identity: StableTurnIdentity,
    text: string,
    signal: AbortSignal,
  ): Promise<void> {
    if (identity.messageId === STARTUP_MESSAGE_ID)
      throw new Error("The tutor startup identity is reserved.");
    // A failed startup gives way to the student's question, which supersedes it.
    const startup = await this.options.localSession.findTurn(STARTUP_MESSAGE_ID);
    if (startup?.state === "started" && startup.lastFailure === undefined) {
      throw new Error("Tutor startup must finish before student messages.");
    }
    return this.sendTurn(identity, { startup: false, text }, signal);
  }

  sendStartup(identity: StableTurnIdentity, signal: AbortSignal): Promise<void> {
    if (identity.messageId !== STARTUP_MESSAGE_ID)
      throw new Error("The tutor startup identity is reserved.");
    return this.sendTurn(identity, { startup: true }, signal);
  }

  private async turnEvents(
    input: { readonly startup: true } | { readonly startup: false; readonly text: string },
    active: ActiveRun,
    identity: StableTurnIdentity,
    signal: AbortSignal,
    initialText: string,
    pending: StoredPendingApproval | undefined,
    startup: boolean,
  ): Promise<{ readonly state: "completed" | "cancelled"; readonly text: string }> {
    if (pending !== undefined && !isBatchApproval(pending.approvalId)) {
      return this.resumeStoredApproval(pending, active, identity, signal, initialText);
    }
    let stream: AsyncIterable<AgentEvent>;
    if (input.startup) {
      stream = startupStream(this.options.agent, active, identity.messageId, initialText, signal);
    } else {
      const changes = (await this.options.evidence?.context?.(identity.messageId)) ?? "";
      stream = this.options.agent.streamMessage(
        {
          assistantText: initialText,
          messageId: identity.messageId,
          runId: active.runId,
          snapshot: active.snapshot,
          text: withEvidence(input.text, changes),
        },
        signal,
      );
    }
    return this.consumeAgentEvents(stream, active, identity, signal, initialText, !startup);
  }

  private async sendTurn(
    identity: StableTurnIdentity,
    input: { readonly startup: true } | { readonly startup: false; readonly text: string },
    signal: AbortSignal,
  ): Promise<void> {
    const startup = input.startup;
    const { messageId } = identity;
    const priorTurn = await this.options.localSession.findTurn(messageId);
    if (priorTurn?.state === "completed" || priorTurn?.state === "cancelled") {
      const run = (await this.options.localSession.load()).run;
      if (run?.phase === "active" || run?.phase === "closing") {
        await new TeacherActivity(this.options).terminal(identity, {
          eventType: "turn-ended",
          state: priorTurn.state,
        });
        await this.options.flushOutbox();
      }
      this.options.studentInterface.present({
        ...identity,
        type: `turn-${priorTurn.state}`,
      });
      return;
    }
    this.assertRetryAllowed(priorTurn);
    const initialText = priorTurn?.text ?? "";
    const active = await this.options.requireActiveRun();
    const begun = input.startup
      ? await this.options.localSession.beginStartup()
      : await this.options.localSession.beginTurn(
          messageId,
          input.text,
          (sequence, occurredAt) => ({
            content: input.text,
            eventId: this.options.ids.event(),
            eventType: "student-message",
            messageId,
            occurredAt,
            sequence,
          }),
        );
    const loadingSkills =
      active.snapshot.agentMode === "tutoring" && active.snapshot.didacticSkills.length > 0;
    try {
      if (loadingSkills) {
        this.options.studentInterface.present({ ...identity, type: "skills-loading" });
      }
      await this.options.agent.prepare?.(active, signal);
      if (loadingSkills) {
        signal.throwIfAborted();
        this.options.studentInterface.present({ ...identity, type: "thinking" });
      }
      await this.options.evidence?.capture("student", messageId);
      await this.clearFailure(priorTurn);
      await this.options.flushOutbox();
      const pending = begun.pendingApprovals?.find((approval) => approval.messageId === messageId);
      if (startup && pending !== undefined)
        throw new Error("Tutor startup cannot resume a write approval.");
      const outcome = await this.turnEvents(
        input,
        active,
        identity,
        signal,
        initialText,
        pending,
        startup,
      );
      await finishTurn(this.options, identity, outcome);
    } catch (error) {
      await failTurn(this.options, identity, initialText, signal, error);
    }
  }

  /** The student may always try the tutor startup again; it changes nothing in the project. */
  private assertRetryAllowed(turn: StoredTurn | null): void {
    if (turn?.lastFailure?.retryable === false && turn.kind !== "startup")
      throw new StoredTurnFailure(turn.lastFailure);
  }

  private async clearFailure(turn: StoredTurn | null): Promise<void> {
    if (turn?.lastFailure !== undefined)
      await this.options.localSession.clearTurnFailure(turn.messageId);
  }

  private async consumeAgentEvents(
    events: AsyncIterable<AgentEvent>,
    active: ActiveRun,
    identity: StableTurnIdentity,
    signal: AbortSignal,
    initialText: string,
    allowWrites = true,
    privateCalls = new Set<string>(),
  ): Promise<{ readonly state: "completed" | "cancelled"; readonly text: string }> {
    const text = [initialText];
    const progress = new TurnProgress(this.options, identity);
    let resume: AsyncIterable<AgentEvent> | null = null;
    try {
      for await (const event of studentVisibleEvents(
        new TeacherActivity(this.options).observe(events, identity, () => text.join("")),
        privateCalls,
        () => {
          this.options.studentInterface.present({ ...identity, type: "thinking" });
        },
      )) {
        if (event.type === "assistant-text-delta") {
          await appendText(this.options, identity, text, event.text, progress);
        } else if (event.type === "assistant-text-restarted") {
          await restartText(this.options, identity, text, event.discardedLength, progress);
        } else if (event.type === "tool-started" || event.type === "tool-finished") {
          presentTool(this.options, identity, event);
        } else if (event.type !== "turn-cancelled" && event.type !== "turn-completed") {
          resume = await this.interruption(event, active, identity, signal, text, allowWrites);
          if (resume === null) return { state: "cancelled", text: text.join("") };
          break;
        } else if (event.type === "turn-cancelled") {
          return { state: "cancelled", text: text.join("") };
        } else {
          return { state: "completed", text: text.join("") };
        }
      }
    } catch (error) {
      throw attemptFailure(text.join(""), error);
    }
    if (resume !== null) {
      return this.consumeAgentEvents(
        resume,
        active,
        identity,
        signal,
        text.join(""),
        allowWrites,
        privateCalls,
      );
    }
    throw attemptFailure(
      text.join(""),
      new Error("The agent stream ended without a terminal event."),
    );
  }

  private async resumeStoredApproval(
    pending: StoredPendingApproval,
    active: ActiveRun,
    identity: TurnAttemptIdentity,
    signal: AbortSignal,
    initialText: string,
  ): Promise<{ readonly state: "completed" | "cancelled"; readonly text: string }> {
    const messageId = MessageIdSchema.parse(pending.messageId);
    const stableIdentity = { ...identity, messageId };
    const approval = await this.resolveApproval(
      {
        approvalId: pending.approvalId,
        content: pending.content,
        path: pending.path,
        summary: pending.summary,
      },
      active,
      stableIdentity,
      initialText,
      signal,
    );
    return this.consumeAgentEvents(
      this.options.agent.resumeApproval(approval.turn, signal),
      active,
      stableIdentity,
      signal,
      initialText,
    );
  }

  /** Asks the student about an interrupt and returns the stream that continues the turn. */
  private async interruption(
    event: Exclude<
      AgentEvent,
      {
        readonly type:
          | "assistant-text-delta"
          | "assistant-text-restarted"
          | "tool-started"
          | "tool-finished"
          | "turn-cancelled"
          | "turn-completed";
      }
    >,
    active: ActiveRun,
    identity: StableTurnIdentity,
    signal: AbortSignal,
    text: readonly string[],
    allowWrites: boolean,
  ): Promise<AsyncIterable<AgentEvent> | null> {
    const assistantText = text.join("");
    if (event.type === "questions-required")
      return questionEvents(
        this.options,
        event,
        active,
        identity,
        signal,
        assistantText,
        allowWrites,
      );
    if (!allowWrites) throw new StartupReadOnlyError();
    if (event.type === "operation-approval-required") {
      if (this.options.operations === undefined)
        throw new Error("Operations are unavailable in this turn.");
      return resolveOperation(
        this.options,
        this.options.operations,
        event,
        active,
        identity,
        assistantText,
        signal,
      );
    }
    if (event.type === "approval-batch-required") {
      const decideWrite = this.batchWrite(active, identity, assistantText, signal);
      return batchEvents(
        { options: this.options, decideWrite },
        event,
        active,
        identity,
        assistantText,
        signal,
      );
    }
    const approval = await this.resolveApproval(event, active, identity, assistantText, signal);
    return this.options.agent.resumeApproval(approval.turn, signal);
  }

  private batchWrite(
    active: ActiveRun,
    identity: StableTurnIdentity,
    assistantText: string,
    signal: AbortSignal,
  ): BatchDependencies["decideWrite"] {
    return async (action, batch) => {
      const { turn, remaining } = await this.resolveApproval(
        action,
        active,
        identity,
        assistantText,
        signal,
        batch,
      );
      return { decision: turn.decision, reason: turn.reason, remaining, effect: turn.effect };
    };
  }

  private async resolveApproval(
    event: ApprovalRequest,
    active: ActiveRun,
    identity: StableTurnIdentity,
    assistantText: string,
    signal: AbortSignal,
    batch?: { readonly position: ApprovalBatchPosition; readonly approved: boolean },
  ): Promise<{ readonly turn: AgentApprovalTurn; readonly remaining: boolean }> {
    const [{ messageId }, summary] = [identity, boundApprovalSummary(event.summary)];
    const existingPending = await this.options.localSession.findPendingApproval(event.approvalId);
    const effectId = EffectIdSchema.parse(
      existingPending?.effectId ?? this.options.ids.approvalEffect(event.approvalId),
    );
    await this.options.localSession.beginApproval(
      {
        approvalId: event.approvalId,
        content: event.content,
        effectId,
        messageId,
        path: event.path,
        summary,
      },
      (sequence, occurredAt) => ({
        approvalId: event.approvalId,
        eventId: this.options.ids.event(),
        eventType: "approval-requested",
        messageId,
        occurredAt,
        sequence,
        summary,
        path: event.path,
        content: event.content.slice(0, 65_536),
        truncated: event.content.length > 65_536,
        tool: "write_file",
      }),
    );
    await this.options.flushOutbox();
    const stored = await this.options.localSession.findApproval(event.approvalId);
    const reply =
      stored ??
      (batch?.approved === true
        ? ("approved" as const)
        : await interactionAfterAbort<ApprovalReply>(
            () =>
              this.options.studentInterface.confirmWrite({
                approvalId: event.approvalId,
                content: event.content,
                ...identity,
                path: event.path,
                summary,
                ...(batch === undefined ? {} : { batch: batch.position }),
              }),
            signal,
            "rejected",
            "Write approval failed.",
          ));
    const { decision, reason, remaining } = resolvedReply(reply);
    await this.options.localSession.resolveApproval(
      { approvalId: event.approvalId, decision, reason },
      (sequence, occurredAt) => ({
        approvalId: event.approvalId,
        decision,
        effectId,
        eventId: this.options.ids.event(),
        eventType: "approval-resolved",
        ...(reason === undefined ? {} : { reason: reason.slice(0, 4096) }),
        messageId,
        occurredAt,
        sequence,
      }),
    );
    signal.throwIfAborted();
    await this.options.flushOutbox();
    signal.throwIfAborted();
    const effect =
      decision === "approved"
        ? await this.applyApprovedWrite(event, effectId, messageId, signal)
        : null;
    signal.throwIfAborted();
    return {
      turn: {
        approvalId: event.approvalId,
        assistantText,
        content: event.content,
        decision,
        reason,
        effect,
        messageId,
        path: event.path,
        runId: active.runId,
        snapshot: active.snapshot,
        summary,
      },
      remaining,
    };
  }

  private async applyApprovedWrite(
    event: ApprovalRequest,
    effectId: EffectId,
    messageId: MessageId,
    signal: AbortSignal,
  ): Promise<WorkspaceWrite> {
    const stored = await this.options.localSession.findEffect(effectId);
    let result: WorkspaceWrite;
    if (stored === null) {
      signal.throwIfAborted();
      await this.options.evidence?.beginAgent(messageId);
      result = await this.options.workspace.writeApproved(effectId, event.path, event.content);
      await this.options.evidence?.capture("agent", messageId);
    } else result = stored.result;
    await this.options.localSession.recordEffectAndEvent(
      { effectId, result },
      `approval:${event.approvalId}:effect`,
      (sequence, occurredAt) => ({
        approvalId: event.approvalId,
        digest: result.digest,
        effectId,
        eventId: this.options.ids.event(),
        eventType: "workspace-edit",
        messageId,
        occurredAt,
        operation: result.operation,
        path: result.path,
        sequence,
      }),
    );
    await this.options.flushOutbox();
    return result;
  }
}
