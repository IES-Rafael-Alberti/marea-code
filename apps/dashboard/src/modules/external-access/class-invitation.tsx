import { translate } from "@marea/i18n";
import {
  ClassInvitationCapacitySchema,
  RequestIdSchema,
  type ClassInvitationRequest,
  type ClassInvitationResponse,
  type RequestId,
} from "@marea/protocol";
import { useEffect, useState } from "react";

import { browserRandomUUID } from "../../browser-random-uuid.js";
import type { DashboardLocale } from "../../messages.js";
import type { DashboardFetch } from "../active-runs/active-runs-client.boundary.js";
import { classInvitation } from "./class-invitation-client.boundary.js";
import { classInvitationMessages } from "./messages.js";
import "./external-access.css";

/** A suggestion for a new code: a large class, easy to raise later. */
const DEFAULT_CAPACITY = "30";

function requestId(): RequestId {
  return RequestIdSchema.parse(`class-invitation:${browserRandomUUID()}`);
}

type Sized = Exclude<
  ClassInvitationRequest["kind"],
  "class-invitation-query" | "class-invitation-disable"
>;

/**
 * The one code students of the selected class use to create their own accounts, with how many
 * of the allowed sign-ups it has given. The teacher creates it, allows more sign-ups, replaces it
 * with a new one or disables it; replacing and disabling stop the old code at once.
 */
export function ClassInvitationView({
  fetchRequest,
  locale,
  classId,
}: {
  readonly fetchRequest: DashboardFetch;
  readonly locale: DashboardLocale;
  readonly classId: string | null;
}) {
  const m = classInvitationMessages(locale);
  const [state, setState] = useState<ClassInvitationResponse | null>(null);
  /** The last failure, shown until the next attempt; only server failures offer a reload. */
  const [problem, setProblem] = useState<"error" | "conflict" | "capacity" | "below" | null>(null);
  // A selected class starts loading at once; announce it before the first answer.
  const [busy, setBusy] = useState(true);
  const [saved, setSaved] = useState(false);
  const [missing, setMissing] = useState(false);
  const [capacity, setCapacity] = useState(DEFAULT_CAPACITY);
  const [attempt, setAttempt] = useState(0);
  const show = (value: ClassInvitationResponse) => {
    setState(value);
    setCapacity(String(value.invitation?.capacity ?? DEFAULT_CAPACITY));
  };
  useEffect(() => {
    if (classId === null) return;
    const controller = new AbortController();
    setState(null);
    setProblem(null);
    setSaved(false);
    setMissing(false);
    setBusy(true);
    void classInvitation(
      fetchRequest,
      { kind: "class-invitation-query", protocolVersion: "0.1", requestId: requestId(), classId },
      controller.signal,
    ).then((result) => {
      if (controller.signal.aborted) return;
      if (result.ok) show(result.value);
      // An older server offers no class codes: the block is left out.
      else if (result.reason === "missing") setMissing(true);
      else setProblem("error");
      setBusy(false);
    });
    return () => {
      controller.abort();
    };
  }, [fetchRequest, classId, attempt]);
  if (classId === null || missing) return null;
  const used = state?.invitation?.used ?? 0;
  const send = (request: ClassInvitationRequest) => {
    setBusy(true);
    setSaved(false);
    setProblem(null);
    void classInvitation(fetchRequest, request, new AbortController().signal).then((result) => {
      if (result.ok) {
        show(result.value);
        setSaved(true);
      } else setProblem(result.reason === "conflict" ? "conflict" : "error");
      setBusy(false);
    });
  };
  const envelope = { protocolVersion: "0.1", classId } as const;
  const change = (kind: Sized, confirmation?: string) => {
    const allowed = ClassInvitationCapacitySchema.safeParse(Number(capacity));
    if (!allowed.success) setProblem("capacity");
    else if (kind === "class-invitation-capacity" && allowed.data < used) setProblem("below");
    else if (confirmation === undefined || window.confirm(confirmation))
      send({ kind, ...envelope, requestId: requestId(), capacity: allowed.data });
  };
  const disable = () => {
    if (window.confirm(m.disableConfirm))
      send({ kind: "class-invitation-disable", ...envelope, requestId: requestId() });
  };
  const capacityField = (minimum: number) => (
    <label>
      {m.capacity}
      <input
        type="number"
        inputMode="numeric"
        min={minimum}
        max={1000}
        required
        value={capacity}
        onChange={(event) => {
          setCapacity(event.target.value);
          setSaved(false);
        }}
      />
    </label>
  );
  const invitation = state?.invitation ?? null;
  return (
    <section className="dashboard-module class-invitation" aria-busy={busy}>
      <h2>{m.title}</h2>
      <p>{m.intro(translate("student.auth.enroll", locale))}</p>
      {state === null ? (
        problem === null && <p>{m.loading}</p>
      ) : !state.available ? (
        <p>{m.unavailable}</p>
      ) : invitation === null ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            change("class-invitation-create");
          }}
        >
          <p>{m.none}</p>
          <fieldset disabled={busy}>
            {capacityField(1)}
            <button type="submit">{m.create}</button>
          </fieldset>
        </form>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            change("class-invitation-capacity");
          }}
        >
          <p className="class-invitation-code">
            <code>{invitation.code}</code>
          </p>
          <p>{m.usage(invitation.used, invitation.capacity)}</p>
          {invitation.used === invitation.capacity && <p>{m.full}</p>}
          <fieldset disabled={busy}>
            {capacityField(Math.max(1, invitation.used))}
            <button type="submit">{m.raise}</button>
            <button
              type="button"
              onClick={() => {
                change("class-invitation-rotate", m.rotateConfirm);
              }}
            >
              {m.rotate}
            </button>
            <button type="button" onClick={disable}>
              {m.disable}
            </button>
          </fieldset>
        </form>
      )}
      {problem === "capacity" || problem === "below" ? (
        <p role="alert">{problem === "capacity" ? m.invalidCapacity : m.belowUsed(used)}</p>
      ) : problem !== null ? (
        <p role="alert">
          {problem === "conflict" ? m.conflict : m.error}{" "}
          <button
            type="button"
            onClick={() => {
              setAttempt(attempt + 1);
            }}
          >
            {m.reload}
          </button>
        </p>
      ) : (
        saved && <p role="status">{m.saved}</p>
      )}
    </section>
  );
}
