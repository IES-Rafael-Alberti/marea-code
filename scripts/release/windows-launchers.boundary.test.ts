import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const spawned = vi.hoisted(() => {
  const state: { status: number | null; calls: unknown[][] } = { status: 0, calls: [] };
  return state;
});
vi.mock("node:child_process", () => ({
  spawnSync: (...args: unknown[]) => {
    spawned.calls.push(args);
    return { status: spawned.status };
  },
}));
import {
  legacyPowershellLaunchers,
  legacyWindowsCommand,
  windowsLauncher,
} from "./preview-launchers.js";
import {
  handOverWindowsLaunchers,
  refreshWindowsLaunchers,
  repairWindowsLaunchers,
} from "./windows-launchers.boundary.js";

const platform = Object.getOwnPropertyDescriptor(process, "platform");
const roots: string[] = [];
beforeEach(() => {
  Object.defineProperty(process, "platform", { value: "win32" });
});
afterEach(() => {
  if (platform) Object.defineProperty(process, "platform", platform);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function legacyInstallation(selected: "student" | "server", name: string, shape = 3): string {
  const root = mkdtempSync(join(tmpdir(), "marea-windows-launchers-"));
  roots.push(root);
  mkdirSync(join(root, "programs"));
  mkdirSync(join(root, "bin"));
  writeFileSync(
    join(root, "programs", "active.json"),
    JSON.stringify({ current: `${selected}-0.1.0-preview.2`, previous: null }),
  );
  writeFileSync(join(root, "bin", `${name}.cmd`), legacyWindowsCommand(selected));
  writeFileSync(
    join(root, "bin", `${name}.ps1`),
    legacyPowershellLaunchers(root, selected)[shape] ?? "",
  );
  return root;
}

it.each([
  ["student", "marea"],
  ["server", "marea-teacher"],
] as const)(
  "migrates an installed %s launcher folder to the command launcher without PowerShell",
  (selected, name) => {
    const root = legacyInstallation(selected, name);
    refreshWindowsLaunchers(root, selected);
    expect(readdirSync(join(root, "bin"))).toEqual([`${name}.cmd`]);
    expect(readFileSync(join(root, "bin", `${name}.cmd`), "utf8")).toBe(windowsLauncher(selected));
    expect(statSync(join(root, "bin", `${name}.cmd`)).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(root, "programs", "active.txt"), "utf8")).toBe(
      `${selected}-0.1.0-preview.2\r\n`,
    );
  },
);

it("follows active.json, leaves current files untouched and never blocks a start", () => {
  const errors = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const root = legacyInstallation("student", "marea");
  refreshWindowsLaunchers(root, "student");
  const launcher = join(root, "bin", "marea.cmd");
  const pointer = join(root, "programs", "active.txt");
  writeFileSync(launcher, windowsLauncher("student"));
  writeFileSync(pointer, "student-0.1.0-preview.2\r\n");
  const unchanged = [statSync(launcher).ino, statSync(pointer).ino];
  refreshWindowsLaunchers(root, "student");
  expect([statSync(launcher).ino, statSync(pointer).ino]).toEqual(unchanged);
  writeFileSync(
    join(root, "programs", "active.json"),
    JSON.stringify({ current: "student-0.1.0-preview.3", previous: "student-0.1.0-preview.2" }),
  );
  refreshWindowsLaunchers(root, "student");
  expect(readFileSync(pointer, "utf8")).toBe("student-0.1.0-preview.3\r\n");
  rmSync(join(root, "programs", "active.json"));
  refreshWindowsLaunchers(root, "student");
  expect(readFileSync(pointer, "utf8")).toBe("student-0.1.0-preview.3\r\n");
  expect(errors).not.toHaveBeenCalled();
  rmSync(join(root, "bin"), { recursive: true });
  expect(() => {
    refreshWindowsLaunchers(root, "student");
  }).not.toThrow();
  expect(readdirSync(root).sort()).toEqual(["programs"]);
  expect(errors).toHaveBeenCalledExactlyOnceWith(
    `No se ha podido actualizar el lanzador de Marea en ${join(root, "bin")}. Marea se inicia igualmente y lo reintentará la próxima vez.\n`,
  );
  errors.mockRestore();
});

it("replaces the legacy launcher even before any release is active", () => {
  const root = legacyInstallation("student", "marea");
  rmSync(join(root, "programs", "active.json"));
  refreshWindowsLaunchers(root, "student");
  expect(readdirSync(join(root, "bin"))).toEqual(["marea.cmd"]);
  expect(readdirSync(join(root, "programs"))).toEqual([]);
});

it("leaves POSIX installations, whose launcher reads active.json, untouched", () => {
  if (platform) Object.defineProperty(process, "platform", platform);
  Object.defineProperty(process, "platform", { value: "linux" });
  const root = legacyInstallation("student", "marea");
  refreshWindowsLaunchers(root, "student");
  expect(readdirSync(join(root, "bin")).sort()).toEqual(["marea.cmd", "marea.ps1"]);
  expect(readdirSync(join(root, "programs"))).toEqual(["active.json"]);
});

it.each([0, 1, 2, 3])("recognizes the released PowerShell launcher shape %s", (shape) => {
  const root = legacyInstallation("student", "marea", shape);
  refreshWindowsLaunchers(root, "student");
  expect(readdirSync(join(root, "bin"))).toEqual(["marea.cmd"]);
});

/** The current launcher with one line a teacher might add, its first line unchanged. */
const editedLauncher = (selected: string) =>
  windowsLauncher(selected).replace(
    "setlocal DisableDelayedExpansion\r\n",
    "setlocal DisableDelayedExpansion\r\nset MAREA_CUSTOM=1\r\n",
  );

const notice = (root: string, program: string) =>
  `Marea no ha cambiado los lanzadores de ${join(root, "bin")} porque se han modificado a mano. Para sustituirlos por el lanzador que no necesita PowerShell, ejecuta:\n${program} repair-launcher\n`;

it.each([
  ["marea.cmd", "@echo off\r\necho my own launcher\r\n"],
  ["marea.cmd", editedLauncher("student")],
  ["marea.ps1", "Write-Host 'my own launcher'\r\n"],
  ["marea.ps1", "undefined launcher\r\n"],
  ["marea.ps1", legacyPowershellLaunchers("C:\\other", "student")[3] ?? ""],
])("keeps and reports a hand-edited %s", (file, content) => {
  const errors = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const root = legacyInstallation("student", "marea");
  writeFileSync(join(root, "bin", file), content);
  const before = readdirSync(join(root, "bin")).map((name) =>
    readFileSync(join(root, "bin", name), "utf8"),
  );
  refreshWindowsLaunchers(root, "student");
  expect(
    readdirSync(join(root, "bin")).map((name) => readFileSync(join(root, "bin", name), "utf8")),
  ).toEqual(before);
  expect(readFileSync(join(root, "programs", "active.txt"), "utf8")).toBe(
    "student-0.1.0-preview.2\r\n",
  );
  expect(errors).toHaveBeenCalledExactlyOnceWith(
    notice(
      root,
      `"${join(root, "programs", "student-0.1.0-preview.2", "marea-install.exe")}" preview run student --root "${root}" --`,
    ),
  );
  errors.mockRestore();
});

it("repairs hand-edited launchers only when asked, and then keeps them current", () => {
  const errors = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  const output = vi.spyOn(process.stdout, "write").mockReturnValue(true);
  const root = legacyInstallation("server", "marea-teacher");
  rmSync(join(root, "programs", "active.json"));
  const command = join(root, "bin", "marea-teacher.cmd");
  writeFileSync(command, editedLauncher("server"));
  expect(refreshWindowsLaunchers(root, "server")).toBe(false);
  expect(errors).toHaveBeenCalledExactlyOnceWith(notice(root, "marea-teacher.cmd"));
  expect(readFileSync(command, "utf8")).toBe(editedLauncher("server"));
  repairWindowsLaunchers(root, "server");
  expect(readdirSync(join(root, "bin"))).toEqual(["marea-teacher.cmd"]);
  expect(readFileSync(command, "utf8")).toBe(windowsLauncher("server"));
  expect(output).toHaveBeenCalledExactlyOnceWith(
    "Lanzador preparado. Ya puedes escribir marea-teacher.\n",
  );
  expect(process.exitCode).toBeUndefined();
  expect(refreshWindowsLaunchers(root, "server")).toBe(true);
  expect(errors).toHaveBeenCalledOnce();
  rmSync(join(root, "bin"), { recursive: true });
  repairWindowsLaunchers(root, "server");
  expect(process.exitCode).toBe(1);
  expect(output).toHaveBeenCalledOnce();
  process.exitCode = undefined;
  if (platform) Object.defineProperty(process, "platform", platform);
  Object.defineProperty(process, "platform", { value: "linux" });
  repairWindowsLaunchers(root, "student");
  expect(output).toHaveBeenLastCalledWith("Lanzador preparado. Ya puedes escribir marea.\n");
  errors.mockRestore();
  output.mockRestore();
});

it("hands the launchers over to the release an update activated", () => {
  const errors = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  spawned.calls = [];
  spawned.status = 0;
  handOverWindowsLaunchers("C:\\root", "C:\\root\\programs\\server-2", "server");
  expect(spawned.calls).toEqual([
    [
      join("C:\\root\\programs\\server-2", "marea-install.exe"),
      ["preview", "run", "server", "--root", "C:\\root", "--", "--version"],
      { stdio: ["ignore", "ignore", "inherit"], timeout: 120_000, windowsHide: true },
    ],
  ]);
  expect(errors).not.toHaveBeenCalled();
  for (const status of [1, null]) {
    spawned.status = status;
    handOverWindowsLaunchers("C:\\root", "C:\\release", "student");
  }
  expect(errors.mock.calls).toEqual(
    Array.from({ length: 2 }, () => [
      "La actualización se ha instalado, pero no se ha podido preparar el lanzador. Si marea no se abre, escribe marea.cmd una vez.\n",
    ]),
  );
  if (platform) Object.defineProperty(process, "platform", platform);
  Object.defineProperty(process, "platform", { value: "darwin" });
  spawned.calls = [];
  handOverWindowsLaunchers("/root", "/release", "student");
  expect(spawned.calls).toEqual([]);
  errors.mockRestore();
});
