import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { sha256, type ReleaseManifest } from "./manifest.js";

/** A cache is only a hint. Authenticate its bytes against the newly signed inventory. */
export function verifiedCachedFile(
  directory: string | undefined,
  file: ReleaseManifest["files"][number],
): Uint8Array | undefined {
  if (directory === undefined) return undefined;
  try {
    // macOS exposes its temporary base through /var; links inside that base remain forbidden.
    const path = join(realpathSync(directory), file.path);
    if (realpathSync(path) !== resolve(path)) return undefined;
    const status = lstatSync(path);
    if (!status.isFile() || status.nlink !== 1 || status.size > 512_000_000) return undefined;
    const bytes = readFileSync(path);
    return sha256(bytes) === file.sha256 ? bytes : undefined;
  } catch {
    // Unreadable or removed cache entries are downloaded instead.
  }
  return undefined;
}

/**
 * The same content may be listed under several names. Any verified copy kept under one of those
 * names can supply it, so a release never downloads one content hash twice.
 */
export function verifiedCachedContent(
  directory: string | undefined,
  files: ReleaseManifest["files"],
  digest: string,
): Uint8Array | undefined {
  for (const file of files) {
    if (file.sha256 !== digest) continue;
    const bytes = verifiedCachedFile(directory, file);
    if (bytes !== undefined) return bytes;
  }
  return undefined;
}
