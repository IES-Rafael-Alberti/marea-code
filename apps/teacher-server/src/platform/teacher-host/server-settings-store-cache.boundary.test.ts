import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Counts the privacy inspections, which are one synchronous PowerShell ACL audit each on Windows.
const inspections = vi.hoisted(() => ({ count: 0 }));
vi.mock("@marea/private-filesystem", async (original) => {
  const actual = await original<typeof import("@marea/private-filesystem")>();
  return {
    ...actual,
    inspectPrivatePath: (...args: Parameters<typeof actual.inspectPrivatePath>) => {
      inspections.count += 1;
      return actual.inspectPrivatePath(...args);
    },
  };
});
import { managedProviderResolver } from "../../model-gateway/managed-provider-resolver.js";
import type { ServerSettings } from "../../server-settings/contracts.js";
import { serverSettingsStore } from "./server-settings-store.boundary.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const SETTINGS: ServerSettings = {
  version: 1,
  revision: 0,
  administrators: ["user:owner"],
  connections: {},
  route: null,
  legacyRoutes: [],
  education: {},
  useCommonRoute: false,
};

function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "marea-settings-cache-")));
  roots.push(root);
  mkdirSync(join(root, "config"), { mode: 0o700 });
  const store = serverSettingsStore(root);
  store.write(SETTINGS, -1);
  return { root, store, path: join(root, "config", "server-settings.json") };
}

describe("server settings privacy verification", () => {
  it("verifies once and not again on every model request", () => {
    const { store } = fixture();
    inspections.count = 0;
    const resolver = managedProviderResolver([], () => store.read(), {});
    // Thirty students, one turn each.
    for (let turn = 0; turn < 30; turn += 1) resolver.resolve("org.marea.openrouter");
    // The configuration directory and the file, once.
    expect(inspections.count).toBe(2);
  });

  it("verifies again after the file is rewritten, and keeps reading the new revision", () => {
    const { store } = fixture();
    store.read();
    inspections.count = 0;
    store.write({ ...SETTINGS, revision: 1 }, 0);
    expect(store.read()?.revision).toBe(1);
    expect(store.read()?.revision).toBe(1);
    // The write reuses the verified file and inspects the directory; the new file is verified once.
    expect(inspections.count).toBe(3);
  });

  it("refuses a file that became readable by others after it was verified", () => {
    const { store, path } = fixture();
    expect(store.read()?.revision).toBe(0);
    chmodSync(path, 0o644);
    expect(() => store.read()).toThrow(expect.objectContaining({ status: 503 }) as object);
    expect(() => store.read()).toThrow(expect.objectContaining({ status: 503 }) as object);
    chmodSync(path, 0o600);
    expect(store.read()?.revision).toBe(0);
  });

  it("refuses a configuration directory that became readable by others after verification", () => {
    const { root, store } = fixture();
    store.read();
    chmodSync(join(root, "config"), 0o755);
    expect(() => store.read()).toThrow(expect.objectContaining({ status: 503 }) as object);
  });

  it("refuses a file replaced by a symbolic link after it was verified", () => {
    const { store, path } = fixture();
    const other = fixture();
    store.read();
    renameSync(path, `${path}.old`);
    symlinkSync(other.path, path);
    expect(() => store.read()).toThrow(expect.objectContaining({ status: 503 }) as object);
  });

  it("verifies a file replaced in place with the same size", () => {
    const { store, path } = fixture();
    store.read();
    inspections.count = 0;
    writeFileSync(path, JSON.stringify({ ...SETTINGS, revision: 7 }), { mode: 0o600 });
    expect(store.read()?.revision).toBe(7);
    expect(inspections.count).toBe(2);
  });
});
