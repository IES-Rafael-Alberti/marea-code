import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readActivePointer, writeActivePointer } from "./active-pointer.js";
import { readActivation } from "./install.boundary.js";
import {
  launcherName,
  legacyPowershellLaunchers,
  legacyWindowsCommand,
  WINDOWS_LAUNCHER_HEADER,
  windowsLauncher,
} from "./preview-launchers.js";

function currentContent(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/** Missing, or written by Marea in any released form; anything else was edited by hand. */
function generatedByMarea(
  content: string | undefined,
  generated: readonly string[],
  header?: string,
): boolean {
  return (
    content === undefined ||
    generated.includes(content) ||
    (header !== undefined && content.startsWith(header))
  );
}

/**
 * Brings an installed Windows launcher folder to the current form on every start, so updates
 * reach machines installed by older releases: the plain-text pointer matches `active.json`,
 * `<name>.cmd` runs Marea without PowerShell and the old `<name>.ps1`, which PowerShell prefers
 * over the `.cmd` and its script policy may block, is removed. Launchers edited by hand are kept
 * and reported. A failure keeps the old launchers.
 */
export function refreshWindowsLaunchers(root: string, selected: string): void {
  if (process.platform !== "win32") return;
  const bin = join(root, "bin");
  try {
    const programs = join(root, "programs");
    const activation = readActivation(programs);
    if (activation !== null && readActivePointer(programs) !== `${activation.current}\r\n`)
      writeActivePointer(programs, activation.current);
    const name = launcherName(selected);
    const command = join(bin, `${name}.cmd`);
    const script = join(bin, `${name}.ps1`);
    const existing = currentContent(command);
    if (
      !generatedByMarea(existing, [legacyWindowsCommand(selected)], WINDOWS_LAUNCHER_HEADER) ||
      !generatedByMarea(currentContent(script), legacyPowershellLaunchers(root, selected))
    ) {
      process.stderr.write(
        `Marea no ha cambiado los lanzadores de ${bin} porque se han modificado a mano. Si quieres el lanzador que no necesita PowerShell, borra ${name}.cmd y ${name}.ps1: Marea los creará la próxima vez que se inicie.\n`,
      );
      return;
    }
    const content = windowsLauncher(selected);
    if (existing !== content) {
      const next = join(bin, `.${name}-${randomUUID()}.cmd`);
      writeFileSync(next, content, { mode: 0o600 });
      renameSync(next, command);
    }
    rmSync(script, { force: true });
  } catch {
    // Starting Marea matters more than the launcher form; the next start tries again.
    process.stderr.write(
      `No se ha podido actualizar el lanzador de Marea en ${bin}. Marea se inicia igualmente y lo reintentará la próxima vez.\n`,
    );
  }
}

/**
 * Lets the release an update has just activated bring the launchers to its own form before the
 * update reports completion, so `marea` works straight away. `--version` starts that release's
 * manager, which refreshes the launchers first, without any network or data access.
 */
export function handOverWindowsLaunchers(root: string, release: string, selected: string): void {
  if (process.platform !== "win32") return;
  const result = spawnSync(
    join(release, "marea-install.exe"),
    ["preview", "run", selected, "--root", root, "--", "--version"],
    { stdio: ["ignore", "ignore", "inherit"], timeout: 120_000, windowsHide: true },
  );
  if (result.status !== 0)
    process.stderr.write(
      `La actualización se ha instalado, pero no se ha podido preparar el lanzador. Si ${launcherName(selected)} no se abre, escribe ${launcherName(selected)}.cmd una vez.\n`,
    );
}
