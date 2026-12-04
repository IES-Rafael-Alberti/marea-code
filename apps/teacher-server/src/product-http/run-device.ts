import { RUN_DEVICE_HEADER, RUN_TAKE_OVER_HEADER, RunDeviceIdSchema } from "@marea/protocol";

import type { RunDevice } from "../sessions/contracts.js";

/** The computer a request says it comes from; older clients and unusable names say nothing. */
export function runDevice(request: Request): RunDevice | undefined {
  const id = RunDeviceIdSchema.safeParse(request.headers.get(RUN_DEVICE_HEADER)).data;
  return id === undefined
    ? undefined
    : { id, takesOver: request.headers.get(RUN_TAKE_OVER_HEADER) === "1" };
}
