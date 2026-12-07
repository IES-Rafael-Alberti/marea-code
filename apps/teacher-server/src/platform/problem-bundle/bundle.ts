import { sessionMarkdown } from "../../session-export/render.js";
import { readme } from "./bundle-readme.js";
import type { Pause } from "./cooperative.js";
import { correlation } from "./correlation.js";
import {
  SESSION_GONE,
  type DatabaseEvidence,
  type SessionEntry,
  type StudentReportEntry,
} from "./database.boundary.js";
import type { BundleDay } from "./day.js";
import { failureText } from "./failure.js";
import type { InstallationEvidence } from "./installation.boundary.js";
import { redactJson, redactJsonInSteps, redactJsonText, redactTextInSteps } from "./redaction.js";
import type { DayLog } from "./server-log-reader.boundary.js";

export interface BundleFile {
  readonly name: string;
  readonly content: string;
}

export interface BundleLimits {
  /** Uncompressed content of every file but the README; the lowest-priority files go first. */
  readonly totalBytes: number;
  /** The newest lines of the day's server log that are kept. */
  readonly logBytes: number;
  /** teacher-incidents.json, whose oldest server errors go first. */
  readonly incidentBytes: number;
  /** A larger session is left out before it is read: stored event bytes, events or calls. */
  readonly sessionBytes: number;
  readonly sessionEvents: number;
}

/** A bundle stays well below what a teacher can attach to an e-mail once compressed. */
export const BUNDLE_LIMITS: BundleLimits = {
  totalBytes: 96 * 1_048_576,
  logBytes: 16 * 1_048_576,
  incidentBytes: 4 * 1_048_576,
  sessionBytes: 8 * 1_048_576,
  sessionEvents: 5_000,
};

export interface BundleInput {
  readonly generatedAt: string;
  readonly day: BundleDay;
  readonly message: string | null;
  readonly installation: InstallationEvidence;
  readonly log: DayLog;
  /** Null when the database could not be read; `databaseProblem` then says why. */
  readonly database: DatabaseEvidence | null;
  readonly databaseProblem: string | null;
  /** Whether the database was read as an immutable file. */
  readonly databaseImmutable: boolean;
}

/**
 * Part of the bundle, in priority order. Its contents are produced only when `estimate`, a lower
 * bound of their size, still fits; a text instead of files says why it can no longer be read.
 */
interface Candidate {
  readonly name: string;
  readonly estimate: number;
  /** Why it is left out without reading it. */
  readonly refused?: string;
  /** What the README says about it once included, such as what it leaves out. */
  readonly note?: string | undefined;
  produce(): readonly BundleFile[] | string | Promise<readonly BundleFile[] | string>;
}

export const bytesOf = (files: readonly BundleFile[]) =>
  files.reduce((total, file) => total + Buffer.byteLength(file.content), 0);
/** Every JSON member goes through here, so none keeps a secret. */
const json = (value: unknown) => `${JSON.stringify(redactJson(value), null, 2)}\n`;
/** A Marea identifier as a portable file name (no `:` on Windows). */
const fileName = (id: string) => id.replace(/[^A-Za-z0-9._-]/gu, "_");

async function lines(values: readonly unknown[], pause: Pause): Promise<string> {
  let text = "";
  for (const value of values) {
    await pause();
    text += `${JSON.stringify(redactJson(value))}\n`;
  }
  return text;
}

function known(name: string, content: string, note?: string): Candidate {
  const files = [{ name, content }];
  return {
    name,
    estimate: bytesOf(files),
    note,
    produce: () => files,
  };
}

/**
 * The teacher's message and the newest server errors that fit in `limit` bytes, one error per
 * line, with a note of how many older ones were left out.
 */
async function incidents(
  message: string | null,
  errors: readonly object[],
  limit: number,
  pause: Pause,
): Promise<Candidate> {
  const head = `{\n  "message": ${JSON.stringify(redactJson(message))},\n  "serverErrors": [`;
  const kept: string[] = [];
  let bytes = Buffer.byteLength(`${head}\n  ]\n}\n`);
  for (const error of errors.toReversed()) {
    await pause();
    const entry = `\n    ${JSON.stringify(redactJson(error))}`;
    // An entry, and the comma that separates it from the newer one already kept.
    bytes += Buffer.byteLength(entry) + Math.min(kept.length, 1);
    if (bytes > limit) break;
    kept.push(entry);
  }
  const omitted = errors.length - kept.length;
  const body = kept.length === 0 ? "]" : `${kept.toReversed().join(",")}\n  ]`;
  return known(
    "teacher-incidents.json",
    `${head}${body}\n}\n`,
    omitted === 0
      ? undefined
      : `teacher-incidents.json: ${String(omitted)} older server errors left out (size limit of ${String(limit)} bytes); logs/server.jsonl may still hold them.`,
  );
}

async function databaseCandidates(
  day: BundleDay,
  database: DatabaseEvidence,
  pause: Pause,
): Promise<readonly Candidate[]> {
  return [
    known("correlation.json", json(correlation(day, database))),
    known("turn-diagnostics.jsonl", await lines(database.turnDiagnostics ?? [], pause)),
    known("provider-attempts.jsonl", await lines(database.attempts ?? [], pause)),
    // Summaries only: JSON leaves out each entry's loader.
    known("student-reports/index.json", json(database.reports ?? [])),
  ];
}

function reportCandidate(report: StudentReportEntry, pause: Pause): Candidate {
  const name = `student-reports/${fileName(report.reportId)}.json`;
  return {
    name,
    estimate: report.rawBytes,
    produce: async () => {
      const text = await report.load();
      return text === undefined
        ? SESSION_GONE.deleted
        : [{ name, content: await redactJsonText(text, pause) }];
    },
  };
}

function sessionCandidate(session: SessionEntry, limits: BundleLimits, pause: Pause): Candidate {
  const base = `conversations/${fileName(session.runId)}`;
  const { bytes, events, attempts } = session.size;
  const large = bytes > limits.sessionBytes || Math.max(events, attempts) > limits.sessionEvents;
  return {
    name: `${base}.md and .json`,
    estimate: bytes,
    ...(large
      ? {
          refused: `the session is too large (${String(bytes)} bytes in ${String(events)} events, ${String(attempts)} calls; at most ${String(limits.sessionBytes)} bytes and ${String(limits.sessionEvents)} events or calls).`,
        }
      : {}),
    produce: async () => {
      const loaded = session.load();
      if (typeof loaded === "string") return loaded;
      const markdown = await redactTextInSteps(sessionMarkdown(loaded), pause);
      const value = await redactJsonInSteps(loaded, pause);
      return [
        { name: `${base}.md`, content: markdown },
        { name: `${base}.json`, content: `${JSON.stringify(value, null, 2)}\n` },
      ];
    },
  };
}

/** Everything the bundle may hold, what explains the incidents first and bulky evidence last. */
async function candidates(
  input: BundleInput,
  limits: BundleLimits,
  pause: Pause,
): Promise<readonly Candidate[]> {
  const database = input.database;
  return [
    // Serialized from values, so the JSON stays valid; json() redacts them once more.
    ...input.installation.files.map((file) => known(file.name, json(file.value))),
    await incidents(input.message, input.log.errors, limits.incidentBytes, pause),
    ...(database === null ? [] : await databaseCandidates(input.day, database, pause)),
    known("logs/server.jsonl", input.log.text),
    ...(database?.reports ?? []).map((report) => reportCandidate(report, pause)),
    ...(database?.sessions ?? []).map((session) => sessionCandidate(session, limits, pause)),
  ];
}

/** Adds candidates while they fit, reading each only once its lower bound still fits. */
async function fill(all: readonly Candidate[], limits: BundleLimits, pause: Pause) {
  const included: BundleFile[] = [];
  const notes: string[] = [];
  let used = 0;
  for (const candidate of all) {
    await pause();
    if (candidate.refused !== undefined) {
      notes.push(`Left out ${candidate.name}: ${candidate.refused}`);
      continue;
    }
    if (used + candidate.estimate > limits.totalBytes) {
      notes.push(
        `Left out to keep the bundle small: ${candidate.name} (${String(candidate.estimate)} bytes or more).`,
      );
      continue;
    }
    let files: readonly BundleFile[] | string;
    try {
      files = await candidate.produce();
    } catch (error) {
      notes.push(`Left out ${candidate.name}: it could not be read (${failureText(error)}).`);
      continue;
    }
    if (typeof files === "string") {
      notes.push(`Left out ${candidate.name}: ${files}`);
      continue;
    }
    const size = bytesOf(files);
    if (used + size > limits.totalBytes) {
      notes.push(`Left out to keep the bundle small: ${candidate.name} (${String(size)} bytes).`);
      continue;
    }
    included.push(...files);
    if (candidate.note !== undefined) notes.push(candidate.note);
    used += size;
  }
  return { included, notes };
}

/**
 * The bundle's files, README first, within `limits`. Long work is split into bounded steps with
 * `pause` between them, so a running server keeps answering while it builds a bundle.
 */
export async function bundleFiles(
  input: BundleInput,
  pause: Pause,
  limits: BundleLimits = BUNDLE_LIMITS,
): Promise<readonly BundleFile[]> {
  const { included, notes } = await fill(await candidates(input, limits, pause), limits, pause);
  return [{ name: "README.txt", content: readme(input, included, notes) }, ...included];
}

const two = (value: number) => String(value).padStart(2, "0");

/** `marea-report-<day>-<HHMMSS>.zip`, with the server-local time it was made. */
export function bundleName(day: string, generatedAt: Date): string {
  const time = [generatedAt.getHours(), generatedAt.getMinutes(), generatedAt.getSeconds()]
    .map(two)
    .join("");
  return `marea-report-${day}-${time}.zip`;
}
