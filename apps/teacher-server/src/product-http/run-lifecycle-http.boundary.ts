import {
  CloseRunRequestSchema,
  CONTEXT_BUDGET_HEADER,
  OpenRunRequestSchema,
  RenewRunLeaseRequestSchema,
  SOCRATIC_GATE_HEADER,
} from "@marea/protocol";

import type { StudentRouteDependencies } from "./classroom-http.boundary.js";
import { jsonResponse } from "./response.js";
import { runDevice } from "./run-device.js";

/** A student opens a run, keeps its lease and closes it; each request may name its computer. */
export function registerRunLifecycleRoutes({
  app,
  policy,
  parseJson,
  safeOperation,
  bearer,
  services,
}: StudentRouteDependencies<"identity" | "runs">): void {
  app.post("/v1/runs/open", policy, async (context) => {
    const parsed = await parseJson(context.req.raw, OpenRunRequestSchema);
    if (!parsed.ok) return parsed.response;
    return safeOperation(parsed.value.requestId, async () => {
      const session = services.identity.authenticate(bearer(context.req.raw));
      await services.runs.prepare?.(session.identity, parsed.value);
      return jsonResponse(
        services.runs.open(
          session.identity,
          parsed.value,
          context.req.header(SOCRATIC_GATE_HEADER) === "1",
          context.req.header(CONTEXT_BUDGET_HEADER) === "1",
          runDevice(context.req.raw),
        ),
        201,
      );
    });
  });

  app.post("/v1/runs/lease-renew", policy, async (context) => {
    const parsed = await parseJson(context.req.raw, RenewRunLeaseRequestSchema);
    if (!parsed.ok) return parsed.response;
    return safeOperation(parsed.value.requestId, () => {
      const token = bearer(context.req.raw);
      const session = services.identity.authenticate(token);
      const renewed = services.runs.renew(
        session.identity,
        parsed.value,
        runDevice(context.req.raw),
      );
      // Only after the renewal succeeded: a refused run never keeps the student signed in.
      services.identity.extendForRunActivity(token, parsed.value.runId);
      return jsonResponse(renewed);
    });
  });

  app.post("/v1/runs/close", policy, async (context) => {
    const parsed = await parseJson(context.req.raw, CloseRunRequestSchema);
    if (!parsed.ok) return parsed.response;
    return safeOperation(parsed.value.requestId, () => {
      const token = bearer(context.req.raw);
      if (parsed.value.runId !== undefined) {
        const session = services.identity.authenticate(token);
        return jsonResponse(
          services.runs.closeAuthenticated(
            session.identity,
            parsed.value,
            runDevice(context.req.raw),
          ),
        );
      }
      return jsonResponse(services.runs.close(token, parsed.value.requestId, parsed.value.reason));
    });
  });
}
