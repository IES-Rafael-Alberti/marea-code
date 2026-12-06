import { createTranslator } from "@marea/i18n";
import { describe, expect, it, vi } from "vitest";

import type { ProblemReport } from "./problem-report.boundary.js";
import {
  parseReportArguments,
  runReportCommand,
  type ReportCommandOptions,
  type ReportCommandRuntime,
} from "./report-command.boundary.js";
import type { ServerProbe } from "./report-upload.boundary.js";

const SERVER = "https://teacher.example";
const PATH = "/state/reports/marea-report-x.json";
const REPORT_ID = "report:00000000-0000-4000-8000-000000000001";
const report: ProblemReport = {
  format: "marea-problem-report",
  formatVersion: 1,
  reportId: REPORT_ID,
  createdAt: "2026-12-06T10:00:00.000Z",
  message: null,
  client: {},
  server: {},
  environment: {},
  installation: [],
  state: [],
};
const probe: ServerProbe = { description: { origin: SERVER, status: 200 }, capabilities: [] };

function setup(
  overrides: Partial<ReportCommandOptions> = {},
  runtimeOverrides: Partial<ReportCommandRuntime> = {},
) {
  const writes: string[] = [];
  const errors: string[] = [];
  const runtime = {
    interactive: vi.fn(() => false),
    choose: vi.fn().mockResolvedValue(true),
    ask: vi.fn().mockResolvedValue("It froze"),
    probe: vi.fn().mockResolvedValue(probe),
    create: vi.fn().mockResolvedValue(report),
    save: vi.fn().mockResolvedValue({ path: PATH, fallback: false }),
    read: vi.fn().mockResolvedValue({ kind: "report", report }),
    token: vi.fn().mockResolvedValue("token"),
    upload: vi
      .fn()
      .mockResolvedValue({ kind: "sent", reportId: REPORT_ID, identified: true, trimmed: false }),
    ...runtimeOverrides,
  } satisfies ReportCommandRuntime;
  const options: ReportCommandOptions = {
    arguments: ["It", "froze"],
    translator: createTranslator("es"),
    output: { write: (text) => writes.push(text), error: (text) => errors.push(text) },
    clientVersion: "1.2.3",
    currentDirectory: "/courses/project",
    serverUrl: SERVER,
    installRoot: "/install",
    stateRoot: "/state",
    ...overrides,
  };
  return { options, runtime, writes, errors, run: () => runReportCommand(options, runtime) };
}

describe("parseReportArguments", () => {
  it.each([
    [[], { kind: "create", message: null, noMessage: false }],
    [["  "], { kind: "create", message: null, noMessage: false }],
    [[" It", "froze "], { kind: "create", message: "It froze", noMessage: false }],
    [["--no-message"], { kind: "create", message: null, noMessage: true }],
    [["--send", "a.json"], { kind: "send", path: "a.json" }],
    [["--send"], { kind: "invalid" }],
    [["--send", "a.json", "b"], { kind: "invalid" }],
    [["--no-message", "x"], { kind: "invalid" }],
    [["x", "--no-message"], { kind: "invalid" }],
    [["--help"], { kind: "invalid" }],
    [["it", "-v"], { kind: "create", message: "it -v", noMessage: false }],
  ])("reads %j", (arguments_, expected) => {
    expect(parseReportArguments(arguments_)).toEqual(expected);
  });
});

describe("runReportCommand", () => {
  it("saves, sends and confirms a report attached to the student", async () => {
    const { run, runtime, writes, errors } = setup();
    expect(await run()).toBe(0);
    expect(runtime.interactive).not.toHaveBeenCalled();
    expect(runtime.probe).toHaveBeenCalledTimes(1);
    expect(runtime.probe).toHaveBeenCalledWith(SERVER, "1.2.3");
    expect(runtime.create).toHaveBeenCalledWith({
      message: "It froze",
      clientVersion: "1.2.3",
      locale: "es",
      currentDirectory: "/courses/project",
      installRoot: "/install",
      stateRoot: "/state",
      serverUrl: SERVER,
      server: probe.description,
    });
    expect(runtime.save).toHaveBeenCalledWith(report, {
      stateRoot: "/state",
      currentDirectory: "/courses/project",
    });
    expect(runtime.token).toHaveBeenCalledWith("/state", SERVER, "/courses/project");
    expect(runtime.upload).toHaveBeenCalledWith({
      serverUrl: SERVER,
      probe,
      report,
      token: "token",
    });
    expect(writes).toEqual([
      "Preparando el informe con los registros de Marea…\n",
      `Informe guardado en ${PATH}\n`,
      "Enviando el informe al servidor del profesor…\n",
      `Informe enviado al profesor junto con tu sesión (${REPORT_ID}).\n`,
    ]);
    expect(errors).toEqual([]);
  });

  it("says when the report reached the teacher without identifying the student", async () => {
    const { run, writes } = setup(
      { translator: createTranslator("en") },
      {
        upload: vi.fn().mockResolvedValue({
          kind: "sent",
          reportId: REPORT_ID,
          identified: false,
          trimmed: false,
        }),
      },
    );
    expect(await run()).toBe(0);
    expect(writes.at(-1)).toBe(
      `Report sent to your teacher without identifying you, because no session is signed in for this project (${REPORT_ID}).\n`,
    );
  });

  it("saves without asking any server when none is configured", async () => {
    const { run, runtime, writes, errors } = setup({ serverUrl: undefined });
    expect(await run()).toBe(1);
    expect(runtime.probe).not.toHaveBeenCalled();
    expect(runtime.upload).not.toHaveBeenCalled();
    expect(runtime.create).toHaveBeenCalledWith(
      expect.objectContaining({ server: { origin: null }, serverUrl: undefined }),
    );
    expect(writes).toEqual([
      "Preparando el informe con los registros de Marea…\n",
      `Informe guardado en ${PATH}\n`,
    ]);
    expect(errors).toEqual([
      `El informe no se ha enviado porque no hay ningún servidor configurado.\nPuedes reenviarlo más tarde con: marea report --send "${PATH}". También puedes entregar ese archivo a tu profesor.\n`,
    ]);
  });

  it.each([
    [
      { kind: "unreachable" },
      "El informe no se ha enviado porque no se ha podido contactar con el servidor del profesor.",
    ],
    [
      { kind: "unsupported" },
      "El informe no se ha enviado porque el servidor del profesor es de una versión que todavía no recibe informes.",
    ],
    [
      { kind: "rejected", status: 500 },
      "El informe no se ha enviado porque el servidor lo ha rechazado (código 500).",
    ],
    [
      { kind: "rate-limited" },
      "El servidor del profesor ha recibido demasiados informes seguidos y no ha aceptado este. Puede que ya le haya llegado; espera unos minutos antes de reenviarlo.",
    ],
    [
      { kind: "share-full" },
      "El servidor del profesor ya tiene muchos informes tuyos recientes y no acepta más por ahora. Conserva el archivo e inténtalo otro día, o entrégaselo a tu profesor.",
    ],
    [
      { kind: "too-slow" },
      "El informe no se ha enviado porque la conexión ha sido demasiado lenta.",
    ],
    [
      { kind: "busy" },
      "El informe no se ha enviado porque el servidor del profesor está ocupado o lleno en este momento.",
    ],
    [
      { kind: "conflict" },
      "El servidor ya tiene un informe distinto con el mismo identificador, así que no ha aceptado este. Entrega el archivo a tu profesor.",
    ],
  ] as const)("explains how to send it again when %j", async (outcome, reason) => {
    const { run, errors } = setup({}, { upload: vi.fn().mockResolvedValue(outcome) });
    expect(await run()).toBe(1);
    expect(errors).toEqual([
      `${reason}\nPuedes reenviarlo más tarde con: marea report --send "${PATH}". También puedes entregar ese archivo a tu profesor.\n`,
    ]);
  });

  it("says when only part of the report fitted in the upload", async () => {
    const { run, writes } = setup(
      {},
      {
        upload: vi.fn().mockResolvedValue({
          ...{ kind: "sent", reportId: REPORT_ID, identified: true, trimmed: false },
          trimmed: true,
        }),
      },
    );
    expect(await run()).toBe(0);
    expect(writes.slice(-2)).toEqual([
      `Informe enviado al profesor junto con tu sesión (${REPORT_ID}).\n`,
      "Para que cupiera, el informe enviado no incluye el contenido de algunos archivos. El archivo guardado sí está completo.\n",
    ]);
  });

  it("warns not to share a report saved in the current folder", async () => {
    const { run, writes, errors } = setup(
      { translator: createTranslator("en") },
      { save: vi.fn().mockResolvedValue({ path: "/courses/project/r.json", fallback: true }) },
    );
    expect(await run()).toBe(0);
    expect(writes[1]).toBe("Report saved in /courses/project/r.json\n");
    expect(errors).toEqual([
      "The report could not be saved in Marea's folder, so it is in the current folder. It contains your conversation: do not commit it to Git or share it publicly.\n",
    ]);
  });

  it("asks to hand over a report too large to send", async () => {
    const { run, errors } = setup({}, { upload: vi.fn().mockResolvedValue({ kind: "too-large" }) });
    expect(await run()).toBe(1);
    expect(errors).toEqual([
      `El informe es demasiado grande para enviarlo. Entrega a tu profesor el archivo ${PATH}\n`,
    ]);
  });

  it("does not ask in a terminal that cannot answer and explains the options", async () => {
    const { run, runtime, errors, writes } = setup({ arguments: [] });
    expect(await run()).toBe(2);
    expect(runtime.choose).not.toHaveBeenCalled();
    expect(runtime.create).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(errors).toEqual([
      'Escribe qué ha pasado entre comillas: marea report "no he podido iniciar". Para preparar el informe sin mensaje, usa: marea report --no-message\n',
    ]);
  });

  it("prepares a report without a message when asked explicitly", async () => {
    const { run, runtime } = setup({ arguments: ["--no-message"] });
    expect(await run()).toBe(0);
    expect(runtime.interactive).not.toHaveBeenCalled();
    expect(runtime.create).toHaveBeenCalledWith(expect.objectContaining({ message: null }));
  });

  it("invites the student to write a message, writing being the default", async () => {
    const { run, runtime, writes } = setup(
      { arguments: [] },
      { interactive: vi.fn(() => true), ask: vi.fn().mockResolvedValue("  Se cerró  ") },
    );
    expect(await run()).toBe(0);
    expect(writes[0]).toBe(
      'Puedes explicar qué ha pasado con: marea report "no he podido iniciar"\n',
    );
    expect(runtime.choose).toHaveBeenCalledOnce();
    expect(runtime.choose).toHaveBeenCalledWith(
      "¿Quieres escribir ahora un mensaje para el informe?",
      "Sí, escribir un mensaje",
      "No, enviarlo sin mensaje",
    );
    expect(runtime.ask).toHaveBeenCalledWith("¿Qué ha pasado?", "Este campo es obligatorio.");
    expect(runtime.create).toHaveBeenCalledWith(expect.objectContaining({ message: "Se cerró" }));
  });

  it("sends without a message only after a confirmation", async () => {
    const { run, runtime } = setup(
      { arguments: [] },
      {
        interactive: vi.fn(() => true),
        choose: vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true),
      },
    );
    expect(await run()).toBe(0);
    expect(runtime.choose).toHaveBeenCalledTimes(2);
    expect(runtime.choose).toHaveBeenLastCalledWith(
      "¿Enviar el informe sin mensaje? Explicar qué ha pasado ayuda mucho a encontrar el problema.",
      "Sí, enviarlo sin mensaje",
      "No, escribir un mensaje",
    );
    expect(runtime.ask).not.toHaveBeenCalled();
    expect(runtime.create).toHaveBeenCalledWith(expect.objectContaining({ message: null }));
  });

  it("asks for the message when the student changes their mind", async () => {
    const { run, runtime } = setup(
      { arguments: [] },
      {
        interactive: vi.fn(() => true),
        choose: vi.fn().mockResolvedValue(false),
      },
    );
    expect(await run()).toBe(0);
    expect(runtime.ask).toHaveBeenCalledTimes(1);
    expect(runtime.create).toHaveBeenCalledWith(expect.objectContaining({ message: "It froze" }));
  });

  it("treats a blank answer as no message", async () => {
    const { run, runtime } = setup(
      { arguments: [] },
      { interactive: vi.fn(() => true), ask: vi.fn().mockResolvedValue("   ") },
    );
    expect(await run()).toBe(0);
    expect(runtime.create).toHaveBeenCalledWith(expect.objectContaining({ message: null }));
  });

  it("leaves quietly when a question is cancelled", async () => {
    const cancelled = Object.assign(new Error("closed"), { name: "ExitPromptError" });
    const { run, errors, runtime } = setup(
      { arguments: [] },
      { interactive: vi.fn(() => true), choose: vi.fn().mockRejectedValue(cancelled) },
    );
    expect(await run()).toBe(130);
    expect(errors).toEqual([]);
    expect(runtime.create).not.toHaveBeenCalled();
  });

  it.each([
    ["collecting", ["x"], { create: vi.fn().mockRejectedValue(new Error("boom")) }],
    ["saving", ["x"], { save: vi.fn().mockRejectedValue(new Error("read-only")) }],
    ["a question", [], { interactive: vi.fn(() => true), choose: vi.fn().mockRejectedValue("x") }],
    [
      "a question with an error-like answer",
      [],
      {
        interactive: vi.fn(() => true),
        choose: vi.fn().mockRejectedValue({ name: "ExitPromptError" }),
      },
    ],
  ])("reports a failure while %s", async (_name, arguments_, runtime) => {
    const { run, errors } = setup({ arguments: arguments_ }, runtime);
    expect(await run()).toBe(1);
    expect(errors).toEqual([
      "No se ha podido preparar el informe. Vuelve a intentarlo o avisa al profesor.\n",
    ]);
  });

  it("explains its usage for unknown options", async () => {
    const { run, errors, runtime } = setup({
      arguments: ["--bogus"],
      translator: createTranslator("en"),
    });
    expect(await run()).toBe(2);
    expect(runtime.create).not.toHaveBeenCalled();
    expect(errors).toEqual([
      "Usage: marea report [\"what happened\"]\n       marea report --no-message\n       marea report --send <file>\n\nPrepare a problem report with all of Marea's logs, save it on this computer and send it to the teacher's server. --send sends a saved report again.\n",
    ]);
  });

  describe("--send", () => {
    it("sends a saved report again after asking the server", async () => {
      const { run, runtime, writes } = setup({ arguments: ["--send", "saved.json"] });
      expect(await run()).toBe(0);
      expect(runtime.read).toHaveBeenCalledWith("saved.json");
      expect(runtime.create).not.toHaveBeenCalled();
      expect(runtime.save).not.toHaveBeenCalled();
      expect(runtime.probe).toHaveBeenCalledWith(SERVER, "1.2.3");
      expect(runtime.upload).toHaveBeenCalledWith({
        serverUrl: SERVER,
        probe,
        report,
        token: "token",
      });
      expect(writes).toEqual([
        "Enviando el informe al servidor del profesor…\n",
        `Informe enviado al profesor junto con tu sesión (${REPORT_ID}).\n`,
      ]);
    });

    it("refuses a file that is not a Marea report", async () => {
      const { run, runtime, errors } = setup(
        { arguments: ["--send", "photo.png"] },
        { read: vi.fn().mockResolvedValue({ kind: "invalid" }) },
      );
      expect(await run()).toBe(1);
      expect(runtime.upload).not.toHaveBeenCalled();
      expect(errors).toEqual(["photo.png no es un informe de Marea que se pueda enviar.\n"]);
    });

    it("says a file too large to be a report is too large, not something else", async () => {
      const { run, runtime, errors } = setup(
        { arguments: ["--send", "big.json"] },
        { read: vi.fn().mockResolvedValue({ kind: "too-large" }) },
      );
      expect(await run()).toBe(1);
      expect(runtime.upload).not.toHaveBeenCalled();
      expect(errors).toEqual([
        "El informe es demasiado grande para enviarlo. Entrega a tu profesor el archivo big.json\n",
      ]);
    });

    it("keeps pointing to the same file when it still cannot be sent", async () => {
      const { run, errors } = setup(
        { arguments: ["--send", "saved.json"] },
        { upload: vi.fn().mockResolvedValue({ kind: "unreachable" }) },
      );
      expect(await run()).toBe(1);
      expect(errors[0]).toContain('marea report --send "saved.json"');
    });
  });
});
