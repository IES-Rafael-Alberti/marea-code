import { conversationToolGroups } from "./conversation-tool-groups.js";
import { SessionExportPanel } from "./export-panel.js";
import { conversationHistory } from "./conversation-history.js";
import { TurnSummary } from "./turn-summary.js";
import { useEffect, useRef, useState } from "react";
import type { TeachingClassSummary } from "@marea/protocol";
import type { DashboardLocale } from "../../messages.js";
import { EvaluationReview } from "../evaluation/evaluation-module.js";
import type { SessionsController } from "./sessions-controller.js";
import { sessionsMessages } from "./sessions-messages.js";
import { ConversationEvent } from "./conversation-events.js";
import { CreditNotice } from "./credit-notice.js";
import { ModelCallsPanel } from "./model-calls-panel.js";
import { NoticePanel } from "./notice-panel.js";
import { VersionMismatch } from "./version-mismatch.js";
import { sessionTime } from "./session-time.js";
import { ClassClosure, SelectedClosure } from "./sessions-closure.js";
import { SessionReviewSummary } from "./session-review-summary.js";
import { SessionFilterControls, showFilters } from "./session-filters.js";
export interface SessionsModuleProperties {
  readonly locale: DashboardLocale;
  readonly classSelection?: boolean;
  readonly controller: SessionsController;
  readonly classes: readonly TeachingClassSummary[];
}
export function SessionsModule({
  locale,
  controller,
  classes,
  classSelection = true,
}: SessionsModuleProperties) {
  const m = sessionsMessages(locale);
  const state = controller.state;
  const [search, setSearch] = useState("");
  const [show, setShow] = useState("all");
  const [tab, setTab] = useState("conversation");
  const [unread, setUnread] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    follow.current = true;
    setUnread(false);
    setTab("conversation");
  }, [state.runId]);
  useEffect(() => {
    const element = scroll.current;
    if (element === null) return;
    if (follow.current) element.scrollTop = element.scrollHeight;
    else setUnread(true);
  }, [state.events.length]);
  const runs = controller.visibleRuns;
  const filters = state.filters;
  const context = state.events.find((event) => event.eventType === "project-context");
  const selected = state.selected;
  const review = controller.review;
  return (
    <section
      className={`session-workspace ${state.runId === null ? "show-list" : "show-detail"}`}
      aria-label={m.heading}
    >
      <aside className="session-list">
        <h2>{m.heading}</h2>
        {controller.exportClient && (
          <SessionExportPanel
            client={controller.exportClient}
            locale={locale}
            classId={state.classId}
          />
        )}
        <p className={`session-live connection-${state.connection}`}>
          {m[state.connection]} · {runs.length} {m.listed}
        </p>
        {classSelection && (
          <label>
            {m.classLabel}
            <select
              value={state.classId ?? ""}
              onChange={(event) => {
                void controller.chooseClass(event.currentTarget.value || null);
              }}
            >
              <option value="">{m.all}</option>
              {classes.map((item) => (
                <option key={item.classId} value={item.classId}>
                  {item.displayName}
                </option>
              ))}
            </select>
          </label>
        )}
        <SessionFilterControls
          messages={m}
          search={search}
          show={show}
          onSearch={(value) => {
            setSearch(value);
            controller.search({ ...filters, search: value });
          }}
          onShow={(value) => {
            setShow(value);
            void controller.filter(showFilters(value, filters.search));
          }}
        />
        <ClassClosure controller={controller} locale={locale} classId={state.classId} runs={runs} />
        {runs.length === 0 && <p>{m.empty}</p>}
        <ul>
          {runs.map((run) => (
            <li key={run.runId}>
              <button
                aria-current={run.runId === state.runId ? "true" : undefined}
                onClick={() => {
                  void controller.select(run.runId);
                }}
              >
                <span className="session-row-head">
                  <span className={`session-state session-state-${run.state}`} aria-hidden="true" />
                  <strong>{run.studentDisplayName}</strong>
                </span>
                <span>{run.projectDisplayName}</span>
                <small>
                  <time dateTime={run.openedAt}>{sessionTime(run.openedAt, locale)}</time>
                  {classSelection ? ` · ${run.classDisplayName}` : ""} ·{" "}
                  {run.state === "active" ? m.active : m.closed}
                </small>
                {run.review !== undefined && (
                  <SessionReviewSummary review={run.review} messages={m} />
                )}
                <VersionMismatch messages={m} run={run} />
              </button>
            </li>
          ))}
        </ul>
        <div className="actions">
          <button
            disabled={state.moreBusy}
            onClick={() => {
              void controller.newest();
            }}
          >
            {m.newest}
          </button>
          <button
            disabled={state.next === null || state.moreBusy}
            onClick={() => {
              void controller.more();
            }}
          >
            {m.more}
          </button>
        </div>
      </aside>
      <div className="session-detail">
        <header className="session-detail-header">
          <button
            className="session-back"
            onClick={() => {
              void controller.select(null);
            }}
          >
            {m.back}
          </button>
          <h2>{selected?.studentDisplayName ?? m.conversation}</h2>
          <p>{selected?.projectDisplayName}</p>
          <VersionMismatch messages={m} run={selected} />
          <CreditNotice events={state.events} messages={m} />
          <SelectedClosure controller={controller} locale={locale} selected={selected} />
          {controller.exportClient && state.runId !== null && (
            <SessionExportPanel
              key={state.runId}
              client={controller.exportClient}
              locale={locale}
              classId={state.classId}
              runId={state.runId}
            />
          )}
          {context?.eventType === "project-context" && (
            <p className="project-context">
              {[context.cwd, context.branch, context.repositoryUrl].filter(Boolean).join(" · ")}
            </p>
          )}
          <p role="status" className={`connection-${state.connection}`}>
            {m[state.connection]}
            {state.catchingUp ? ` · ${m.catchingUp}` : ""}
          </p>
          <p className="muted">{m.freshness}</p>
        </header>
        {state.runId === null ? (
          <p className="empty-state">{m.choose}</p>
        ) : (
          <>
            <nav className="detail-tabs" aria-label={m.conversation}>
              <button
                aria-pressed={tab === "conversation"}
                onClick={() => {
                  setTab("conversation");
                }}
              >
                {m.conversation}
              </button>
              <button
                aria-pressed={tab === "evaluation"}
                onClick={() => {
                  setTab("evaluation");
                  void controller.openEvaluation();
                }}
              >
                {m.evaluation}
              </button>
            </nav>
            <div hidden={tab !== "conversation"}>
              <div
                className="conversation-scroll"
                ref={scroll}
                tabIndex={0}
                aria-label={m.conversation}
                onScroll={(event) => {
                  const element = event.currentTarget;
                  follow.current =
                    element.scrollHeight - element.scrollTop - element.clientHeight < 48;
                  if (follow.current) setUnread(false);
                }}
              >
                {state.events.length === 0 && <p>{m.nothing}</p>}
                {conversationToolGroups(conversationHistory(state.events)).map(
                  ({ event, result }) => (
                    <div
                      key={event.eventId}
                      className={
                        event.eventType === "tool-started" ? "conversation-tool-group" : undefined
                      }
                    >
                      <ConversationEvent event={event} messages={m} />
                      {result !== undefined && <ConversationEvent event={result} messages={m} />}
                      {event.eventType === "turn-ended" && (
                        <TurnSummary
                          events={state.events}
                          messageId={event.messageId}
                          messages={m}
                        />
                      )}
                    </div>
                  ),
                )}
              </div>
              {unread && (
                <button
                  className="follow-latest"
                  onClick={() => {
                    follow.current = true;
                    setUnread(false);
                    if (scroll.current !== null)
                      scroll.current.scrollTop = scroll.current.scrollHeight;
                  }}
                >
                  {m.latest}
                </button>
              )}
              <details className="session-diagnostics">
                <summary>{m.diagnostics}</summary>
                <ModelCallsPanel
                  key={state.runId}
                  client={controller.exportClient}
                  locale={locale}
                  runId={state.runId}
                />
                <p>{m.diagnosticsHelp}</p>
                <pre>
                  {JSON.stringify(
                    {
                      runId: state.runId,
                      events: state.events.filter(
                        (event) =>
                          event.eventType !== "student-message" &&
                          event.eventType !== "assistant-message",
                      ),
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
              {controller.notice !== undefined && (
                <NoticePanel controller={controller.notice} messages={m} />
              )}
            </div>
            <div hidden={tab !== "evaluation"}>
              {review !== undefined && (
                <EvaluationReview locale={locale} state={review.state} controller={review} />
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
