import { lstat, open, readdir } from "node:fs/promises";
import { join } from "node:path";

/** One file of the installation or the student's state, as it goes into a problem report. */
export interface ReportFile {
  /** Relative to the collected folder, always with forward slashes. */
  readonly path: string;
  readonly bytes: number;
  /** The newest part of the file when it is larger than the per-file limit. */
  readonly text?: string;
  readonly truncated?: true;
  /** `unchecked`: its secrets could not all be learned, so its content is left out. */
  readonly omitted?: "binary" | "budget" | "excluded" | "unreadable" | "unchecked";
  /**
   * Collection only, never saved: the characters at the start of `text` read only so that the
   * rules see what comes before the tail, dropped once the text is redacted.
   */
  readonly leadIn?: number;
  /** Collection only, never saved: the secrets in this file could not all be learned. */
  readonly unlearned?: true;
}

/**
 * Learns from a text, which `atEnd` says ends where its file does; false once nothing more can be
 * learned. For a part of a larger file, `next` is where in the text what is read next starts: a
 * value the text leaves unfinished must start there or later, to be read whole there.
 */
export type LearnSecrets = (text: string, atEnd: boolean, next?: number) => boolean;

/** Read before the tail of a truncated file, so that its first line is redacted in context. */
export const LEAD_IN_BYTES = 65_536;

interface ReportFileLimits {
  readonly fileBytes: number;
  /** What the content of every collected file may add to the report, encoded as JSON. */
  readonly totalBytes: number;
}

/** What to do with a path relative to the collected folder: read it, list it only, or skip it. */
export type ReportFileFilter = (path: string) => "read" | "list" | "skip";

export interface ReportFileSelection {
  readonly filter: ReportFileFilter;
  /** Lower ranks are read first, so they keep their content when the budget runs out. */
  readonly rank: (path: string) => number;
  readonly limits: ReportFileLimits;
  /** Sees every byte of every file found, read or listed; a file it cannot see is unlearned. */
  readonly learn?: LearnSecrets;
  /** How files are read whole for `learn`, when not in the usual sizes. */
  readonly scan?: ScanSizes;
}

interface Found {
  readonly path: string;
  /** A folder that could not be listed is reported in place of its files. */
  readonly unreadable: boolean;
}

/** Code point order, the same on every computer; names in one folder are never equal. */
export const byName = (left: { name: string }, right: { name: string }): number =>
  left.name < right.name ? -1 : 1;

async function walk(root: string, relative: string): Promise<Found[]> {
  const entries = await readdir(join(root, relative), { withFileTypes: true });
  entries.sort(byName);
  const found: Found[] = [];
  for (const entry of entries) {
    const path = relative === "" ? entry.name : `${relative}/${entry.name}`;
    // Links are never followed: a report describes Marea's own folders and nothing else.
    if (entry.isDirectory()) found.push(...(await walkFolder(root, path)));
    else if (entry.isFile()) found.push({ path, unreadable: false });
  }
  return found;
}

async function walkFolder(root: string, path: string): Promise<Found[]> {
  try {
    return await walk(root, path);
  } catch {
    return [{ path, unreadable: true }];
  }
}

type FileHandle = Awaited<ReturnType<typeof open>>;

/** Fills `length` bytes from `position`, read after read; a file that ends sooner is an error. */
async function readRange(
  handle: FileHandle,
  buffer: Buffer,
  length: number,
  position: number,
): Promise<void> {
  for (let filled = 0; filled < length;) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
    if (bytesRead === 0) throw new Error("The file ended while it was being read.");
    filled += bytesRead;
  }
}

/**
 * Reads the last `limit` bytes, where logs keep their newest records, after up to `leadIn` bytes
 * of what comes before them, at the start of `content`.
 */
export async function readTail(
  path: string,
  limit: number,
  leadIn = 0,
): Promise<{ bytes: number; content: Buffer; leadBytes: number; truncated: boolean }> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, limit);
    const leadBytes = Math.min(leadIn, size - length);
    const content = Buffer.alloc(leadBytes + length);
    await readRange(handle, content, content.length, size - content.length);
    return { bytes: size, content, leadBytes, truncated: size > limit };
  } finally {
    await handle.close();
  }
}

export interface ScanSizes {
  /** Files up to this size are read in one piece. */
  readonly wholeBytes: number;
  /** Larger files are read in parts of this size... */
  readonly chunkBytes: number;
  /** ...each repeating the end of the previous one, so nothing shorter is ever split. */
  readonly overlapBytes: number;
  /** Their last line is read again whole, for a value the end cuts off, up to this size. */
  readonly lineBytes: number;
}

export const SCAN_SIZES: ScanSizes = {
  wholeBytes: 20 * 1_048_576,
  chunkBytes: 4 * 1_048_576,
  overlapBytes: 65_536,
  lineBytes: 1_048_576,
};

async function readBytes(handle: FileHandle, from: number, to: number): Promise<Buffer> {
  const buffer = Buffer.alloc(to - from);
  await readRange(handle, buffer, buffer.length, from);
  return buffer;
}

/**
 * How many characters of the decoded part come before its byte `at`, counted from the first
 * whole character there, so none of them is only the middle of one. Bytes that continue a
 * character to the end of a part, which UTF-8 never has, are an error, as an unreadable file,
 * unless all that follows is read again anyway.
 */
function charactersBefore(buffer: Buffer, length: number, at: number, text: string): number {
  let from = Math.max(0, at);
  while ((buffer.readUInt8(from) & 0xc0) === 0x80) from += 1;
  return text.length - buffer.toString("utf8", from, length).length;
}

/**
 * Shows `visit` the whole file as it is now, until `visit` answers false: a small one in one
 * piece; a larger one in overlapping parts, each with where the next one, or the last line read
 * again, starts in it; and then its last line again whole, after what comes before it, as the
 * part that ends where the file does. A larger file whose last line is too long to read again is
 * an error, since a value cut off there could not be learned. A file that grew since
 * `minimumBytes` was seen is read whole; one that shrank, or that ends before its size, is an
 * error.
 */
export async function scanFile(
  path: string,
  minimumBytes: number,
  visit: LearnSecrets,
  sizes: ScanSizes = SCAN_SIZES,
): Promise<void> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    if (size < minimumBytes) throw new Error("The file shrank while it was being read.");
    if (size <= sizes.wholeBytes) {
      visit((await readBytes(handle, 0, size)).toString("utf8"), true);
      return;
    }
    // Up to one byte more than the longest last line read again, for the break before it.
    const end = Math.max(0, size - sizes.lineBytes - 1);
    const line = end + (await readBytes(handle, end, size)).lastIndexOf(10) + 1;
    if (size - line > sizes.lineBytes)
      throw new Error("The file ends in a line too long to read again.");
    const again = Math.max(0, line - sizes.overlapBytes);
    const buffer = Buffer.alloc(sizes.chunkBytes);
    const step = sizes.chunkBytes - sizes.overlapBytes;
    for (let position = 0; position + sizes.overlapBytes < size; position += step) {
      const length = Math.min(sizes.chunkBytes, size - position);
      await readRange(handle, buffer, length, position);
      const text = buffer.toString("utf8", 0, length);
      // What starts there or later is read again whole; the last part has no next one, and the
      // last line read again always starts within the part's own reach.
      const next = charactersBefore(buffer, length, Math.min(step, again - position), text);
      if (!visit(text, false, next)) return;
    }
    visit((await readBytes(handle, again, size)).toString("utf8"), true);
  } finally {
    await handle.close();
  }
}

/** What a text adds to the report once written as a JSON string. */
export const encodedBytes = (text: string): number => Buffer.byteLength(JSON.stringify(text));

const unlearned = (learn: LearnSecrets | undefined) =>
  learn === undefined ? {} : { unlearned: true as const };

/**
 * Learns from what was read and, for a truncated file, from all of it as it is now, which holds
 * at least what was read when the file only grew since.
 */
async function learnRead(
  path: string,
  text: string,
  tail: { bytes: number; truncated: boolean },
  learn: LearnSecrets | undefined,
  scan: ScanSizes | undefined,
): Promise<Pick<ReportFile, "unlearned">> {
  if (learn === undefined) return {};
  try {
    if (!learn(text, true) || !tail.truncated) return {};
    await scanFile(path, tail.bytes, learn, scan);
    return {};
  } catch {
    return { unlearned: true };
  }
}

/**
 * The characters of the decoded content that only lead in to the tail: up to the lead-in's first
 * line break, so the kept part starts on a whole line, or else up to the tail. A cut never falls
 * inside a character: UTF-8 continuation bytes stay with the character they belong to.
 */
function leadInLength(content: Buffer, leadBytes: number): number {
  const newline = content.subarray(0, leadBytes).indexOf(10);
  let cut = newline === -1 ? leadBytes : newline + 1;
  while (cut < content.length && (content.readUInt8(cut) & 0xc0) === 0x80) cut += 1;
  return content.toString("utf8", 0, cut).length;
}

async function readEntry(
  root: string,
  path: string,
  available: number,
  fileBytes: number,
  { learn, scan }: Pick<ReportFileSelection, "learn" | "scan">,
): Promise<ReportFile> {
  let tail;
  try {
    tail = await readTail(join(root, path), fileBytes, LEAD_IN_BYTES);
  } catch {
    return { path, bytes: 0, omitted: "unreadable", ...unlearned(learn) };
  }
  const { bytes, content, leadBytes, truncated } = tail;
  const text = content.toString("utf8");
  const learned = await learnRead(join(root, path), text, tail, learn, scan);
  if (content.includes(0)) return { path, bytes, omitted: "binary", ...learned };
  const leadIn = leadInLength(content, leadBytes);
  if (encodedBytes(text.slice(leadIn)) > available)
    return { path, bytes, omitted: "budget", ...learned };
  return { path, bytes, text, ...(truncated ? { truncated, leadIn } : {}), ...learned };
}

async function listedEntry(
  root: string,
  path: string,
  { learn, scan }: Pick<ReportFileSelection, "learn" | "scan">,
): Promise<ReportFile> {
  let bytes;
  try {
    bytes = (await lstat(join(root, path))).size;
  } catch {
    return { path, bytes: 0, omitted: "unreadable", ...unlearned(learn) };
  }
  const listed: ReportFile = { path, bytes, omitted: "excluded" };
  if (learn === undefined) return listed;
  try {
    await scanFile(join(root, path), 0, learn, scan);
    return listed;
  } catch {
    return { ...listed, unlearned: true };
  }
}

/** What the content of a list of collected files adds to the report, encoded as JSON. */
export const contentBytes = (files: readonly ReportFile[]): number =>
  files.reduce(
    (total, file) =>
      total + (file.text === undefined ? 0 : encodedBytes(file.text.slice(file.leadIn ?? 0))),
    0,
  );

/**
 * Every file under `root` the filter keeps, the lowest rank first and then by path. Listed files
 * keep their size only; once the budget is spent, the remaining files are listed without
 * content. A missing folder has no files.
 */
export async function collectReportFiles(
  root: string,
  selection: ReportFileSelection,
): Promise<readonly ReportFile[]> {
  let found: Found[];
  try {
    found = await walk(root, "");
  } catch {
    return [];
  }
  const kept = found
    .map((entry) => ({ ...entry, decision: selection.filter(entry.path) }))
    .filter(({ decision }) => decision !== "skip")
    .sort((left, right) => selection.rank(left.path) - selection.rank(right.path));
  const files: ReportFile[] = [];
  let available = selection.limits.totalBytes;
  const { learn } = selection;
  for (const { path, unreadable, decision } of kept) {
    if (unreadable) files.push({ path, bytes: 0, omitted: "unreadable", ...unlearned(learn) });
    else if (decision === "list") files.push(await listedEntry(root, path, selection));
    else {
      const file = await readEntry(root, path, available, selection.limits.fileBytes, selection);
      available -= contentBytes([file]);
      files.push(file);
    }
  }
  return files;
}
