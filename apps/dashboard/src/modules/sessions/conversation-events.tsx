import { ActivityDetails } from "./conversation-activity.js";
import { Markdown } from "./markdown.js";
import { TurnDiagnostic } from "./turn-diagnostic.js";
import { isCreditExhausted } from "./credit-notice.js";
import { approvalAction, type CanonicalRunEvent } from "@marea/protocol";
import type { SessionsMessages } from "./sessions-messages.js";
/** Model text remains React text, never HTML or executable links. */
export function ConversationEvent({
  event,
  messages: m,
}: {
  readonly event: CanonicalRunEvent;
  readonly messages: SessionsMessages;
}) {
  if (event.eventType === "model-diagnostic") return null;
  if (event.eventType === "turn-diagnostic") return <TurnDiagnostic event={event} messages={m} />;
  if (isEvidenceEvent(event)) return <EvidenceEvent event={event} messages={m} />;
  let heading: string;
  let content = "";
  switch (event.eventType) {
    case "tool-started":
      heading = event.name;
      content = event.target;
      break;
    case "tool-finished":
      heading = event.failed ? m.toolFailed : m.toolResult;
      break;
    case "questions-resolved":
      heading = event.cancelled ? m.cancelled : m.questions;
      break;
    case "student-message":
      heading = m.student;
      content = event.content;
      break;
    case "assistant-progress":
    case "assistant-message":
      heading = m.assistant;
      content = event.content;
      break;
    case "approval-requested":
      heading = m.approval;
      content = `${event.tool}\n${approvalText(event.summary, m)}`;
      break;
    case "approval-resolved":
      heading = event.decision === "approved" ? m.approved : m.rejected;
      break;
    case "workspace-edit":
      heading = m.edit;
      content = event.path;
      break;
    case "run-activated":
      heading = m.opened;
      break;
    case "run-closed":
      heading = m.finished;
      content = m.closeReasons[event.reason];
      break;
    case "internal-activity":
    case "tutor-startup":
      heading = m.startup;
      break;
  }
  return (
    <article className={`conversation-event event-${event.eventType}`}>
      <EventHeading
        heading={heading}
        date={event.occurredAt}
        content={content}
        // Only conversation turns are Markdown; paths, commands and summaries stay literal.
        rich={event.eventType.endsWith("-message") || event.eventType === "assistant-progress"}
      />
      <ActivityDetails event={event} messages={m} />
    </article>
  );
}
/** A known identifier in the dashboard language; text recorded by older clients as it was stored. */
function approvalText(summary: string, m: SessionsMessages): string {
  const action = approvalAction(summary);
  return action === undefined ? summary : m.approvalSummaries[action];
}
function EvidenceEvent({
  event,
  messages: m,
}: {
  readonly event: Extract<
    CanonicalRunEvent,
    { eventType: "project-context" | "project-change" | "turn-ended" | "turn-failed" }
  >;
  readonly messages: SessionsMessages;
}) {
  let heading: string;
  let content = "";
  switch (event.eventType) {
    case "project-context":
      heading = m.projectContext;
      content = [event.cwd, event.branch, event.repositoryUrl].filter(Boolean).join(" · ");
      break;
    case "project-change":
      heading =
        event.actor === "student"
          ? m.studentEdit
          : event.actor === "agent"
            ? m.agentEdit
            : m.unknownEdit;
      content = event.summary;
      break;
    case "turn-ended":
      heading = event.state === "cancelled" ? m.interrupted : m.turnEnded;
      break;
    case "turn-failed":
      heading = isCreditExhausted(event) ? m.creditHeading : m.turnFailed;
      content = `${event.category} · ${event.retryable ? m.retryable : m.notRetryable}`;
      break;
  }
  return (
    <article className={`conversation-event event-${event.eventType}`}>
      <EventHeading heading={heading} date={event.occurredAt} content={content} />
      {isCreditExhausted(event) && <p className="credit-notice">{m.creditNotice}</p>}
      {event.eventType === "project-change" && (
        <details>
          <summary>{m.diff}</summary>
          {event.truncated && <p>{m.truncated}</p>}
          <pre>
            {event.patch.split("\n").map((line, index) => (
              <span
                key={index}
                className={
                  line.startsWith("+")
                    ? "diff-added"
                    : line.startsWith("-")
                      ? "diff-removed"
                      : "diff-context"
                }
              >
                {line}
                {"\n"}
              </span>
            ))}
          </pre>
        </details>
      )}
    </article>
  );
}
function isEvidenceEvent(
  event: CanonicalRunEvent,
): event is Extract<
  CanonicalRunEvent,
  { eventType: "project-context" | "project-change" | "turn-ended" | "turn-failed" }
> {
  return (
    event.eventType === "project-context" ||
    event.eventType === "project-change" ||
    event.eventType === "turn-ended" ||
    event.eventType === "turn-failed"
  );
}

function EventHeading({
  heading,
  date,
  content,
  rich = false,
}: {
  readonly heading: string;
  readonly date: string;
  readonly content: string;
  readonly rich?: boolean;
}) {
  return (
    <>
      <header>
        <strong>{heading}</strong>
        <time dateTime={date}>{date.slice(11, 19)}</time>
      </header>
      {rich ? (
        <Markdown text={content} />
      ) : (
        <div className="message-text">
          <p>{content}</p>
        </div>
      )}
    </>
  );
}
