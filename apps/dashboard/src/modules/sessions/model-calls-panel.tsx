import { useState } from "react";
import type { ModelCall } from "@marea/protocol";
import type { DashboardLocale } from "../../messages.js";
import type { SessionExportClient } from "./export-client.boundary.js";
import { sessionTime } from "./session-time.js";
import { sessionsMessages } from "./sessions-messages.js";

/** Who answered each model call of a session. Asked for on demand: most visits never need it. */
export function ModelCallsPanel({
  client,
  locale,
  runId,
}: {
  readonly client: SessionExportClient | undefined;
  readonly locale: DashboardLocale;
  readonly runId: string;
}) {
  const m = sessionsMessages(locale).modelCalls;
  const [status, setStatus] = useState<"idle" | "busy" | "error">("idle");
  const [calls, setCalls] = useState<readonly ModelCall[] | null>(null);
  if (client === undefined) return null;
  const load = async () => {
    setStatus("busy");
    try {
      setCalls(await client.modelCalls(runId, new AbortController().signal));
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  };
  return (
    <section className="model-calls">
      <h3>{m.title}</h3>
      <p>{m.help}</p>
      <button type="button" disabled={status === "busy"} onClick={() => void load()}>
        {calls === null ? m.show : m.refresh}
      </button>
      {status !== "idle" && <p role={status === "error" ? "alert" : "status"}>{m[status]}</p>}
      {calls?.length === 0 && <p>{m.none}</p>}
      {calls !== null && calls.length > 0 && (
        <div className="class-projection-table" tabIndex={0} role="group" aria-label={m.title}>
          <table>
            <thead>
              <tr>
                {m.columns.map((column) => (
                  <th key={column} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {calls.map((call) => (
                <tr key={call.id}>
                  <td>
                    <time dateTime={call.startedAt}>{sessionTime(call.startedAt, locale)}</time>
                  </td>
                  <td>{m.purpose[call.purpose]}</td>
                  <td>{call.servedBy ?? m.unknown}</td>
                  <td>{call.servedModel ?? m.unknown}</td>
                  <td>{call.finishReason === null ? m.unknown : m.finish[call.finishReason]}</td>
                  <td>{call.inputTokens ?? m.unknown}</td>
                  <td>{call.outputTokens ?? m.unknown}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
