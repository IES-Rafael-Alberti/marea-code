import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEVELOPMENT_SOFTWARE_VERSION } from "@marea/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import { runManagedReport, type ManagedReportOptions } from "./managed-report.boundary.js";
import type { ReportCommandOptions } from "./report-command.boundary.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function setup(
  overrides: Partial<ManagedReportOptions> = {},
  files: Readonly<Record<string, string>> = {},
) {
  const stateRoot = mkdtempSync(join(tmpdir(), "marea-managed-report-"));
  roots.push(stateRoot);
  for (const [name, content] of Object.entries(files))
    writeFileSync(join(stateRoot, name), content);
  const errors: string[] = [];
  const options: ManagedReportOptions = {
    arguments: ["It", "froze"],
    currentDirectory: "/project",
    installRoot: "/install",
    stateRoot,
    serverUrl: "https://installed.example",
    environment: {},
    output: { write: vi.fn(), error: (text) => errors.push(text) },
    ...overrides,
  };
  const report = vi.fn<(options: ReportCommandOptions) => Promise<number>>().mockResolvedValue(7);
  return {
    options,
    errors,
    report,
    run: () => runManagedReport(options, report),
    received: () => report.mock.lastCall?.[0],
  };
}

const settings = (language: string) => JSON.stringify({ "marea.interface-language.v1": language });
const savedServer = (server: string) => JSON.stringify({ version: 1, server });

describe("runManagedReport", () => {
  it("runs the report command for the installation", async () => {
    const { run, received, options } = setup();
    expect(await run()).toBe(7);
    expect(received()?.translator.locale).toBe("es");
    expect({ ...received(), translator: null }).toEqual({
      arguments: ["It", "froze"],
      translator: null,
      output: options.output,
      clientVersion: DEVELOPMENT_SOFTWARE_VERSION,
      currentDirectory: "/project",
      serverUrl: "https://installed.example",
      installRoot: "/install",
      stateRoot: options.stateRoot,
    });
  });

  it("speaks the language chosen with --lang and removes it from the message", async () => {
    const { run, received } = setup({ arguments: ["--lang", "en", "It", "froze"] });
    await run();
    expect(received()?.translator.locale).toBe("en");
    expect(received()?.arguments).toEqual(["It", "froze"]);
  });

  it("refuses an unknown --lang", async () => {
    const { run, report, errors } = setup({ arguments: ["--lang=xx"] });
    expect(await run()).toBe(2);
    expect(report).not.toHaveBeenCalled();
    expect(errors).toEqual(["La opción de idioma xx no es válida. Usa automatic, es, en o eu.\n"]);
  });

  it("follows MAREA_LANG, the saved language and the system, in that order", async () => {
    const environment = setup(
      { environment: { MAREA_LANG: " eu ", LANG: "en_US.UTF-8" } },
      {
        "settings.json": settings("en"),
      },
    );
    await environment.run();
    expect(environment.received()?.translator.locale).toBe("eu");
    const saved = setup(
      { environment: { LANG: "eu_ES.UTF-8" } },
      { "settings.json": settings("en") },
    );
    await saved.run();
    expect(saved.received()?.translator.locale).toBe("en");
    const system = setup({ environment: { LC_ALL: "en_GB.UTF-8" } });
    await system.run();
    expect(system.received()?.translator.locale).toBe("en");
  });

  it("ignores a language variable it cannot use", async () => {
    const { run, received } = setup(
      { environment: { MAREA_LANG: "klingon" } },
      { "settings.json": settings("en") },
    );
    expect(await run()).toBe(7);
    expect(received()?.translator.locale).toBe("en");
  });

  it("prefers the server the student saved, like Marea", async () => {
    const { run, received } = setup({}, { "server.json": savedServer("https://saved.example") });
    await run();
    expect(received()?.serverUrl).toBe("https://saved.example");
  });

  it.each([
    [["--server", "https://chosen.example", "--lang=en", "It", "froze"]],
    [["It", "--server=https://chosen.example", "froze", "--lang", "en"]],
  ])("prefers --server and reads options anywhere: %j", async (arguments_) => {
    const { run, received } = setup(
      { arguments: arguments_ },
      { "server.json": savedServer("https://saved.example") },
    );
    await run();
    expect(received()?.serverUrl).toBe("https://chosen.example");
    expect(received()?.translator.locale).toBe("en");
    expect(received()?.arguments).toEqual(["It", "froze"]);
  });

  it.each([[["--server"]], [["--server=a", "--server=b"]]])(
    "refuses %j in the student's language",
    async (arguments_) => {
      const { run, report, errors } = setup({
        arguments: arguments_,
        environment: { MAREA_LANG: "en" },
      });
      expect(await run()).toBe(2);
      expect(report).not.toHaveBeenCalled();
      expect(errors[0]).toMatch(/^Usage: marea report/u);
    },
  );

  it.each([
    [" https://installed.example ", "https://installed.example"],
    ["  ", undefined],
    [undefined, undefined],
  ])("uses the installation's server %j as %j", async (serverUrl, expected) => {
    const { run, received } = setup({ serverUrl });
    await run();
    expect(received()?.serverUrl).toBe(expected);
  });

  it("runs the real report command by default", async () => {
    const { options, errors } = setup({
      arguments: ["--bogus"],
      environment: { MAREA_LANG: "en" },
    });
    expect(await runManagedReport(options)).toBe(2);
    expect(errors[0]).toMatch(/^Usage: marea report/u);
  });
});
