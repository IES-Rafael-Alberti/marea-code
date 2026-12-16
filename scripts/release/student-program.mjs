import process from "node:process";
import { programRole, unknownProgramMessage } from "./program-role.ts";

// One student executable published as `marea` and `marea-install`. Each literal import keeps the
// other program's modules from being evaluated.
const role = programRole("student", process.execPath);
if (role === "marea") await import("../../apps/student/src/marea-entry.boundary.ts");
else if (role === "marea-install") await import("./install.mjs");
else {
  process.stderr.write(unknownProgramMessage("student", process.execPath));
  process.exitCode = 2;
}
