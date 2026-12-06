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
}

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

/** Reads the last `limit` bytes, where logs keep their newest records. */
export async function readTail(
  path: string,
  limit: number,
): Promise<{ bytes: number; content: Buffer; truncated: boolean }> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, limit);
    const content = Buffer.alloc(length);
    await readRange(handle, content, length, size - length);
    return { bytes: size, content, truncated: size > limit };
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
}

const SCAN_SIZES: ScanSizes = {
  wholeBytes: 20 * 1_048_576,
  chunkBytes: 4 * 1_048_576,
  overlapBytes: 65_536,
};

/**
 * Shows `visit` the whole file, in one piece or in overlapping parts, keeping one in memory. It
 * fails unless the file still has `expectedBytes` and every byte of it could be read.
 */
export async function scanFile(
  path: string,
  expectedBytes: number,
  visit: (text: string) => void,
  sizes: ScanSizes = SCAN_SIZES,
): Promise<void> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    if (size !== expectedBytes) throw new Error("The file changed while it was being read.");
    const length = size <= sizes.wholeBytes ? size : sizes.chunkBytes;
    const buffer = Buffer.alloc(length);
    for (let position = 0; ; position += length - sizes.overlapBytes) {
      const part = Math.min(length, size - position);
      await readRange(handle, buffer, part, position);
      visit(buffer.toString("utf8", 0, part));
      if (position + length >= size) return;
    }
  } finally {
    await handle.close();
  }
}

/** What a text adds to the report once written as a JSON string. */
export const encodedBytes = (text: string): number => Buffer.byteLength(JSON.stringify(text));

async function readEntry(
  root: string,
  path: string,
  available: number,
  fileBytes: number,
): Promise<ReportFile> {
  let tail;
  try {
    tail = await readTail(join(root, path), fileBytes);
  } catch {
    return { path, bytes: 0, omitted: "unreadable" };
  }
  const { bytes, content, truncated } = tail;
  if (content.includes(0)) return { path, bytes, omitted: "binary" };
  const whole = content.toString("utf8");
  // A tail starts in the middle of a record: only whole lines go in.
  const newline = whole.indexOf("\n");
  const text = !truncated ? whole : newline === -1 ? "" : whole.slice(newline + 1);
  if (encodedBytes(text) > available) return { path, bytes, omitted: "budget" };
  return { path, bytes, text, ...(truncated ? { truncated } : {}) };
}

async function listedEntry(root: string, path: string): Promise<ReportFile> {
  try {
    return { path, bytes: (await lstat(join(root, path))).size, omitted: "excluded" };
  } catch {
    return { path, bytes: 0, omitted: "unreadable" };
  }
}

/** What the content of a list of collected files adds to the report, encoded as JSON. */
export const contentBytes = (files: readonly ReportFile[]): number =>
  files.reduce((total, file) => total + (file.text === undefined ? 0 : encodedBytes(file.text)), 0);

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
  for (const { path, unreadable, decision } of kept) {
    if (unreadable) files.push({ path, bytes: 0, omitted: "unreadable" });
    else if (decision === "list") files.push(await listedEntry(root, path));
    else {
      const file = await readEntry(root, path, available, selection.limits.fileBytes);
      available -= contentBytes([file]);
      files.push(file);
    }
  }
  return files;
}
