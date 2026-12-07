import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openReadOnlySqliteDatabase } from "@marea/sqlite-storage";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { InstallationEvidence } from "./installation.boundary.js";

vi.mock("bun:sqlite", () => import("../operator-cli/bun-sqlite.fixture.js"));
const mocks = vi.hoisted(() => ({ installation: vi.fn() }));
vi.mock("./installation.boundary.js", () => ({ collectInstallation: mocks.installation }));
vi.mock("@marea/sqlite-storage", async (original) => {
  const actual = await original<typeof import("@marea/sqlite-storage")>();
  return { ...actual, openReadOnlySqliteDatabase: vi.fn(actual.openReadOnlySqliteDatabase) };
});

import { nativeOpens } from "../operator-cli/bun-sqlite.fixture.js";
import { BUNDLE_LIMITS } from "./bundle.js";
import { buildProblemBundle } from "./collect.boundary.js";
import { DAY, evidenceDatabase, PLANTED_SECRETS, unzip } from "./problem-bundle.fixture.js";

// The real collector is loaded with this file, not inside a test: modules first loaded during a
// test count as covered by it, so Stryker no longer ignores their module-level mutants as static
// and runs them without reloading the module, where they cannot fail any test.
const real = await vi.importActual<typeof import("./installation.boundary.js")>(
  "./installation.boundary.js",
);

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.resetAllMocks();
});
function directory(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}
/** Secrets planted in the log, the installation's files and the teacher's message. */
const ELSEWHERE = ["sk-teachermessage01", "log-secret-123", "install-pw-1"] as const;
function installation(databasePath: string | null): string {
  const root = directory("marea-bundle-collect-");
  mkdirSync(join(root, "logs"));
  writeFileSync(
    join(root, "logs", "server-2026-12-06.jsonl"),
    [
      { at: "2026-12-06T09:00:00.000Z", text: "Teacher host did not start: x" },
      { at: "2026-12-06T09:01:00.000Z", text: "Authorization: Bearer log-secret-123" },
    ]
      .map((entry) => `${JSON.stringify(entry)}\n`)
      .join(""),
  );
  const evidence: InstallationEvidence = {
    files: [{ name: "server/status.json", value: { DB_PASSWORD: "install-pw-1", note: "ok" } }],
    serverVersion: "0.1.0-preview.53",
    schemaVersion: 20,
    supportedSchemaVersion: 20,
    databasePath,
    problems: [],
  };
  mocks.installation.mockResolvedValue(evidence);
  return root;
}
const NOW = new Date(2026, 11, 6, 13, 14, 15);

describe("building a day's bundle", () => {
  it("reads the database file only to read it and leaves no secret in any member", async () => {
    const root = directory("marea-bundle-database-");
    const path = join(root, "marea.sqlite");
    evidenceDatabase(path).close();
    const home = installation(path);
    const launcher = { root: "/preview" };
    const bundle = await buildProblemBundle({
      installation: home,
      day: DAY,
      message: "No va, la clave es sk-teachermessage01",
      now: NOW,
      launcher,
    });
    expect(mocks.installation).toHaveBeenCalledWith(home, launcher);
    expect(nativeOpens.at(-1)).toMatchObject({ options: { readonly: true }, closed: true });
    expect(readdirSync(root)).toEqual(["marea.sqlite"]);
    expect(bundle.name).toBe("marea-report-2026-12-06-131415.zip");
    expect(bundle.databaseProblem).toBeNull();
    const files = unzip(bundle.bytes);
    expect([...files.keys()]).toContain("conversations/run_diag.md");
    expect([...files.keys()]).toContain("teacher-incidents.json");
    expect(files.get("logs/server.jsonl")).toContain("did not start");
    expect(JSON.parse(files.get("server/status.json") ?? "")).toEqual({
      DB_PASSWORD: "[REDACTED]",
      note: "ok",
    });
    expect(files.get("README.txt")).toContain("Generated: 2026-12-06T");
    expect(files.get("README.txt")).toContain("  Student problem reports: 2\n");
    expect(files.get("README.txt")).not.toContain("read as immutable");
    for (const [name, text] of files)
      for (const secret of [...PLANTED_SECRETS, ...ELSEWHERE])
        expect(text, `${name} keeps ${secret}`).not.toContain(secret);
  });

  it("keeps every JSON member valid and secret-free with a real installation's files", async () => {
    mocks.installation.mockImplementation(real.collectInstallation);
    const root = directory("marea-bundle-realistic-");
    mkdirSync(join(root, "config"));
    const config = (name: string, value: object) => {
      writeFileSync(join(root, "config", name), JSON.stringify(value, null, 2));
    };
    config("teacher-host.json", {
      version: 1,
      releaseId: "release:one",
      listen: { hostname: "0.0.0.0", port: 8443 },
      allowedHosts: ["aula.example"],
      allowedOrigins: ["https://aula.example"],
      secureDashboardCookie: true,
      serverVersion: "0.1.0-preview.53",
      statusPath: "/data/state/status.json",
      digestKeyPath: "/data/state/digest.key",
      dashboardDistPath: "/opt/marea/dashboard",
      providers: [{ pluginId: "openrouter", credentialPath: "/data/credential.json" }],
      identityProviders: [{ pluginId: "google", settingsPath: "/data/google.json" }],
      telemetry: { endpoint: "https://otel.example", headers: { "x-api-key": "planted-otel-1" } },
      retry: { delayMs: 1_000, maxDelayMs: 30_000 },
      evaluationIntervalMs: 60_000,
      shutdownDrainMs: 5_000,
      sessionToken: 12_345_678,
      apiKey: "Bearer planted-host-key",
    });
    config("server-settings.json", {
      administrators: ["user:a"],
      connections: { openrouter: { apiKey: "sk-or-v1-plantedsettings", enabled: true } },
      note: 'OPENAI_KEY="planted-note" and {\\"apiKey\\":\\"planted-escaped-json\\"}',
    });
    const bundle = await buildProblemBundle({
      installation: root,
      day: DAY,
      message: null,
      now: NOW,
      launcher: { preview: { password: "planted-launcher" } },
    });
    const files = unzip(bundle.bytes);
    const json = [...files].filter(([name]) => name.endsWith(".json"));
    expect(json.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        "server/installation.json",
        "server/config/teacher-host.json",
        "server/config/server-settings.json",
        "teacher-incidents.json",
      ]),
    );
    for (const [name, text] of json) expect(() => JSON.parse(text) as object, name).not.toThrow();
    expect(JSON.parse(files.get("server/config/teacher-host.json") ?? "")).toMatchObject({
      secureDashboardCookie: true,
      listen: { hostname: "0.0.0.0", port: 8443 },
      sessionToken: "[REDACTED]",
      apiKey: "[REDACTED]",
      telemetry: { endpoint: "[REDACTED]" },
    });
    const everything = [...files.values()].join("\n");
    for (const secret of [
      "planted-otel-1",
      "12345678",
      "planted-host-key",
      "sk-or-v1-plantedsettings",
      "planted-note",
      "planted-escaped-json",
      "planted-launcher",
    ])
      expect(everything).not.toContain(secret);
  });

  it("says in the README when the database was read as an immutable file", async () => {
    const root = directory("marea-bundle-immutable-");
    const path = join(root, "marea.sqlite");
    evidenceDatabase(path).close();
    const { openReadOnlySqliteDatabase: open } =
      await vi.importActual<typeof import("@marea/sqlite-storage")>("@marea/sqlite-storage");
    vi.mocked(openReadOnlySqliteDatabase).mockImplementationOnce((source) => ({
      ...open(source),
      immutable: true,
    }));
    const bundle = await buildProblemBundle({
      installation: installation(path),
      day: DAY,
      message: null,
      now: NOW,
    });
    expect(bundle.databaseProblem).toBeNull();
    expect(unzip(bundle.bytes).get("README.txt")).toContain(
      "  - Database: read as immutable: uncheckpointed changes would not be included.\n",
    );
  });

  it("keeps to the limits it is given", async () => {
    const root = directory("marea-bundle-limits-");
    const path = join(root, "marea.sqlite");
    evidenceDatabase(path).close();
    const bundle = await buildProblemBundle(
      { installation: installation(path), day: DAY, message: null, now: NOW },
      { ...BUNDLE_LIMITS, logBytes: 1 },
    );
    const files = unzip(bundle.bytes);
    expect(files.get("logs/server.jsonl")).toBe("");
    expect(files.get("README.txt")).toContain("  Turn diagnostics: 1\n");
  });

  it("still makes a bundle, saying why, when the database cannot be read", async () => {
    const unnamed = await buildProblemBundle({
      installation: installation(null),
      day: DAY,
      message: null,
      now: NOW,
    });
    expect(unnamed.databaseProblem).toBe(
      "not configured: the installation's configuration names no database.",
    );
    const unnamedFiles = unzip(unnamed.bytes);
    expect(unnamedFiles.get("logs/server.jsonl")).toContain("did not start");
    // Nothing is read from a database that was not opened.
    expect(unnamedFiles.get("README.txt")).toContain(
      "  - Database: not configured: the installation's configuration names no database.\n\nContents:",
    );
    const missing = join(tmpdir(), "marea-no-such-dir", "marea.sqlite");
    const absent = await buildProblemBundle({
      installation: installation(missing),
      day: DAY,
      message: null,
      now: NOW,
    });
    expect(absent.databaseProblem).toBe(`not found: ${missing}`);
    expect(unzip(absent.bytes).get("README.txt")).toContain(
      `  - Database: not found: ${missing}\n`,
    );
    const garbage = join(directory("marea-bundle-garbage-"), "marea.sqlite");
    writeFileSync(garbage, "not a database ".repeat(100));
    const unreadable = await buildProblemBundle({
      installation: installation(garbage),
      day: DAY,
      message: null,
      now: NOW,
    });
    expect(unreadable.databaseProblem).toMatch(/^unreadable: Error: /u);
    expect(unzip(unreadable.bytes).get("README.txt")).toContain("  - Database: unreadable: ");
  });
});
