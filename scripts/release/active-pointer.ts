import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ACTIVE_POINTER } from "./preview-launchers.js";

/** The plain-text pointer's content, or undefined when it is missing. */
export function readActivePointer(programs: string): string | undefined {
  const pointer = join(programs, ACTIVE_POINTER);
  return existsSync(pointer) ? readFileSync(pointer, "utf8") : undefined;
}

/**
 * Mirrors `active.json` for launchers that cannot parse JSON. Written after `active.json`, so an
 * interruption leaves it on the previous release, which still exists and reads `active.json`.
 */
export function writeActivePointer(programs: string, current: string | null): void {
  const pointer = join(programs, ACTIVE_POINTER);
  if (current === null) {
    rmSync(pointer, { force: true });
    return;
  }
  const next = join(programs, `.active-${randomUUID()}.txt`);
  writeFileSync(next, `${current}\r\n`, { mode: 0o600 });
  renameSync(next, pointer);
}
