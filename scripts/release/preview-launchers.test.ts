import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import {
  ACTIVE_POINTER,
  launcherName,
  legacyPowershellLaunchers,
  legacyWindowsCommand,
  posixLauncher,
  powershellLiteral,
  shellLiteral,
  windowsLauncher,
} from "./preview-launchers.js";

it("executes the selected immutable program with literal paths and forwarded arguments", () => {
  const scratch = mkdtempSync(join(tmpdir(), "marea-launcher-"));
  const root = join(scratch, "student's $literal");
  const release = join(root, "programs/student-0.1.0-preview.1");
  try {
    mkdirSync(release, { recursive: true });
    writeFileSync(
      join(root, "programs/active.json"),
      JSON.stringify({ current: "student-0.1.0-preview.1", previous: null }),
    );
    writeFileSync(join(release, "marea-install"), "#!/bin/sh\nprintf '%s\\n' \"$@\"\n", {
      mode: 0o700,
    });
    const launcher = join(scratch, "marea");
    writeFileSync(launcher, posixLauncher(root, "student"));
    const result = spawnSync("sh", [launcher, "--lang", "eu", "space and $literal"], {
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      `preview\nrun\nstudent\n--root\n${root}\n--\n--lang\neu\nspace and $literal\n`,
    );
    for (const current of [
      "server-0.1.0-preview.1",
      "student-../../outside",
      "student-x;echo bad",
    ]) {
      writeFileSync(
        join(root, "programs/active.json"),
        JSON.stringify({ current, previous: null }),
      );
      expect(spawnSync("sh", [launcher]).status).toBe(1);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

it.each(["student", "server"])(
  "recognizes every PowerShell launcher Marea released for %s",
  (selected) => {
    const shapes = legacyPowershellLaunchers("C:\\Users\\Jos'é", selected);
    expect(new Set(shapes).size).toBe(4);
    expect(shapes).toMatchSnapshot();
  },
);

it("quotes PowerShell and shell literals", () => {
  expect(powershellLiteral("C:\\User's $home")).toBe("'C:\\User''s $home'");
  expect(shellLiteral("safe")).toBe("'safe'");
});

it.each([
  ["student", "marea"],
  ["server", "marea-teacher"],
] as const)("runs the %s release from cmd.exe without PowerShell", (selected, name) => {
  const launcher = windowsLauncher(selected);
  expect(launcherName(selected)).toBe(name);
  expect(launcher).toMatchSnapshot(`${name}.cmd`);
  expect(launcher).not.toMatch(/powershell/iu);
  // Only ASCII: cmd.exe reads batch files in the console code page.
  expect(/^[\x20-\x7e\r\n]*$/u.test(launcher)).toBe(true);
  expect(launcher.split("\r\n").every((line) => !line.includes("\n"))).toBe(true);
  expect(launcher).toContain(`/r /x /c:"${selected}-[0-9a-zA-Z.-]*" <"%MAREA_POINTER%" >nul ||`);
  expect(launcher).toContain(
    `findstr.exe" /n "^" <"%MAREA_POINTER%" | "%SystemRoot%\\System32\\findstr.exe" /b /c:"2:" >nul && goto marea_invalid`,
  );
  expect(launcher).toContain(`\\programs\\${ACTIVE_POINTER}"`);
});

it.each(["student", "server"])(
  "ends a running legacy %s launcher at its next line when an update replaces it",
  (selected) => {
    const legacy = legacyWindowsCommand(selected);
    expect(legacy).toBe(
      `@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0${launcherName(selected)}.ps1" %*\r\n`,
    );
    const launcher = windowsLauncher(selected);
    expect(launcher.slice(legacy.length).startsWith("@exit /b %ERRORLEVEL%\r\n")).toBe(true);
    expect(launcher.startsWith("@rem Marea launcher ")).toBe(true);
    expect(launcher.slice(legacy.length - 17, legacy.length)).toBe("@goto marea_run\r\n");
  },
);
