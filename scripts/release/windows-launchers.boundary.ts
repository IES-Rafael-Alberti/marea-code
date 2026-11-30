import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readActivePointer, writeActivePointer } from "./active-pointer.js";
import { readActivation } from "./install.boundary.js";
import { launcherName, windowsLauncher } from "./preview-launchers.js";

function currentContent(path: string): string | undefined {
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/**
 * Brings an installed Windows launcher folder to the current form on every start, so updates
 * reach machines installed by older releases: the plain-text pointer matches `active.json`,
 * `<name>.cmd` runs Marea without PowerShell and the old `<name>.ps1`, which PowerShell prefers
 * over the `.cmd` and its script policy may block, is removed. A failure keeps the old launchers.
 */
export function refreshWindowsLaunchers(root: string, selected: string): void {
  if (process.platform !== "win32") return;
  try {
    const programs = join(root, "programs");
    const activation = readActivation(programs);
    if (activation !== null && readActivePointer(programs) !== `${activation.current}\r\n`)
      writeActivePointer(programs, activation.current);
    const bin = join(root, "bin");
    const name = launcherName(selected);
    const command = join(bin, `${name}.cmd`);
    const content = windowsLauncher(selected);
    if (currentContent(command) !== content) {
      const next = join(bin, `.${name}-${randomUUID()}.cmd`);
      writeFileSync(next, content, { mode: 0o600 });
      renameSync(next, command);
    }
    rmSync(join(bin, `${name}.ps1`), { force: true });
  } catch {
    // Starting Marea matters more than the launcher form; the next start tries again.
    process.stderr.write(
      `No se ha podido actualizar el lanzador de Marea en ${join(root, "bin")}. Marea se inicia igualmente y lo reintentará la próxima vez.\n`,
    );
  }
}
