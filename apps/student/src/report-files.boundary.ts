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
  readonly omitted?: "binary" | "budget" | "excluded" | "unreadable";
}

export interface ReportFileLimits {
  readonly fileBytes: number;
  readonly totalBytes: number;
}

/** What to do with a path relative to the collected folder: read it, list it only, or skip it. */
export type ReportFileFilter = (path: string) => "read" | "list" | "skip";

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

/** Reads the last `limit` bytes, where logs keep their newest records. */
async function readTail(
  path: string,
  limit: number,
): Promise<{ bytes: number; content: Buffer; truncated: boolean }> {
  const handle = await open(path, "r");
  try {
    const { size } = await handle.stat();
    const length = Math.min(size, limit);
    const content = Buffer.alloc(length);
    await handle.read(content, 0, length, size - length);
    return { bytes: size, content, truncated: size > limit };
  } finally {
    await handle.close();
  }
}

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
  if (content.length > available) return { path, bytes, omitted: "budget" };
  return { path, bytes, text: content.toString("utf8"), ...(truncated ? { truncated } : {}) };
}

async function listedEntry(root: string, path: string): Promise<ReportFile> {
  try {
    return { path, bytes: (await lstat(join(root, path))).size, omitted: "excluded" };
  } catch {
    return { path, bytes: 0, omitted: "unreadable" };
  }
}

/** The bytes of file content a list of collected files carries. */
export const contentBytes = (files: readonly ReportFile[]): number =>
  files.reduce((total, file) => total + Buffer.byteLength(file.text ?? ""), 0);

/**
 * Every file under `root` the filter keeps, in a stable order. Listed files keep their size only;
 * once the total budget is spent, the remaining files are listed without content. A missing
 * folder has no files.
 */
export async function collectReportFiles(
  root: string,
  filter: ReportFileFilter,
  limits: ReportFileLimits,
): Promise<readonly ReportFile[]> {
  let found: Found[];
  try {
    found = await walk(root, "");
  } catch {
    return [];
  }
  const files: ReportFile[] = [];
  let available = limits.totalBytes;
  for (const { path, unreadable } of found) {
    const decision = filter(path);
    if (decision === "skip") continue;
    if (unreadable) files.push({ path, bytes: 0, omitted: "unreadable" });
    else if (decision === "list") files.push(await listedEntry(root, path));
    else {
      const file = await readEntry(root, path, available, limits.fileBytes);
      available -= contentBytes([file]);
      files.push(file);
    }
  }
  return files;
}
