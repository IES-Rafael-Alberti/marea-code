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
  windowsLauncher,
} from "./preview-launchers.js";

function currentContent(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/** Missing, or exactly a form Marea released; anything else was edited by hand. */
function generatedByMarea(content: string | undefined, generated: readonly string[]): boolean {
  return content === undefined || generated.includes(content);
}

/**
 * Every command launcher Marea released: the one that started PowerShell, then the current one.
 * When the current launcher changes, its previous body must stay in this list.
 */
const releasedCommandLaunchers = (selected: string): readonly string[] => [
  legacyWindowsCommand(selected),
  windowsLauncher(selected),
];

/**
 * Brings an installed Windows launcher folder to the current form on every start, so updates
 * reach machines installed by older releases: the plain-text pointer matches `active.json`,
 * `<name>.cmd` runs Marea without PowerShell and the old `<name>.ps1`, which PowerShell prefers
 * over the `.cmd` and its script policy may block, is removed. Launchers edited by hand are kept
 * and reported. A failure keeps the old launchers.
 */
export function refreshWindowsLaunchers(root: string, selected: string, repair = false): boolean {
  if (process.platform !== "win32") return true;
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
      !repair &&
      (!generatedByMarea(existing, releasedCommandLaunchers(selected)) ||
        !generatedByMarea(currentContent(script), legacyPowershellLaunchers(root, selected)))
    ) {
      // The running program is the installed one, so this command repairs whatever launcher
      // the student uses, and it keeps the custom launchers until the student runs it.
      const program =
        activation === null
          ? `${name}.cmd`
          : `"${join(programs, activation.current, "marea-install.exe")}" preview run ${selected} --root "${root}" --`;
      process.stderr.write(
        `Marea no ha cambiado los lanzadores de ${bin} porque se han modificado a mano. Para sustituirlos por el lanzador que no necesita PowerShell, ejecuta:\n${program} repair-launcher\n`,
      );
      return false;
    }
    const content = windowsLauncher(selected);
    if (existing !== content) {
      const next = join(bin, `.${name}-${randomUUID()}.cmd`);
      writeFileSync(next, content, { mode: 0o600 });
      renameSync(next, command);
    }
    rmSync(script, { force: true });
    return true;
  } catch {
    // Starting Marea matters more than the launcher form; the next start tries again.
    process.stderr.write(
      `No se ha podido actualizar el lanzador de Marea en ${bin}. Marea se inicia igualmente y lo reintentará la próxima vez.\n`,
    );
    return false;
  }
}

/** `repair-launcher`: replaces the launchers, including hand-edited ones, at the student's request. */
export function repairWindowsLaunchers(root: string, selected: string): void {
  if (!refreshWindowsLaunchers(root, selected, true)) {
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Lanzador preparado. Ya puedes escribir ${launcherName(selected)}.\n`);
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
