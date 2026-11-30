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
import { legacyWindowsCommand, windowsLauncher } from "./preview-launchers.js";
import { refreshWindowsLaunchers } from "./windows-launchers.boundary.js";

const platform = Object.getOwnPropertyDescriptor(process, "platform");
const roots: string[] = [];
beforeEach(() => {
  Object.defineProperty(process, "platform", { value: "win32" });
});
afterEach(() => {
  if (platform) Object.defineProperty(process, "platform", platform);
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function legacyInstallation(selected: "student" | "server", name: string): string {
  const root = mkdtempSync(join(tmpdir(), "marea-windows-launchers-"));
  roots.push(root);
  mkdirSync(join(root, "programs"));
  mkdirSync(join(root, "bin"));
  writeFileSync(
    join(root, "programs", "active.json"),
    JSON.stringify({ current: `${selected}-0.1.0-preview.2`, previous: null }),
  );
  writeFileSync(join(root, "bin", `${name}.cmd`), legacyWindowsCommand(selected));
  writeFileSync(join(root, "bin", `${name}.ps1`), "legacy PowerShell launcher");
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
