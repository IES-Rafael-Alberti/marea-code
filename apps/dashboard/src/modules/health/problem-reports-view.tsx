import type { ProblemReportListItem } from "@marea/protocol";
import type { DashboardLocale } from "../../messages.js";
import type { BundleStatus, ProblemReportsState } from "./problem-reports-controller.js";
import { problemReportsMessages } from "./problem-reports-messages.js";
import "../usage-health.css";

export interface ProblemReportsActions {
  selectDay(day: string): void;
  setMessage(message: string): void;
  refresh(): void;
  downloadReport(reportId: string): void;
  downloadBundle(): void;
}

/** The administrators' problem reports of a day and the day's bundle; nothing for anyone else. */
export function ProblemReportsView({
  locale,
  state,
  day,
  message,
  bundle,
  actions,
}: {
  readonly locale: DashboardLocale;
  readonly state: ProblemReportsState;
  readonly day: string | undefined;
  readonly message: string;
  readonly bundle: BundleStatus;
  readonly actions: ProblemReportsActions;
}) {
  if (state.status === "hidden") return null;
  const m = problemReportsMessages(locale);
  const time = (value: string) => (
    <time dateTime={value}>
      {new Intl.DateTimeFormat(locale, { timeStyle: "medium" }).format(new Date(value))}
    </time>
  );
  const row = (report: ProblemReportListItem) => (
    <tr key={report.reportId}>
      <td>{time(report.receivedAt)}</td>
      <td>{report.studentName ?? m.unidentified}</td>
      <td>{`${report.message ?? m.noMessage}${report.messageTruncated ? "…" : ""}`}</td>
      <td>{report.clientVersion ?? "—"}</td>
      <td>{report.clientPlatform ?? "—"}</td>
      <td>
        <button
          type="button"
          onClick={() => {
            actions.downloadReport(report.reportId);
          }}
        >
          {m.downloadOne}
        </button>
      </td>
    </tr>
  );
  return (
    <section className="class-projection" aria-label={m.title}>
      <h2>{m.title}</h2>
      <p>{m.note}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          actions.refresh();
        }}
      >
        <label>
          {m.day}
          <input
            type="date"
            value={day ?? ""}
            required
            onChange={(event) => {
              actions.selectDay(event.currentTarget.value);
            }}
          />
        </label>
        <button type="submit">{m.refresh}</button>
      </form>
      <div role="status" aria-live="polite" aria-atomic="true">
        {state.status === "ready" ? (
          <p>{m.zone.replace("{zone}", state.response.zone)}</p>
        ) : (
          <p>{state.status === "loading" ? m.loading : m.error}</p>
        )}
      </div>
      {state.status === "ready" &&
        (state.response.reports.length === 0 ? (
          <p>{m.empty}</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th scope="col">{m.received}</th>
                <th scope="col">{m.student}</th>
                <th scope="col">{m.message}</th>
                <th scope="col">{m.version}</th>
                <th scope="col">{m.platform}</th>
                <th scope="col">{m.downloadOne}</th>
              </tr>
            </thead>
            <tbody>{state.response.reports.map(row)}</tbody>
          </table>
        ))}
      <h3>{m.bundleTitle}</h3>
      <p>{m.bundleNote}</p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          actions.downloadBundle();
        }}
      >
        <label>
          {m.bundleMessage}
          <textarea
            value={message}
            maxLength={16_384}
            onChange={(event) => {
              actions.setMessage(event.currentTarget.value);
            }}
          />
        </label>
        <button type="submit" disabled={bundle === "busy"}>
          {m.download}
        </button>
      </form>
      {bundle !== "idle" && (
        <p role={bundle === "failed" || bundle === "conflict" ? "alert" : "status"}>{m[bundle]}</p>
      )}
    </section>
  );
}
