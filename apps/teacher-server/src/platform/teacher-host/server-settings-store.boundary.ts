import {
  closeSync,
  existsSync,
  fsyncSync,
  linkSync,
  lstatSync,
  openSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { readBoundedBytes } from "../operator/operator-filesystem-loader.js";
import { currentUid, privateDescendantKind } from "../operator-cli/private-path.js";
import {
  ServerSettingsError,
  ServerSettingsSchema,
  type ServerSettings,
  type ServerSettingsStore,
} from "../../server-settings/contracts.js";

/** Everything that changes when a path is replaced, rewritten, re-owned or re-permissioned
 * (on Windows an ACL change updates the change time). */
function identity(path: string): string {
  const status = lstatSync(path, { bigint: true });
  return `${String(status.dev)}:${String(status.ino)}:${String(status.mode)}:${String(status.uid)}:${String(status.size)}:${String(status.mtimeNs)}:${String(status.ctimeNs)}`;
}

/** Used only while the host or offline CLI owns the installation lock. */
export function serverSettingsStore(root: string): ServerSettingsStore {
  const directory = join(root, "config");
  const path = join(directory, "server-settings.json");
  // The full privacy inspection is a PowerShell ACL audit on Windows. It runs at the first read
  // and again whenever the settings file or its directory changes, never on every request.
  let verified: string | undefined;
  const read = (): ServerSettings | null => {
    if (!existsSync(path)) return null;
    const current = `${identity(directory)}|${identity(path)}`;
    if (current !== verified) {
      if (privateDescendantKind(root, path, currentUid()) !== "file")
        throw new ServerSettingsError(503);
      verified = current;
    }
    return ServerSettingsSchema.parse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readBoundedBytes(path, 262144))),
    );
  };
  return {
    read,
    write(value, expectedRevision) {
      const current = read();
      if ((current?.revision ?? -1) !== expectedRevision) throw new ServerSettingsError(409);
      const bytes = JSON.stringify(ServerSettingsSchema.parse(value));
      if (
        Buffer.byteLength(bytes) > 262144 ||
        privateDescendantKind(root, join(root, "config"), currentUid()) !== "directory"
      )
        throw new ServerSettingsError(400);
      const stage = `${path}.${randomUUID()}.stage`;
      const descriptor = openSync(stage, "wx", 0o600);
      try {
        // Durability across power loss and descriptor release are not observable in tests.
        // Stryker disable BlockStatement
        try {
          writeFileSync(descriptor, bytes);
          // Stryker disable next-line CallExpression: see above.
          fsyncSync(descriptor);
        } finally {
          // Stryker disable next-line CallExpression: see above.
          closeSync(descriptor);
        }
        // Stryker restore BlockStatement
        // Creation links so it can never replace a file; under the installation lock both forms
        // produce the same result, so the distinction is defensive.
        // Stryker disable next-line ConditionalExpression: equivalent without concurrent creation.
        if (current === null) linkSync(stage, path);
        else renameSync(stage, path);
      } finally {
        if (existsSync(stage)) unlinkSync(stage);
      }
    },
  };
}
