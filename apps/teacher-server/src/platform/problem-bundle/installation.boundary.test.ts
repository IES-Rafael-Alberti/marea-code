import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { currentSqliteSchema } from "@marea/sqlite-storage";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("bun:sqlite", () => import("../operator-cli/bun-sqlite.fixture.js"));
const mocks = vi.hoisted(() => ({ status: vi.fn(), operations: vi.fn() }));
vi.mock("../operations-cli/installation-status.js", () => ({
  readInstallationStatus: mocks.status,
}));
vi.mock("../operations-cli/operations-config.js", () => ({
  readOperationsConfig: mocks.operations,
}));

import { collectInstallation, CONFIG_FILES } from "./installation.boundary.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.resetAllMocks();
});
function installation(): string {
  const root = mkdtempSync(join(tmpdir(), "marea-bundle-installation-"));
  roots.push(root);
  mkdirSync(join(root, "config"));
  mkdirSync(join(root, "state"));
  return root;
}
const write = (root: string, path: string, value: unknown) => {
  writeFileSync(join(root, path), typeof value === "string" ? value : JSON.stringify(value));
};
const parsed = (files: readonly { name: string; value: unknown }[], name: string) =>
  files.find((file) => file.name === name)?.value;

describe("the installation part of the bundle", () => {
  it("copies status and configuration without secrets", async () => {
    const root = installation();
    mocks.status.mockResolvedValue({ schemaVersion: 20, releaseId: "release:one", token: "t" });
    mocks.operations.mockReturnValue({ databasePath: "/data/marea.sqlite" });
    write(root, "config/teacher-host.json", {
      serverVersion: "0.1.0-preview.53",
      providers: [{ pluginId: "openrouter", credentialPath: "/data/key.json" }],
      telemetry: { endpoint: "https://otel" },
    });
    write(root, "config/operations.json", { databasePath: "/data/marea.sqlite" });
    write(root, "config/server-settings.json", {
      administrators: ["user:a"],
      connections: { openrouter: { apiKey: "sk-or-v1-abcdefghijkl", region: "eu" } },
    });
    write(root, "config/operator-cli.json", "{");
    write(root, "state/preview-update-pending.json", { version: "x", password: "p" });
    mkdirSync(join(root, "logs"));
    // Written newest first, so only sorting lists them oldest first.
    for (const day of ["09", "08", "07", "06", "05", "04", "03", "02", "01"])
      write(root, `logs/server-2026-12-${day}.jsonl`, day === "06" ? "abc" : "a");
    const evidence = await collectInstallation(root, {
      preview: { installation: "/data", observability: { key: "x" } },
    });
    expect(CONFIG_FILES).toEqual([
      "teacher-host.json",
      "operations.json",
      "operator-cli.json",
      "server-settings.json",
    ]);
    expect(evidence).toMatchObject({
      serverVersion: "0.1.0-preview.53",
      schemaVersion: 20,
      supportedSchemaVersion: currentSqliteSchema().version,
      databasePath: "/data/marea.sqlite",
      problems: [],
    });
    expect(evidence.files.map((file) => file.name)).toEqual([
      "server/installation.json",
      "server/config/teacher-host.json",
      "server/config/operations.json",
      "server/config/server-settings.json",
    ]);
    expect(parsed(evidence.files, "server/installation.json")).toEqual({
      installation: root,
      status: { schemaVersion: 20, releaseId: "release:one", token: "[REDACTED]" },
      configFiles: {
        "teacher-host.json": "included",
        "operations.json": "included",
        "operator-cli.json": expect.stringMatching(/^unreadable: SyntaxError: /u) as string,
        "server-settings.json": "included",
      },
      updateJournal: { version: "x", password: "[REDACTED]" },
      logFiles: ["01", "02", "03", "04", "05", "06", "07", "08", "09"].map((day) => ({
        name: `server-2026-12-${day}.jsonl`,
        bytes: day === "06" ? 3 : 1,
      })),
      launcher: { preview: { installation: "/data", observability: { key: "[REDACTED]" } } },
    });
    expect(parsed(evidence.files, "server/config/server-settings.json")).toEqual({
      administrators: ["user:a"],
      connections: { openrouter: { apiKey: "[REDACTED]", region: "[REDACTED]" } },
    });
    expect(parsed(evidence.files, "server/config/teacher-host.json")).toMatchObject({
      providers: [{ credentialPath: "/data/key.json" }],
      telemetry: { endpoint: "[REDACTED]" },
    });
  });

  it("describes an installation it can barely read", async () => {
    const root = installation();
    mocks.status.mockRejectedValue(new Error("no operations"));
    mocks.operations.mockImplementation(() => {
      throw new Error("missing operations.json");
    });
    write(root, "config/teacher-host.json", "null");
    const evidence = await collectInstallation(root);
    expect(evidence).toMatchObject({
      serverVersion: null,
      schemaVersion: null,
      databasePath: null,
      problems: [
        "Installation status: Error: no operations",
        "Operations configuration: Error: missing operations.json",
      ],
    });
    // Strictly: no launcher field at all when there is no launcher.
    expect(parsed(evidence.files, "server/installation.json")).toStrictEqual({
      installation: root,
      status: null,
      configFiles: {
        "teacher-host.json": "included",
        "operations.json": "absent",
        "operator-cli.json": "absent",
        "server-settings.json": "absent",
      },
      updateJournal: "absent",
      logFiles: [],
    });
    expect(evidence.files.map((file) => file.name)).toEqual([
      "server/installation.json",
      "server/config/teacher-host.json",
    ]);
    mocks.status.mockResolvedValue({ schemaVersion: "20" });
    write(root, "config/teacher-host.json", { serverVersion: 53 });
    expect(await collectInstallation(root)).toMatchObject({
      serverVersion: null,
      schemaVersion: null,
    });
  });
});
