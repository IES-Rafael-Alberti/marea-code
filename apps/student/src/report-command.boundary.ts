import input from "@inquirer/input";
import select from "@inquirer/select";
import type { Translator } from "@marea/i18n";

import {
  createProblemReport,
  type ProblemReport,
  type ProblemReportRequest,
} from "./problem-report.boundary.js";
import {
  readSavedReport,
  saveProblemReport,
  type SavedReport,
  type SavedReportLocation,
} from "./report-storage.boundary.js";
import {
  probeReportServer,
  savedSessionToken,
  uploadProblemReport,
  type ServerProbe,
  type UploadOutcome,
  type UploadRequest,
} from "./report-upload.boundary.js";
import { terminalIsInteractive } from "./version-gate.boundary.js";

export interface ReportCommandOptions {
  /** Everything after `report`. */
  readonly arguments: readonly string[];
  readonly translator: Translator;
  readonly output: { write(text: string): void; error(text: string): void };
  readonly clientVersion: string;
  readonly currentDirectory: string;
  readonly serverUrl: string | undefined;
  /** The managed installation folder, or undefined when Marea runs without one. */
  readonly installRoot?: string;
  readonly stateRoot: string;
}

export interface ReportCommandRuntime {
  readonly interactive: () => boolean;
  /** A two-way choice whose first answer, `true`, is the default. */
  readonly choose: (message: string, yes: string, no: string) => Promise<boolean>;
  readonly ask: (message: string, required: string) => Promise<string>;
  readonly probe: (serverUrl: string, clientVersion: string) => Promise<ServerProbe>;
  readonly create: (request: ProblemReportRequest) => Promise<ProblemReport>;
  readonly save: (
    report: ProblemReport,
    folders: { readonly stateRoot: string; readonly currentDirectory: string },
  ) => Promise<SavedReportLocation>;
  readonly read: (path: string) => Promise<SavedReport>;
  readonly token: (
    stateRoot: string,
    serverUrl: string,
    projectRoot: string,
  ) => Promise<string | undefined>;
  readonly upload: (request: UploadRequest) => Promise<UploadOutcome>;
}

const production: ReportCommandRuntime = {
  interactive: terminalIsInteractive,
  choose: (message, yes, no) =>
    select({
      message,
      choices: [
        { name: yes, value: true },
        { name: no, value: false },
      ],
    }),
  ask: (message, required) =>
    input({ message, validate: (value) => value.trim().length > 0 || required }),
  probe: (serverUrl, clientVersion) => probeReportServer(serverUrl, clientVersion),
  create: (request) => createProblemReport(request),
  save: (report, folders) => saveProblemReport(report, folders),
  read: readSavedReport,
  token: savedSessionToken,
  upload: (request) => uploadProblemReport(request),
};

export type ReportArguments =
  | { readonly kind: "create"; readonly message: string | null; readonly noMessage: boolean }
  | { readonly kind: "send"; readonly path: string }
  | { readonly kind: "invalid" };

/** `["what", "happened"]`, `["--no-message"]` or `["--send", file]`; any other option is invalid. */
export function parseReportArguments(arguments_: readonly string[]): ReportArguments {
  const [first, path, ...rest] = arguments_;
  if (first === "--send")
    return path !== undefined && rest.length === 0 ? { kind: "send", path } : { kind: "invalid" };
  if (arguments_.length === 1 && first === "--no-message")
    return { kind: "create", message: null, noMessage: true };
  if (arguments_.some((argument) => argument.startsWith("--"))) return { kind: "invalid" };
  const message = arguments_.join(" ").trim();
  return { kind: "create", message: message === "" ? null : message, noMessage: false };
}

/**
 * Without a message on the command line, the student is invited to write one; writing is the
 * default and leaving it out needs a second answer. Undefined: there is no terminal to ask in.
 */
async function askForMessage(
  options: ReportCommandOptions,
  runtime: ReportCommandRuntime,
): Promise<string | null | undefined> {
  if (!runtime.interactive()) return undefined;
  const i18n = options.translator;
  options.output.write(`${i18n.t("student.report.message-hint")}\n`);
  const write =
    (await runtime.choose(
      i18n.t("student.report.message-question"),
      i18n.t("student.report.message-write"),
      i18n.t("student.report.message-skip"),
    )) ||
    !(await runtime.choose(
      i18n.t("student.report.message-confirm"),
      i18n.t("student.report.message-confirm-yes"),
      i18n.t("student.report.message-confirm-no"),
    ));
  if (!write) return null;
  const written = (
    await runtime.ask(i18n.t("student.report.message-label"), i18n.t("student.auth.required"))
  ).trim();
  return written.length > 0 ? written : null;
}

const resendCommand = (path: string) => `marea report --send "${path}"`;

/** Why a report was not sent, for every outcome but `sent` and `too-large`. */
function notSentReason(
  i18n: Translator,
  outcome: Exclude<UploadOutcome, { kind: "sent" | "too-large" }> | undefined,
): string {
  if (outcome === undefined) return i18n.t("student.report.not-sent-no-server");
  if (outcome.kind === "rejected")
    return i18n.t("student.report.not-sent-rejected", { status: String(outcome.status) });
  return i18n.t(`student.report.not-sent-${outcome.kind}`);
}

/**
 * Sends a saved report once and tells the student what happened; 0 only when the server has it.
 * The saved file stays either way, ready to send again or to hand over.
 */
async function deliver(
  report: UploadRequest["report"],
  path: string,
  options: ReportCommandOptions,
  runtime: ReportCommandRuntime,
  probe?: ServerProbe,
): Promise<number> {
  const { output, translator: i18n, serverUrl } = options;
  let outcome: UploadOutcome | undefined;
  if (serverUrl !== undefined) {
    output.write(`${i18n.t("student.report.sending")}\n`);
    outcome = await runtime.upload({
      serverUrl,
      probe: probe ?? (await runtime.probe(serverUrl, options.clientVersion)),
      report,
      token: await runtime.token(options.stateRoot, serverUrl, options.currentDirectory),
    });
  }
  if (outcome?.kind === "sent") {
    const key = outcome.identified ? "student.report.sent" : "student.report.sent-unidentified";
    output.write(`${i18n.t(key, { reportId: outcome.reportId })}\n`);
    if (outcome.trimmed) output.write(`${i18n.t("student.report.sent-trimmed")}\n`);
    return 0;
  }
  if (outcome?.kind === "too-large") {
    output.error(`${i18n.t("student.report.not-sent-too-large", { path })}\n`);
    return 1;
  }
  output.error(
    `${notSentReason(i18n, outcome)}\n${i18n.t("student.report.resend-hint", { command: resendCommand(path) })}\n`,
  );
  return 1;
}

async function createAndDeliver(
  message: string | null,
  options: ReportCommandOptions,
  runtime: ReportCommandRuntime,
): Promise<number> {
  const { output, translator: i18n, serverUrl } = options;
  output.write(`${i18n.t("student.report.collecting")}\n`);
  const probe =
    serverUrl === undefined ? undefined : await runtime.probe(serverUrl, options.clientVersion);
  const report = await runtime.create({
    message,
    clientVersion: options.clientVersion,
    locale: i18n.locale,
    currentDirectory: options.currentDirectory,
    installRoot: options.installRoot,
    stateRoot: options.stateRoot,
    serverUrl,
    server: probe?.description ?? { origin: null },
  });
  const { path, fallback } = await runtime.save(report, {
    stateRoot: options.stateRoot,
    currentDirectory: options.currentDirectory,
  });
  output.write(`${i18n.t("student.report.saved", { path })}\n`);
  if (fallback) output.error(`${i18n.t("student.report.saved-here-warning")}\n`);
  return deliver(report, path, options, runtime, probe);
}

async function runParsed(
  parsed: Exclude<ReportArguments, { kind: "invalid" }>,
  options: ReportCommandOptions,
  runtime: ReportCommandRuntime,
): Promise<number> {
  const { output, translator: i18n } = options;
  if (parsed.kind === "send") {
    const saved = await runtime.read(parsed.path);
    if (saved.kind === "report") return deliver(saved.report, parsed.path, options, runtime);
    const key =
      saved.kind === "too-large"
        ? "student.report.not-sent-too-large"
        : "student.report.send-invalid";
    output.error(`${i18n.t(key, { path: parsed.path })}\n`);
    return 1;
  }
  const message =
    parsed.message ?? (parsed.noMessage ? null : await askForMessage(options, runtime));
  if (message !== undefined) return createAndDeliver(message, options, runtime);
  output.error(`${i18n.t("student.report.message-required")}\n`);
  return 2;
}

/**
 * `marea report ["what happened"]` saves a full problem report and sends it to the teacher's
 * server when it accepts reports. It never starts a session or an agent, so it works when Marea
 * itself cannot start. `marea report --send <file>` sends a saved report again.
 */
export async function runReportCommand(
  options: ReportCommandOptions,
  runtime: ReportCommandRuntime = production,
): Promise<number> {
  const parsed = parseReportArguments(options.arguments);
  if (parsed.kind === "invalid") {
    options.output.error(`${options.translator.t("student.report.usage")}\n`);
    return 2;
  }
  try {
    return await runParsed(parsed, options, runtime);
  } catch (error) {
    // Ctrl+C at a question leaves quietly, like any other cancelled command.
    if (error instanceof Error && error.name === "ExitPromptError") return 130;
    options.output.error(`${options.translator.t("student.report.failed")}\n`);
    return 1;
  }
}
