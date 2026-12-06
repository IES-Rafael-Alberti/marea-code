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

export interface ManagedReportOptions {
  /** Everything after `report`, which may include `--lang <locale>`. */
  readonly arguments: readonly string[];
  readonly currentDirectory: string;
  readonly installRoot: string;
  readonly stateRoot: string;
  /** The installation's server, used when the student has no saved one. */
  readonly serverUrl: string | undefined;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly output: ReportCommandOptions["output"];
}

/**
 * `marea report` as the installer runs it, before checking for updates and without starting the
 * student client: the installed client may be the very thing that fails. It speaks the student's
 * language, ignoring a language variable it cannot use, and the same server as Marea would.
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
  const serverUrl =
    (await createSavedServerStore(options.stateRoot).load()) ?? options.serverUrl?.trim();
  return report({
    arguments: language.arguments,
    translator: createTranslator(locale),
    output: options.output,
    clientVersion: studentClientVersion(),
    currentDirectory: options.currentDirectory,
    serverUrl: serverUrl === "" ? undefined : serverUrl,
    installRoot: options.installRoot,
    stateRoot: options.stateRoot,
  });
}
