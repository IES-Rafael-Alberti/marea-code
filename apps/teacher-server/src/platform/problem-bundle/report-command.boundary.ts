import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { buildProblemBundle } from "./collect.boundary.js";
import { bundleDay } from "./day.js";
import { failureText } from "./failure.js";

/** As long as a student's report message. */
export const MAX_REPORT_MESSAGE = 16_384;

export const REPORT_USAGE =
  'Uso: marea-teacher report [--day AAAA-MM-DD] ["mensaje"]\n' +
  "Prepara un archivo .zip con lo necesario para investigar los problemas de un día: registros del servidor, informes de los alumnos, diagnósticos y conversaciones con incidencias. Sin --day es el día de hoy, según la hora de este equipo.\n" +
  "El archivo se guarda en este equipo y no se envía a ningún sitio.\n";

export interface ReportCommandOptions {
  readonly arguments: readonly string[];
  readonly installation: string;
  /** Where to save the bundle, tried in order: usually the current folder first. */
  readonly directories: readonly string[];
  readonly now?: () => Date;
  /** What the installer knows about itself. */
  readonly launcher?: object;
  readonly output: { write(text: string): void; error(text: string): void };
}

type Parsed =
  | { readonly help: true }
  | { readonly help: false; readonly day: string | undefined; readonly message: string | null }
  | { readonly error: string };

function parse(argv: readonly string[]): Parsed {
  let day: string | undefined;
  const words: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const argument = String(argv[index]);
    if (argument === "--help" || argument === "-h") return { help: true };
    if (argument === "--day" && day === undefined && index + 1 < argv.length)
      day = String(argv[++index]);
    else if (argument.startsWith("--day=") && day === undefined) day = argument.slice(6);
    else if (argument.startsWith("-")) return { error: REPORT_USAGE };
    else words.push(argument);
  }
  const message = words.join(" ").trim();
  if (message.length > MAX_REPORT_MESSAGE)
    return {
      error: `El mensaje es demasiado largo: el máximo son ${String(MAX_REPORT_MESSAGE)} caracteres.\n`,
    };
  return { help: false, day, message: message === "" ? null : message };
}

/** Bundles made in the same second share a name; later ones get `-2`, `-3`, … up to this. */
export const MAX_SAME_NAME = 100;

/** `name` with `-<copy>` before its extension, from the second copy on. */
function copyName(name: string, copy: number): string {
  if (copy === 1) return name;
  const dot = name.lastIndexOf(".");
  return `${name.slice(0, dot)}-${String(copy)}${name.slice(dot)}`;
}

/**
 * Saves into the first folder that accepts a new file, never replacing one: a name already taken
 * in that folder is tried again with a suffix. The last failure explains the rest.
 */
function save(directories: readonly string[], name: string, bytes: Uint8Array): string {
  let failure: unknown = new Error("No hay ninguna carpeta donde guardarlo.");
  for (const directory of directories)
    for (let copy = 1; copy <= MAX_SAME_NAME; copy++) {
      const path = join(directory, copyName(name, copy));
      try {
        mkdirSync(directory, { recursive: true, mode: 0o700 });
        writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
        return path;
      } catch (error) {
        failure = error;
        // Stryker disable next-line ConditionalExpression: a folder that refuses one name refuses every other the same way.
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") break;
      }
    }
  throw failure;
}

/**
 * `marea-teacher report`: one local zip with everything needed to investigate a day's problems.
 * It never starts or contacts the server, so it also works when the server cannot start.
 */
export async function runReportCommand(options: ReportCommandOptions): Promise<number> {
  const parsed = parse(options.arguments);
  if ("error" in parsed) {
    options.output.error(parsed.error);
    return 2;
  }
  if (parsed.help) {
    options.output.write(REPORT_USAGE);
    return 0;
  }
  const now = (options.now ?? (() => new Date()))();
  const day = bundleDay(parsed.day, now);
  if (day === undefined) {
    options.output.error(
      `La fecha no es válida: ${String(parsed.day)}. Usa el formato AAAA-MM-DD, por ejemplo 2026-12-06.\n`,
    );
    return 2;
  }
  options.output.write(`Preparando el informe del ${day.day} (zona horaria ${day.zone})...\n`);
  const bundle = await buildProblemBundle({
    installation: options.installation,
    day,
    message: parsed.message,
    now,
    ...(options.launcher === undefined ? {} : { launcher: options.launcher }),
  });
  if (bundle.databaseProblem !== null)
    options.output.error(
      `Aviso: no se ha podido leer la base de datos, así que faltan los informes de los alumnos, los diagnósticos y las conversaciones. El informe incluye los registros y el estado de la instalación. Motivo: ${bundle.databaseProblem}\n`,
    );
  let path: string;
  try {
    path = save(options.directories, bundle.name, bundle.bytes);
  } catch (error) {
    options.output.error(`No se ha podido guardar el informe. Motivo: ${failureText(error)}\n`);
    return 1;
  }
  options.output.write(
    `Informe guardado en ${path}\nEnvíalo a quien mantiene Marea por el medio que prefieras. No se ha enviado a ningún sitio.\n`,
  );
  return 0;
}
