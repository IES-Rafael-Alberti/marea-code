import { expect, it } from "vitest";
import { PROGRAM_NAMES, programName, programRole, unknownProgramMessage } from "./program-role.js";

it("publishes each component's executable under the names released installers start", () => {
  expect(PROGRAM_NAMES).toEqual({
    student: ["marea", "marea-install"],
    server: ["marea-teacher", "marea-admin", "marea-operations", "marea-install"],
  });
});

it("reads the program name from the executable's own path on every platform", () => {
  expect(programName("/home/ana/.marea-preview/student/programs/student-1/marea")).toBe("marea");
  expect(programName("C:\\Users\\Ana\\programs\\server-1\\MAREA-Install.EXE")).toBe(
    "marea-install",
  );
  expect(programName("C:/Users/Ana/Temp/marea-123/marea-install.exe")).toBe("marea-install");
  // Only a final `.exe` is the Windows suffix.
  expect(programName("/tmp/marea.exe.old")).toBe("marea.exe.old");
  expect(programName("/tmp/mareaxexe")).toBe("mareaxexe");
  expect(programName("/tmp/marea-teacher")).toBe("marea-teacher");
});

it("selects the role of a copy from its file name within its own component", () => {
  for (const name of PROGRAM_NAMES.student)
    expect(programRole("student", `/release/${name}`)).toBe(name);
  for (const name of PROGRAM_NAMES.server)
    expect(programRole("server", `C:\\release\\${name}.exe`)).toBe(name);
  expect(programRole("student", "/release/marea-teacher")).toBeUndefined();
  expect(programRole("server", "/release/marea")).toBeUndefined();
  expect(programRole("student", "/release/marea-installer")).toBeUndefined();
  expect(programRole("student", "/$bunfs/root/student-program")).toBeUndefined();
});

it("tells someone running a renamed copy which names work", () => {
  expect(unknownProgramMessage("student", "/Downloads/Marea (1).exe")).toBe(
    "Marea no reconoce el nombre de este programa (marea (1)). Usa uno de estos nombres: marea, marea-install.\n",
  );
  expect(unknownProgramMessage("server", "/srv/teacher")).toBe(
    "Marea no reconoce el nombre de este programa (teacher). Usa uno de estos nombres: marea-teacher, marea-admin, marea-operations, marea-install.\n",
  );
});
