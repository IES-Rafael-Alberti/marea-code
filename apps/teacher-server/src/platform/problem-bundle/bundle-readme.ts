import type { BundleFile, BundleInput } from "./bundle.js";
import { failedAttempts } from "./correlation.js";
import type { DatabaseEvidence } from "./database.boundary.js";
import { redactText } from "./redaction.js";

function count(values: readonly unknown[] | null | undefined): string {
  return values === null || values === undefined ? "unavailable" : String(values.length);
}

/** `line` with the count in it, when something was counted. */
function counted(value: number, line: (count: string) => string): readonly string[] {
  return value > 0 ? [line(String(value))] : [];
}

/** What the database part leaves out. */
function databaseParts(database: DatabaseEvidence): readonly string[] {
  const { limits } = database;
  return [
    ...database.problems,
    ...counted(
      database.omittedTurnDiagnostics,
      (n) => `Turn diagnostics: ${n} newer ones left out (count or size limit).`,
    ),
    ...counted(
      database.unreadableTurnDiagnostics,
      (n) => `Turn diagnostics: ${n} stored events could not be read and were skipped.`,
    ),
    ...(database.attemptsTruncated
      ? ["Provider attempts: more than the limit; the oldest are included."]
      : []),
    ...counted(
      database.uncorrelatedRequests,
      (n) =>
        `Provider attempts: ${n} diagnosed requests past the first ${String(limits.correlatedRequests)} were not looked up on other days.`,
    ),
    ...counted(
      database.truncatedRequests,
      (n) =>
        `Provider attempts: ${n} diagnosed requests have more than ${String(limits.attemptsPerRequest)} calls; only the first ${String(limits.attemptsPerRequest)} of each were looked up.`,
    ),
    ...counted(
      database.omittedSessions,
      (n) => `Conversations: ${n} sessions with incidents left out.`,
    ),
  ];
}

/** Every part of the bundle that is missing or incomplete, and why. */
function missingParts(input: BundleInput, notes: readonly string[]): readonly string[] {
  const { database, log } = input;
  return [
    ...(input.databaseProblem === null ? [] : [`Database: ${input.databaseProblem}`]),
    ...(input.databaseImmutable
      ? ["Database: read as immutable: uncheckpointed changes would not be included."]
      : []),
    ...input.installation.problems,
    ...(log.missing ? ["Server log: no log file for this day."] : []),
    ...counted(log.omittedLines, (n) => `Server log: ${n} older lines left out (size limit).`),
    ...counted(log.unreadableLines, (n) => `Server log: ${n} unreadable lines skipped.`),
    ...(database === null ? [] : databaseParts(database)),
    ...notes,
  ];
}

const sizeOf = (file: BundleFile) => Buffer.byteLength(file.content);

export function readme(
  input: BundleInput,
  included: readonly BundleFile[],
  notes: readonly string[],
): string {
  const { database, installation } = input;
  const problems = missingParts(input, notes);
  const conversations = included.filter(
    (file) => file.name.startsWith("conversations/") && file.name.endsWith(".md"),
  );
  return [
    "Marea problem report bundle, format 2",
    "",
    "Made by the teacher's server for Marea's developers. It was saved locally and never uploaded.",
    "Secrets (API keys, tokens, passwords) were removed. Conversations and student reports still",
    "contain names and classroom content: share this file only with Marea's developers.",
    "",
    `Generated: ${input.generatedAt}`,
    `Day: ${input.day.day} (server time zone ${input.day.zone})`,
    `UTC interval: ${input.day.from} to ${input.day.to} (end excluded)`,
    `Server version: ${installation.serverVersion ?? "unknown"}`,
    `Database schema: ${installation.schemaVersion === null ? "unknown" : String(installation.schemaVersion)} (this program supports ${String(installation.supportedSchemaVersion)})`,
    "",
    "Teacher's message:",
    input.message === null ? "(none)" : redactText(input.message),
    "",
    "Counts:",
    `  Student problem reports: ${count(database?.reports)}`,
    `  Turn diagnostics: ${count(database?.turnDiagnostics)}`,
    `  Provider attempts: ${count(database?.attempts)} (${String(failedAttempts(database).length)} failed)`,
    `  Conversations of sessions with incidents: ${String(conversations.length)}`,
    `  Server log lines: ${String(input.log.lines)}`,
    `  Server errors in the log: ${String(input.log.errors.length)}`,
    "",
    "Missing or incomplete parts:",
    ...(problems.length === 0 ? ["  (none)"] : problems.map((problem) => `  - ${problem}`)),
    "",
    "Contents:",
    "  README.txt: this index.",
    ...included.map((file) => `  ${file.name} (${String(sizeOf(file))} bytes)`),
    "",
    "Layout: server/ installation status and sanitized settings; teacher-incidents.json the",
    "teacher's message and the server errors of the day; correlation.json each incident with its",
    "run, request and provider references (such as openrouter:gen-...): every failed provider call",
    "counted above, of sessions and of class reports, is one provider-failure incident there;",
    "turn-diagnostics.jsonl and provider-attempts.jsonl the stored records, with the calls of a",
    "diagnosed request even when they started on another day; logs/server.jsonl the server's own",
    "log; student-reports/ the reports students sent; conversations/ sessions with incidents only.",
    "Turn diagnostics are chosen by when the student's computer recorded them: the server does not",
    "keep when it received them.",
    "",
  ].join("\n");
}
