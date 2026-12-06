import { createTranslator, parseLocalePreference } from "@marea/i18n";

import { studentClientVersion } from "./client-version.js";
import {
  createStudentLanguagePreferenceStore,
  parseLanguageArguments,
  resolveStudentLocale,
  systemLocaleCandidates,
} from "./interface-locale.boundary.js";
import { runReportCommand, type ReportCommandOptions } from "./report-command.boundary.js";
import { createSavedServerStore } from "./saved-server.boundary.js";
import { parseServerArguments } from "./server-arguments.js";

export interface ManagedReportOptions {
  /** Every argument but `report`, which may include `--lang <locale>` and `--server <url>`. */
  readonly arguments: readonly string[];
  readonly currentDirectory: string;
  readonly installRoot: string;
  readonly stateRoot: string;
  /** The installation's server, used without `--server` or a saved one. */
  readonly serverUrl: string | undefined;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly output: ReportCommandOptions["output"];
}

/**
 * `marea report` as the installer runs it, before checking for updates and without starting the
 * student client: the installed client may be the very thing that fails. It speaks the student's
 * language, ignoring a language variable it cannot use, and the same server as Marea would:
 * `--server`, then the one saved at sign-in, then the installation's.
 */
export async function runManagedReport(
  options: ManagedReportOptions,
  report: (options: ReportCommandOptions) => Promise<number> = runReportCommand,
): Promise<number> {
  const language = parseLanguageArguments(options.arguments);
  if (language.invalid !== undefined) {
    options.output.error(
      `${createTranslator("es").t("student.cli.invalid-language", { option: language.invalid })}\n`,
    );
    return 2;
  }
  const { locale } = resolveStudentLocale({
    commandLine: language.preference,
    environment: parseLocalePreference(options.environment.MAREA_LANG) ?? undefined,
    saved: await createStudentLanguagePreferenceStore(options.stateRoot).load(),
    system: systemLocaleCandidates(options.environment),
  });
  const translator = createTranslator(locale);
  const server = parseServerArguments(language.arguments);
  if (server === undefined) {
    options.output.error(`${translator.t("student.report.usage")}\n`);
    return 2;
  }
  const serverUrl = (
    server.serverUrl ??
    (await createSavedServerStore(options.stateRoot).load()) ??
    options.serverUrl
  )?.trim();
  return report({
    arguments: server.arguments,
    translator,
    output: options.output,
    clientVersion: studentClientVersion(),
    currentDirectory: options.currentDirectory,
    serverUrl: serverUrl === "" ? undefined : serverUrl,
    installRoot: options.installRoot,
    stateRoot: options.stateRoot,
  });
}
