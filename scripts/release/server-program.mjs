import process from "node:process";
import { programRole, unknownProgramMessage } from "./program-role.ts";

// One server executable published as `marea-teacher`, `marea-admin`, `marea-operations` and
// `marea-install`. Each literal import keeps the other programs' modules from being evaluated.
const role = programRole("server", process.execPath);
if (role === "marea-teacher") await import("../../apps/teacher-server/teacher-host-entry.ts");
else if (role === "marea-admin") await import("../../apps/teacher-server/cli-entry.ts");
else if (role === "marea-operations") await import("../../apps/teacher-server/operations-entry.ts");
else if (role === "marea-install") await import("./install.mjs");
else {
  process.stderr.write(unknownProgramMessage("server", process.execPath));
  process.exitCode = 2;
}
