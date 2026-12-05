import {
  CURRENT_PROTOCOL_VERSION,
  type ClassBootstrapResponse,
  type RunId,
  type SessionToken,
} from "@marea/protocol";

import type { IdSource, OpenSession, StoredRun, StudentInterface } from "./contracts.js";
import type { StudentHistoryServer } from "./http-history.boundary.js";

export interface OpenSessionChoiceOptions {
  readonly history?: Pick<StudentHistoryServer, "readRun"> | undefined;
  readonly ids: IdSource;
  readonly studentInterface: StudentInterface;
}

/** The session of this project that was left open here, on the server, or both. */
export function leftOpenRun(
  projectDisplayName: string,
  pending: StoredRun | null,
  activeRun: ClassBootstrapResponse["activeRun"],
) {
  const local =
    pending !== null &&
    pending.projectDisplayName === projectDisplayName &&
    (pending.phase === "active" || pending.phase === "opening")
      ? pending
      : null;
  if (local?.phase === "opening" && local.openIntent.kind === "resume" && local.runId === null) {
    throw new Error("The pending run resume has no server identifier.");
  }
  const serverRunId = activeRun?.projectDisplayName === projectDisplayName ? activeRun.runId : null;
  return { local, runId: local?.runId ?? serverRunId, serverRunId };
}

/** When the session left open began, or null when it is no longer open or the server cannot say. */
async function openedAt(
  history: Pick<StudentHistoryServer, "readRun">,
  ids: IdSource,
  token: SessionToken,
  runId: RunId,
): Promise<string | null> {
  const page = await history
    .readRun(token, {
      kind: "run-history-query",
      protocolVersion: CURRENT_PROTOCOL_VERSION,
      requestId: ids.request(),
      runId,
      afterSequence: 0,
      limit: 1,
    })
    // The question is a courtesy: opening the session says what is really wrong.
    .catch(() => undefined);
  const moments = page?.state === "active" ? page.events.map((event) => event.occurredAt) : [];
  return moments[0] ?? null;
}

/** Whether the student prefers a new session to the one they left open in this project. */
export async function prefersNewSession(
  options: OpenSessionChoiceOptions,
  token: SessionToken,
  session: Omit<OpenSession, "openedAt"> & { readonly runId: RunId },
): Promise<boolean> {
  const { history, ids, studentInterface } = options;
  const choose = studentInterface.chooseSession?.bind(studentInterface);
  if (choose === undefined || history === undefined) return false;
  const opened = await openedAt(history, ids, token, session.runId);
  if (opened === null) return false;
  const { projectDisplayName } = session;
  return (await choose({ projectDisplayName, openedAt: opened })) === "new";
}
