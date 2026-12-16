import {
  CLASS_INVITATION_PATH,
  ClassInvitationRequestSchema,
  ClassInvitationResponseSchema,
  type ClassInvitationRequest,
  type ClassInvitationResponse,
} from "@marea/protocol";

import { readBoundedJson } from "../../bounded-json.boundary.js";
import { dashboardPost } from "../../dashboard-post.js";
import type { DashboardFetch } from "../active-runs/active-runs-client.boundary.js";

const MAX_CLASS_INVITATION_BYTES = 4_096;

export type ClassInvitationOutcome =
  | { readonly ok: true; readonly value: ClassInvitationResponse }
  | { readonly ok: false; readonly reason: "missing" | "conflict" | "error" };

/** A server without class codes has no such endpoint; a refused change answers 409. */
export async function classInvitation(
  fetchRequest: DashboardFetch,
  request: ClassInvitationRequest,
  signal: AbortSignal,
): Promise<ClassInvitationOutcome> {
  const body = ClassInvitationRequestSchema.parse(request);
  try {
    const response = await fetchRequest(CLASS_INVITATION_PATH, dashboardPost(body, signal));
    if (!response.ok) {
      await response.body?.cancel();
      return {
        ok: false,
        reason:
          response.status === 404 ? "missing" : response.status === 409 ? "conflict" : "error",
      };
    }
    // Stryker disable next-line ConditionalExpression: reading a missing body throws, which is caught as an error too.
    if (response.body === null) return { ok: false, reason: "error" };
    const value = ClassInvitationResponseSchema.parse(
      await readBoundedJson(response.body, MAX_CLASS_INVITATION_BYTES),
    );
    return value.requestId === body.requestId && value.classId === body.classId
      ? { ok: true, value }
      : { ok: false, reason: "error" };
  } catch {
    return { ok: false, reason: "error" };
  }
}
