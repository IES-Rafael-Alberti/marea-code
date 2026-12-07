import { chmodSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ build: vi.fn() }));
vi.mock("./collect.boundary.js", () => ({ buildProblemBundle: mocks.build }));

import {
  MAX_REPORT_MESSAGE,
  MAX_SAME_NAME,
  REPORT_USAGE,
  runReportCommand,
} from "./report-command.boundary.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    chmodSync(root, 0o700);
    rmSync(root, { recursive: true, force: true });
  }
  vi.resetAllMocks();
});
function folder(): string {
  const root = mkdtempSync(join(tmpdir(), "marea-report-command-"));
  roots.push(root);
  return root;
}
const NOW = new Date(2026, 11, 6, 13, 14, 15);
const BYTES = new Uint8Array([1, 2, 3]);

async function run(argv: readonly string[], directories?: readonly string[], launcher?: object) {
  const output = { write: vi.fn(), error: vi.fn() };
  const code = await runReportCommand({
    arguments: argv,
    installation: "/srv/marea",
    directories: directories ?? [folder()],
    now: () => NOW,
    ...(launcher === undefined ? {} : { launcher }),
    output,
  });
  const text = (port: typeof output.write) =>
    port.mock.calls.map(([value]) => String(value)).join("");
  return { code, out: text(output.write), err: text(output.error) };
}

describe("marea-teacher report", () => {
  it("saves today's bundle in the first folder that takes it", async () => {
    mocks.build.mockResolvedValue({ name: "bundle.zip", bytes: BYTES, databaseProblem: null });
    const blocked = folder();
    chmodSync(blocked, 0o500);
    const target = folder();
    const launcher = { root: "/preview" };
    const result = await run(["No", "arranca", " "], [blocked, join(target, "reports")], launcher);
    expect(result).toEqual({
      code: 0,
      out:
        "Preparando el informe del 2026-12-06 (zona horaria " +
        `${Intl.DateTimeFormat().resolvedOptions().timeZone})...\n` +
        `Informe guardado en ${join(target, "reports", "bundle.zip")}\n` +
        "Envíalo a quien mantiene Marea por el medio que prefieras. No se ha enviado a ningún sitio.\n",
      err: "",
    });
    expect(mocks.build).toHaveBeenCalledWith({
      installation: "/srv/marea",
      day: expect.objectContaining({ day: "2026-12-06" }) as unknown,
      message: "No arranca",
      now: NOW,
      launcher,
    });
    expect(readdirSync(join(target, "reports"))).toEqual(["bundle.zip"]);
  });

  it("never replaces a bundle made in the same second, and moves on once every name is taken", async () => {
    mocks.build.mockResolvedValue({ name: "a.b.zip", bytes: BYTES, databaseProblem: null });
    const busy = folder();
    writeFileSync(join(busy, "a.b.zip"), "earlier");
    writeFileSync(join(busy, "a.b-2.zip"), "earlier");
    expect((await run([], [busy])).out).toContain(
      `Informe guardado en ${join(busy, "a.b-3.zip")}\n`,
    );
    expect(MAX_SAME_NAME).toBe(100);
    const full = folder();
    writeFileSync(join(full, "a.b.zip"), "earlier");
    for (let copy = 2; copy < 100; copy++)
      writeFileSync(join(full, `a.b-${String(copy)}.zip`), "x");
    expect((await run([], [full])).out).toContain(
      `Informe guardado en ${join(full, "a.b-100.zip")}\n`,
    );
    const other = folder();
    expect((await run([], [full, other])).out).toContain(
      `Informe guardado en ${join(other, "a.b.zip")}\n`,
    );
    expect(readdirSync(full)).toHaveLength(100);
    expect(await run([], [full])).toMatchObject({
      code: 1,
      err: expect.stringMatching(
        /^No se ha podido guardar el informe\. Motivo: Error: EEXIST/u,
      ) as unknown,
    });
  });

  it("takes the day in either form and warns when the database is missing", async () => {
    mocks.build.mockResolvedValue({ name: "b.zip", bytes: BYTES, databaseProblem: "Error: gone" });
    const first = await run(["--day", "2026-12-01"]);
    expect(first.code).toBe(0);
    expect(first.out).toContain("Preparando el informe del 2026-12-01 ");
    expect(first.err).toBe(
      "Aviso: no se ha podido leer la base de datos, así que faltan los informes de los alumnos, los diagnósticos y las conversaciones. El informe incluye los registros y el estado de la instalación. Motivo: Error: gone\n",
    );
    expect(Object.keys(mocks.build.mock.lastCall?.[0] as object)).not.toContain("launcher");
    expect(mocks.build.mock.lastCall?.[0]).toMatchObject({ message: null });
    expect((await run(["--day=2026-11-30", "hola"])).out).toContain("del 2026-11-30 ");
    const before = Date.now();
    const code = await runReportCommand({
      arguments: [],
      installation: "/srv/marea",
      directories: [folder()],
      output: { write: vi.fn(), error: vi.fn() },
    });
    expect(code).toBe(0);
    const now = (mocks.build.mock.lastCall?.[0] as { now: Date }).now.getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  it("explains how to use it and refuses what it does not understand", async () => {
    expect(await run(["x", "--help"])).toEqual({ code: 0, out: REPORT_USAGE, err: "" });
    expect(await run(["-h"])).toEqual({ code: 0, out: REPORT_USAGE, err: "" });
    expect(
      REPORT_USAGE.startsWith('Uso: marea-teacher report [--day AAAA-MM-DD] ["mensaje"]\n'),
    ).toBe(true);
    for (const argv of [
      ["--verbose"],
      ["--day"],
      ["--day", "2026-12-01", "--day", "2026-12-02"],
      ["--day=2026-12-01", "--day=2026-12-02"],
    ])
      expect(await run(argv)).toEqual({ code: 2, out: "", err: REPORT_USAGE });
    expect(await run(["--day", "2026-02-30"])).toEqual({
      code: 2,
      out: "",
      err: "La fecha no es válida: 2026-02-30. Usa el formato AAAA-MM-DD, por ejemplo 2026-12-06.\n",
    });
    expect(MAX_REPORT_MESSAGE).toBe(16_384);
    expect(await run(["x".repeat(16_385)])).toEqual({
      code: 2,
      out: "",
      err: "El mensaje es demasiado largo: el máximo son 16384 caracteres.\n",
    });
    expect(mocks.build).not.toHaveBeenCalled();
    mocks.build.mockResolvedValue({ name: "b.zip", bytes: BYTES, databaseProblem: null });
    expect((await run([` ${"x".repeat(16_384)} `])).code).toBe(0);
  });

  it("says why it could not save the bundle", async () => {
    mocks.build.mockResolvedValue({ name: "b.zip", bytes: BYTES, databaseProblem: null });
    const locked = folder();
    chmodSync(locked, 0o500);
    const result = await run([], [join(locked, "reports")]);
    expect(result.code).toBe(1);
    expect(result.err).toMatch(/^No se ha podido guardar el informe\. Motivo: Error: EACCES/u);
    expect(existsSync(join(locked, "reports"))).toBe(false);
    expect(await run([], [])).toMatchObject({
      code: 1,
      err: "No se ha podido guardar el informe. Motivo: Error: No hay ninguna carpeta donde guardarlo.\n",
    });
  });
});
