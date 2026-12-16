import type { Hono, MiddlewareHandler } from "hono";
import {
  CLASS_INVITATION_PATH,
  ClassInvitationRequestSchema,
  type RequestId,
} from "@marea/protocol";
import type * as z from "zod";

import type { ClassInvitationService } from "../class-invitations/service.js";
import type { AuthenticatedIdentity } from "../identity/contracts.js";
import type { ParseResult } from "./request-json.boundary.js";
import { jsonResponse } from "./response.js";

/** The class teacher's view and changes of the class invitation code. */
export function registerClassInvitationRoutes(options: {
  readonly app: Hono;
  readonly mutationPolicy: MiddlewareHandler;
  readonly parseJson: <T>(request: Request, schema: z.ZodType<T>) => Promise<ParseResult<T>>;
  readonly safeOperation: (
    requestId: RequestId,
    operation: () => Response | Promise<Response>,
  ) => Promise<Response>;
  readonly teacher: (request: Request) => AuthenticatedIdentity;
  readonly service: Pick<ClassInvitationService, "execute"> | undefined;
}): void {
  const { service } = options;
  if (service === undefined) return;
  options.app.post(CLASS_INVITATION_PATH, options.mutationPolicy, async (context) => {
    const parsed = await options.parseJson(context.req.raw, ClassInvitationRequestSchema);
    if (!parsed.ok) return parsed.response;
    return options.safeOperation(parsed.value.requestId, () =>
      jsonResponse(service.execute(options.teacher(context.req.raw), parsed.value)),
    );
  });
}
